"use server";

import { CLASS_FILES_BUCKET } from "@/lib/class-files";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import {
  addressFromFamilyRow,
  familyAddressColumns,
  formatAddress,
  normalizeAddress,
  type AddressInput,
  type StructuredAddress,
} from "@/lib/address";
import { joinName, normalizeNamePart } from "@/lib/person-name";
import { normalizeHourStudents } from "@/lib/class-hours";
import { SCHEDULE_ROWS, slotWindow, timeToMinutes } from "@/lib/schedule-grid";
import { runAfterResponse } from "@/lib/push/hooks";
import { handleAttendanceChange } from "@/lib/push/absences";
import { ONE_OFF_CLASS_NAME } from "@/lib/attendance-records";

// The (day, time) one grid row below - null when `time` is that day's last
// SCHEDULE_ROWS entry, since a 2-hour lesson can't extend past it.
function nextScheduleRowTime(day: string, time: string): string | null {
  const column: "time" | "satTime" = day === "Sat" ? "satTime" : "time";
  const index = SCHEDULE_ROWS.findIndex((row) => row[column] === time);
  const next = index === -1 ? undefined : SCHEDULE_ROWS[index + 1];
  return next ? next[column] : null;
}

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

// Shared by create/update: 'per_lesson' requires a positive rate, and
// switching back to 'monthly' clears any stale rate rather than leaving it
// dangling (the DB CHECK would allow a stale rate to survive, which is a
// footgun if the class is ever switched back).
function resolveBilling(data: {
  billingType?: "monthly" | "per_lesson";
  lessonRate?: number | null;
}): { billing_type: "monthly" | "per_lesson"; lesson_rate: number | null } {
  const billingType = data.billingType ?? "monthly";
  if (billingType === "per_lesson") {
    if (!Number.isFinite(data.lessonRate) || (data.lessonRate ?? 0) <= 0) {
      throw new ExpectedError("Set a rate per lesson for a per-lesson class");
    }
    return { billing_type: "per_lesson", lesson_rate: data.lessonRate! };
  }
  return { billing_type: "monthly", lesson_rate: null };
}

// Advisory only - the class update itself has already succeeded by the
// time this runs, so a mismatch here is a heads-up, never a save blocker.
// Guards the two ways switching a class's billing mode silently costs the
// teacher money: an active student left with a stale tuition_amount after
// the class goes per-lesson (double-charged via both paths), or left with
// none after the class goes back to monthly (not charged at all).
async function computeBillingMismatchWarning(
  supabase: SupabaseServerClient,
  classId: string,
  billingType: "monthly" | "per_lesson",
): Promise<string | null> {
  const { data: rows, error } = await supabase
    .from("student_class_assignments")
    .select(
      "student_id, students!inner(first_name, last_name, tuition_amount, withdrawn_at)",
    )
    .eq("class_id", classId)
    .is("students.withdrawn_at", null);

  if (error) {
    return null;
  }

  const students = (rows ?? []).map((row) => ({
    id: row.student_id as string,
    ...(row.students as unknown as {
      first_name: string;
      last_name: string;
      tuition_amount: string | number | null;
    }),
  }));

  let mismatched =
    billingType === "per_lesson"
      ? students.filter((s) => Number(s.tuition_amount ?? 0) > 0)
      : students.filter((s) => s.tuition_amount === null);

  if (mismatched.length === 0) {
    return null;
  }

  if (billingType === "per_lesson") {
    // A tuition amount is only a double-charging risk if nothing else
    // justifies it - a student in this per-lesson class AND a separate
    // monthly class (a normal mix, e.g. group tuition plus a private
    // hour) legitimately has tuition set for the monthly one.
    const { data: otherMonthly } = await supabase
      .from("student_class_assignments")
      .select("student_id, classes!inner(billing_type)")
      .in(
        "student_id",
        mismatched.map((s) => s.id),
      )
      .neq("class_id", classId)
      .eq("classes.billing_type", "monthly");

    const studentsWithOtherMonthly = new Set(
      (otherMonthly ?? []).map((row) => row.student_id as string),
    );
    mismatched = mismatched.filter((s) => !studentsWithOtherMonthly.has(s.id));

    if (mismatched.length === 0) {
      return null;
    }
  }

  const names = mismatched
    .map((s) => `${s.first_name} ${s.last_name}`)
    .join(", ");

  return billingType === "per_lesson"
    ? `Still has a monthly tuition set — clear it to avoid double-charging: ${names}`
    : `No monthly tuition set — won't be billed until you set one: ${names}`;
}

// Mirror of computeBillingMismatchWarning from the student's side: this is
// the more common way a mismatch actually arises - assigning an existing
// student (who may already have a monthly tuition) into a per-lesson
// class, or vice versa - rather than flipping a class's mode after the
// fact. Advisory only, same reasoning as the class-side check. Skipped
// entirely for a withdrawn student - they're not being billed either way.
async function computeStudentBillingMismatchWarning(
  supabase: SupabaseServerClient,
  studentId: string,
): Promise<string | null> {
  const { data: student } = await supabase
    .from("students")
    .select("tuition_amount, withdrawn_at")
    .eq("id", studentId)
    .maybeSingle();

  if (!student || student.withdrawn_at) {
    return null;
  }

  const { data: rows, error } = await supabase
    .from("student_class_assignments")
    .select("classes!inner(name, billing_type)")
    .eq("student_id", studentId);

  if (error) {
    return null;
  }

  const classes = (rows ?? []).map(
    (row) =>
      row.classes as unknown as { name: string; billing_type: string },
  );

  const hasTuition = Number(student.tuition_amount ?? 0) > 0;
  const perLessonClasses = classes.filter((c) => c.billing_type === "per_lesson");
  const monthlyClasses = classes.filter((c) => c.billing_type === "monthly");

  // A tuition amount is only a double-charging risk if no OTHER class
  // justifies it - a student in one monthly class and one per-lesson
  // class (a normal mix) is fine, so only warn when there's no monthly
  // class in the picture at all.
  if (hasTuition && perLessonClasses.length > 0 && monthlyClasses.length === 0) {
    return `also billed per lesson in ${perLessonClasses.map((c) => c.name).join(", ")} — clear their monthly tuition to avoid double-charging`;
  }
  // Unconditional on what else the student is enrolled in: a monthly
  // class with no tuition set generates zero revenue for it regardless.
  if (!hasTuition && monthlyClasses.length > 0) {
    return `enrolled in ${monthlyClasses.map((c) => c.name).join(", ")} (monthly billing) with no monthly tuition set — won't be charged for it`;
  }

  return null;
}

const CLASS_COLUMNS =
  "id, name, hours_per_week, grade, start_date, finish_date, billing_type, lesson_rate";

function toClassResult(row: {
  id: string;
  name: string;
  hours_per_week: number;
  grade: string | null;
  start_date: string | null;
  finish_date: string | null;
  billing_type: string;
  lesson_rate: string | number | null;
}) {
  return {
    id: row.id,
    name: row.name,
    hoursPerWeek: row.hours_per_week,
    grade: row.grade,
    startDate: row.start_date,
    finishDate: row.finish_date,
    billingType: row.billing_type as "monthly" | "per_lesson",
    lessonRate: row.lesson_rate === null ? null : Number(row.lesson_rate),
  };
}

export async function createClassAction(data: {
  name: string;
  hoursPerWeek: number;
  grade?: string | null;
  startDate?: string | null;
  finishDate?: string | null;
  billingType?: "monthly" | "per_lesson";
  lessonRate?: number | null;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const billing = resolveBilling(data);

  const { data: row, error } = await supabase
    .from("classes")
    .insert({
      teacher_id: user.id,
      name: data.name,
      hours_per_week: data.hoursPerWeek,
      grade: data.grade ?? null,
      start_date: data.startDate ?? null,
      finish_date: data.finishDate ?? null,
      ...billing,
    })
    .select(CLASS_COLUMNS)
    .single();

  if (error) {
    throw error;
  }

  return toClassResult(row);
}

export async function updateClassAction(data: {
  classId: string;
  name: string;
  hoursPerWeek: number;
  grade?: string | null;
  startDate?: string | null;
  finishDate?: string | null;
  billingType?: "monthly" | "per_lesson";
  lessonRate?: number | null;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const billing = resolveBilling(data);

  const { data: row, error } = await supabase
    .from("classes")
    .update({
      name: data.name,
      hours_per_week: data.hoursPerWeek,
      grade: data.grade ?? null,
      start_date: data.startDate ?? null,
      finish_date: data.finishDate ?? null,
      ...billing,
    })
    .eq("id", data.classId)
    .eq("teacher_id", user.id)
    .select(CLASS_COLUMNS)
    .single();

  if (error) {
    throw error;
  }

  const billingWarning = await computeBillingMismatchWarning(
    supabase,
    data.classId,
    billing.billing_type,
  );

  return { ...toClassResult(row), billingWarning };
}

export async function archiveClassAction(classId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const archivedAt = new Date().toISOString();
  const { error } = await supabase
    .from("classes")
    .update({ archived_at: archivedAt })
    .eq("id", classId)
    .eq("teacher_id", user.id);

  if (error) {
    throw error;
  }

  // An archived class can no longer occupy a weekly time slot - drop it
  // from the schedule rather than leaving a dangling reference the teacher
  // can't clear from the (now hidden) unscheduled-classes tray.
  const { error: scheduleError } = await supabase
    .from("class_schedule_slots")
    .delete()
    .eq("class_id", classId)
    .eq("teacher_id", user.id);

  if (scheduleError) {
    throw scheduleError;
  }

  return { id: classId, archivedAt };
}

export async function deleteClassAction(classId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  // No history-check guard - attendance_records.class_id is ON DELETE SET
  // NULL with class_name snapshotted at record time, so a student's
  // attendance history survives the class itself being deleted.
  // student_class_assignments and quiz_assignments cascade away freely -
  // they're current-membership rows, not history.
  //
  // class_files cascade too, but their stored PDFs don't (Supabase blocks
  // deleting storage objects from SQL): note them first, remove after.
  const { data: fileRows } = await supabase
    .from("class_files")
    .select("storage_path")
    .eq("class_id", classId)
    .eq("teacher_id", user.id)
    .not("storage_path", "is", null);

  const { error } = await supabase
    .from("classes")
    .delete()
    .eq("id", classId)
    .eq("teacher_id", user.id);

  if (error) {
    throw error;
  }

  const paths = (fileRows ?? [])
    .map((row: { storage_path: string | null }) => row.storage_path)
    .filter((path): path is string => Boolean(path));
  if (paths.length > 0) {
    await supabase.storage.from(CLASS_FILES_BUCKET).remove(paths);
  }
}

export async function restoreClassAction(classId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const { error } = await supabase
    .from("classes")
    .update({ archived_at: null })
    .eq("id", classId)
    .eq("teacher_id", user.id);

  if (error) {
    throw error;
  }

  return { id: classId, archivedAt: null as string | null };
}

// Same-day overlap check shared by every write path that places or times a
// slot. A *plain* (non-customized) placement's derived window can still
// collide with a neighboring slot's customized spillover - e.g. dropping a
// fresh class at the 16:00 row when the 15:15 row was customized to run
// until 16:45 - so this isn't only needed once a window is itself the one
// being customized.
async function assertNoOverlap(
  supabase: SupabaseServerClient,
  teacherId: string,
  day: string,
  excludeTime: string,
  window: { start: string; end: string },
) {
  const { data: siblingRows, error } = await supabase
    .from("class_schedule_slots")
    .select("time, is_two_hour, end_time")
    .match({ teacher_id: teacherId, day })
    .neq("time", excludeTime);
  if (error) {
    throw error;
  }

  for (const sibling of siblingRows ?? []) {
    const siblingWindow = slotWindow(day, sibling.time, {
      isTwoHour: sibling.is_two_hour ?? false,
      endTime: sibling.end_time,
    });
    const overlaps =
      timeToMinutes(window.start) < timeToMinutes(siblingWindow.end) &&
      timeToMinutes(siblingWindow.start) < timeToMinutes(window.end);
    if (overlaps) {
      throw new ExpectedError(
        `That overlaps the ${sibling.time} lesson (${siblingWindow.start}–${siblingWindow.end})`,
      );
    }
  }
}

// The students of a class, for checking a split hour's list against.
async function enrolledStudentIds(
  supabase: SupabaseServerClient,
  classId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("student_class_assignments")
    .select("student_id")
    .eq("class_id", classId);
  if (error) throw error;
  return (data ?? []).map((row) => row.student_id as string);
}

async function checkedHourStudents(
  supabase: SupabaseServerClient,
  classId: string,
  studentIds: string[] | null | undefined,
): Promise<string[] | null> {
  if (!studentIds) return null;
  const result = normalizeHourStudents(studentIds, await enrolledStudentIds(supabase, classId));
  if (!result.ok) throw new ExpectedError(result.error);
  return result.studentIds;
}

const SLOT_COLUMNS = "day, time, class_id, is_two_hour, end_time, student_ids";

function slotResult(row: {
  day: string;
  time: string;
  class_id: string;
  is_two_hour: boolean;
  end_time: string | null;
  student_ids: string[] | null;
}) {
  return {
    day: row.day,
    time: row.time,
    classId: row.class_id,
    isTwoHour: row.is_two_hour,
    endTime: row.end_time,
    studentIds: row.student_ids,
  };
}

export async function setScheduleSlotAction(data: {
  day: string;
  time: string;
  classId: string | null;
  isTwoHour?: boolean;
  /**
   * Who this hour is for (lib/class-hours.ts): null/absent for everyone.
   * A move or a two-hour toggle passes the slot's list along, since a
   * move re-creates the row.
   */
  studentIds?: string[] | null;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  if (!data.classId) {
    const { error } = await supabase
      .from("class_schedule_slots")
      .delete()
      .match({
        teacher_id: user.id,
        day: data.day,
        time: data.time,
      });

    if (error) {
      throw error;
    }

    return { day: data.day, time: data.time, classId: null, isTwoHour: false };
  }

  const isTwoHour = data.isTwoHour ?? false;

  if (isTwoHour) {
    const nextTime = nextScheduleRowTime(data.day, data.time);
    if (!nextTime) {
      throw new ExpectedError(
        "Can't extend this slot to 2 hours — it's the last slot of the day.",
      );
    }
    const { data: nextSlot, error: nextSlotError } = await supabase
      .from("class_schedule_slots")
      .select("class_id")
      .match({ teacher_id: user.id, day: data.day, time: nextTime })
      .maybeSingle();
    if (nextSlotError) {
      throw nextSlotError;
    }
    if (nextSlot && nextSlot.class_id !== data.classId) {
      throw new ExpectedError(
        "Can't extend this slot to 2 hours — the next slot is already taken.",
      );
    }
  }

  await assertNoOverlap(
    supabase,
    user.id,
    data.day,
    data.time,
    slotWindow(data.day, data.time, { isTwoHour }),
  );

  const studentIds = await checkedHourStudents(supabase, data.classId, data.studentIds);

  // Always reset end_time on placement (a fresh row, a move, or a different
  // class taking over this cell) - a custom window belongs to whichever
  // placement created it, never inherited by whatever gets dropped there
  // next. Only setScheduleSlotTimesAction ever sets a non-null end_time.
  // student_ids is always written too, so a cell another class held never
  // keeps that class's list.
  const { data: row, error } = await supabase
    .from("class_schedule_slots")
    .upsert(
      {
        teacher_id: user.id,
        day: data.day,
        time: data.time,
        class_id: data.classId,
        is_two_hour: isTwoHour,
        end_time: null,
        student_ids: studentIds,
      },
      { onConflict: "teacher_id,day,time" }
    )
    .select(SLOT_COLUMNS)
    .single();

  if (error) {
    throw error;
  }

  return slotResult(row);
}

/**
 * Who comes to one of a class's hours (lib/class-hours.ts): some of its
 * students ("Split this hour"), or everyone again ("Join back", null).
 * A two-hour slot is first cut in two, and only the chosen hour gets the
 * list; the other keeps the slot's old one. Returns every slot it wrote.
 */
export async function setScheduleSlotStudentsAction(data: {
  day: string;
  time: string;
  studentIds: string[] | null;
  /** A two-hour slot: which of its hours. */
  hour?: "first" | "second";
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    throw new Error("Not authenticated");
  }
  await requireTeacher(supabase, user.id);

  const { data: slot, error: slotError } = await supabase
    .from("class_schedule_slots")
    .select(SLOT_COLUMNS)
    .match({ teacher_id: user.id, day: data.day, time: data.time })
    .maybeSingle();
  if (slotError) throw slotError;
  if (!slot) throw new ExpectedError("That hour is no longer on the schedule");

  const studentIds = await checkedHourStudents(supabase, slot.class_id, data.studentIds);

  if (!slot.is_two_hour) {
    const { data: row, error } = await supabase
      .from("class_schedule_slots")
      .update({ student_ids: studentIds })
      .match({ teacher_id: user.id, day: data.day, time: data.time })
      .select(SLOT_COLUMNS)
      .single();
    if (error) throw error;
    return [slotResult(row)];
  }

  if (data.hour !== "first" && data.hour !== "second") {
    throw new ExpectedError("Pick which of the two hours");
  }
  const nextTime = nextScheduleRowTime(data.day, data.time);
  if (!nextTime) throw new ExpectedError("That two-hour lesson can't be split here");
  // Two one-hour slots in place of the two-hour one; a custom time doesn't
  // carry over (it described the two-hour window).
  const firstIds = data.hour === "first" ? studentIds : slot.student_ids;
  const secondIds = data.hour === "second" ? studentIds : slot.student_ids;
  const { data: first, error: firstError } = await supabase
    .from("class_schedule_slots")
    .update({ is_two_hour: false, end_time: null, student_ids: firstIds })
    .match({ teacher_id: user.id, day: data.day, time: data.time })
    .select(SLOT_COLUMNS)
    .single();
  if (firstError) throw firstError;
  const { data: second, error: secondError } = await supabase
    .from("class_schedule_slots")
    .upsert(
      {
        teacher_id: user.id,
        day: data.day,
        time: nextTime,
        class_id: slot.class_id,
        is_two_hour: false,
        end_time: null,
        student_ids: secondIds,
      },
      { onConflict: "teacher_id,day,time" },
    )
    .select(SLOT_COLUMNS)
    .single();
  if (secondError) throw secondError;
  return [slotResult(first), slotResult(second)];
}

// A slot's custom end time - null resets it to the grid-derived default.
// Only ever changes end_time; the grid anchor `time` and `is_two_hour` are
// untouched. See the "custom lesson times" project memory for why this is a
// single end_time column rather than a start+end pair.
export async function setScheduleSlotTimesAction(data: {
  day: string;
  time: string;
  endTime: string | null;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  if (data.endTime !== null) {
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(data.endTime)) {
      throw new ExpectedError("Enter a valid end time");
    }
    if (timeToMinutes(data.endTime) % 15 !== 0) {
      throw new ExpectedError("End time must land on a 15-minute mark");
    }

    const column: "time" | "satTime" = data.day === "Sat" ? "satTime" : "time";
    const axisStartMinutes = timeToMinutes(SCHEDULE_ROWS[0][column]);
    const lastRow = SCHEDULE_ROWS[SCHEDULE_ROWS.length - 1];
    const axisEndMinutes = timeToMinutes(lastRow[column]) + 60;

    const window = slotWindow(data.day, data.time, { endTime: data.endTime });
    if (
      timeToMinutes(window.start) < axisStartMinutes ||
      timeToMinutes(window.end) > axisEndMinutes
    ) {
      throw new ExpectedError("Custom time must stay within the day's schedule");
    }

    await assertNoOverlap(supabase, user.id, data.day, data.time, window);
  }

  const { data: row, error } = await supabase
    .from("class_schedule_slots")
    .update({ end_time: data.endTime })
    .match({ teacher_id: user.id, day: data.day, time: data.time })
    .select(SLOT_COLUMNS)
    .single();

  if (error) {
    throw error;
  }

  return slotResult(row);
}

type CreateStudentBase = {
  firstName: string;
  lastName: string;
  gradeLevel: string;
  email: string;
  phone?: string;
  tuitionAmount: string;
  assignedClassIds: string[];
};

export type CreateStudentInput =
  | (CreateStudentBase & {
      familyMode: "new";
      parentFirstName: string;
      parentLastName: string;
      parentEmail: string;
      parentPhone: string;
      parentTwoFirstName?: string;
      parentTwoLastName?: string;
      parentTwoEmail?: string;
      parentTwoPhone?: string;
      /** The household address printed on receipts; optional here. */
      familyAddress?: AddressInput;
    })
  | (CreateStudentBase & {
      familyMode: "existing";
      familyId: string;
    });

type ParentNameInput = {
  parentFirstName: string;
  parentLastName: string;
  parentTwoFirstName?: string;
  parentTwoLastName?: string;
};

/**
 * Normalizes both parents' name parts. A second parent who has a name needs
 * both parts: whoever logs in and pays online becomes the receipt's
 * customer, and a receipt needs a full name (ΠΟΛ.1002/2014). The primary
 * parent's completeness is up to the caller: new families need both parts,
 * existing ones may still miss one from before the first/last split.
 */
function parentNameParts(data: ParentNameInput) {
  const names = {
    first: normalizeNamePart(data.parentFirstName),
    last: normalizeNamePart(data.parentLastName),
    twoFirst: normalizeNamePart(data.parentTwoFirstName),
    twoLast: normalizeNamePart(data.parentTwoLastName),
  };
  if (Boolean(names.twoFirst) !== Boolean(names.twoLast)) {
    throw new ExpectedError("Enter both the second parent's first and last name");
  }
  return names;
}

export async function createStudentAction(data: CreateStudentInput) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  // Checked before anything is written, so a bad name leaves no half-made
  // family or student behind.
  const parentNames =
    data.familyMode === "new" ? parentNameParts(data) : null;
  if (parentNames && (!parentNames.first || !parentNames.last)) {
    throw new ExpectedError("Enter the parent's first and last name");
  }

  let familyId: string;
  let familyAddress: string | null;
  let familyStructuredAddress: StructuredAddress | null;

  if (data.familyMode === "existing") {
    const { data: family, error: familyLookupError } = await supabase
      .from("families")
      .select("id, address, address_street, address_number, address_postal_code, address_city")
      .eq("id", data.familyId)
      .eq("teacher_id", user.id)
      .single();

    if (familyLookupError || !family) {
      throw new Error("Family not found");
    }

    familyId = family.id;
    familyAddress = family.address;
    familyStructuredAddress = addressFromFamilyRow(family);
  } else {
    familyStructuredAddress = normalizeAddress(data.familyAddress);
    familyAddress = familyStructuredAddress ? formatAddress(familyStructuredAddress) : null;
    const { data: family, error: familyError } = await supabase
      .from("families")
      .insert({ teacher_id: user.id, ...familyAddressColumns(familyStructuredAddress) })
      .select("id")
      .single();

    if (familyError) {
      throw familyError;
    }

    familyId = family.id;
  }

  const tuitionAmount = data.tuitionAmount.trim()
    ? Number.parseFloat(data.tuitionAmount)
    : null;

  const { data: student, error: studentError } = await supabase
    .from("students")
    .insert({
      teacher_id: user.id,
      family_id: familyId,
      first_name: data.firstName,
      last_name: data.lastName,
      grade_level: data.gradeLevel || null,
      email: data.email || null,
      phone: data.phone || null,
      tuition_amount: tuitionAmount,
    })
    .select("id")
    .single();

  if (studentError) {
    throw studentError;
  }

  if (parentNames && data.familyMode === "new") {
    const parentsToInsert = [
      {
        family_id: familyId,
        first_name: parentNames.first,
        last_name: parentNames.last,
        email: data.parentEmail || null,
        phone: data.parentPhone || null,
        is_primary: true,
      },
    ];

    if (parentNames.twoFirst || data.parentTwoEmail || data.parentTwoPhone) {
      parentsToInsert.push({
        family_id: familyId,
        first_name: parentNames.twoFirst,
        last_name: parentNames.twoLast,
        email: data.parentTwoEmail || null,
        phone: data.parentTwoPhone || null,
        is_primary: false,
      });
    }

    const { error: parentError } = await supabase
      .from("family_parents")
      .insert(parentsToInsert);

    if (parentError) {
      // 23505 = unique_violation on family_parents_email_unique - the
      // teacher likely meant "Existing family" for this parent's email.
      if (parentError.code === "23505") {
        throw new ExpectedError(
          'This parent email is already registered to another family. Use "Existing family" instead.'
        );
      }
      throw parentError;
    }
  }

  if (data.assignedClassIds.length > 0) {
    const { error: assignmentError } = await supabase
      .from("student_class_assignments")
      .insert(
        data.assignedClassIds.map((classId) => ({
          student_id: student.id,
          class_id: classId,
        }))
      );

    if (assignmentError) {
      throw assignmentError;
    }
  }

  const billingWarning = await computeStudentBillingMismatchWarning(
    supabase,
    student.id,
  );

  return {
    id: student.id,
    familyId,
    firstName: data.firstName,
    lastName: data.lastName,
    gradeLevel: data.gradeLevel,
    email: data.email,
    phone: data.phone ?? "",
    withdrawnAt: null as string | null,
    parentFirstName: parentNames?.first ?? "",
    parentLastName: parentNames?.last ?? "",
    parentName: joinName(parentNames?.first, parentNames?.last),
    parentEmail: data.familyMode === "new" ? data.parentEmail : "",
    parentPhone: data.familyMode === "new" ? data.parentPhone : "",
    parentTwoFirstName: parentNames ? (parentNames.twoFirst ?? "") : undefined,
    parentTwoLastName: parentNames ? (parentNames.twoLast ?? "") : undefined,
    parentTwoName: parentNames
      ? joinName(parentNames.twoFirst, parentNames.twoLast)
      : undefined,
    parentTwoEmail: data.familyMode === "new" ? data.parentTwoEmail : undefined,
    parentTwoPhone: data.familyMode === "new" ? data.parentTwoPhone : undefined,
    familyAddress: familyAddress ?? "",
    familyStructuredAddress,
    tuitionAmount: data.tuitionAmount,
    assignedClassIds: data.assignedClassIds,
    billingWarning,
  };
}

export type UpdateStudentInput = {
  studentId: string;
  firstName: string;
  lastName: string;
  gradeLevel: string;
  email: string;
  phone?: string;
  tuitionAmount: string;
  parentFirstName: string;
  parentLastName: string;
  parentEmail: string;
  parentPhone: string;
  parentTwoFirstName?: string;
  parentTwoLastName?: string;
  parentTwoEmail?: string;
  parentTwoPhone?: string;
  /**
   * The household address printed on receipts; all blank clears it, and
   * undefined leaves it (and an old free-text one) alone.
   */
  familyAddress?: AddressInput;
};

export async function updateStudentAction(data: UpdateStudentInput) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const parentNames = parentNameParts(data);

  const { data: existingStudent, error: lookupError } = await supabase
    .from("students")
    .select("id, family_id")
    .eq("id", data.studentId)
    .eq("teacher_id", user.id)
    .single();

  if (lookupError || !existingStudent) {
    throw new Error("Student not found");
  }

  const familyId = existingStudent.family_id;
  const familyStructuredAddress = normalizeAddress(data.familyAddress);

  const tuitionAmount = data.tuitionAmount.trim()
    ? Number.parseFloat(data.tuitionAmount)
    : null;

  const { error: studentError } = await supabase
    .from("students")
    .update({
      first_name: data.firstName,
      last_name: data.lastName,
      grade_level: data.gradeLevel || null,
      email: data.email || null,
      phone: data.phone || null,
      tuition_amount: tuitionAmount,
    })
    .eq("id", data.studentId)
    .eq("teacher_id", user.id);

  if (studentError) {
    throw studentError;
  }

  // Shared by every sibling: the address belongs to the family, not the
  // student. Left alone when the caller doesn't send it.
  if (data.familyAddress !== undefined) {
    const { error: addressError } = await supabase
      .from("families")
      .update(familyAddressColumns(familyStructuredAddress))
      .eq("id", familyId)
      .eq("teacher_id", user.id);
    if (addressError) {
      throw addressError;
    }
  }

  const { data: existingParents, error: parentsLookupError } = await supabase
    .from("family_parents")
    .select("id, is_primary")
    .eq("family_id", familyId);

  if (parentsLookupError) {
    throw parentsLookupError;
  }

  const primaryParent = (existingParents ?? []).find((p) => p.is_primary);
  const secondaryParent = (existingParents ?? []).find((p) => !p.is_primary);

  const parentUpserts: Array<{
    id?: string;
    family_id: string;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    is_primary: boolean;
  }> = [];

  if (primaryParent) {
    parentUpserts.push({
      id: primaryParent.id,
      family_id: familyId,
      first_name: parentNames.first,
      last_name: parentNames.last,
      email: data.parentEmail || null,
      phone: data.parentPhone || null,
      is_primary: true,
    });
  } else if (
    parentNames.first ||
    parentNames.last ||
    data.parentEmail ||
    data.parentPhone
  ) {
    parentUpserts.push({
      family_id: familyId,
      first_name: parentNames.first,
      last_name: parentNames.last,
      email: data.parentEmail || null,
      phone: data.parentPhone || null,
      is_primary: true,
    });
  }

  if (secondaryParent) {
    parentUpserts.push({
      id: secondaryParent.id,
      family_id: familyId,
      first_name: parentNames.twoFirst,
      last_name: parentNames.twoLast,
      email: data.parentTwoEmail || null,
      phone: data.parentTwoPhone || null,
      is_primary: false,
    });
  } else if (parentNames.twoFirst || data.parentTwoEmail || data.parentTwoPhone) {
    parentUpserts.push({
      family_id: familyId,
      first_name: parentNames.twoFirst,
      last_name: parentNames.twoLast,
      email: data.parentTwoEmail || null,
      phone: data.parentTwoPhone || null,
      is_primary: false,
    });
  }

  // Existing parents (with an id) and new ones (without) go in separate
  // calls: in one bulk upsert PostgREST sends every row with the union of
  // the columns, so a new parent's missing id arrives as null instead of
  // its default - the 23502 on adding a second parent to a family that
  // already has one.
  const existingRows = parentUpserts.filter((row) => row.id);
  const newRows = parentUpserts.filter((row) => !row.id);
  for (const write of [
    existingRows.length > 0 ? supabase.from("family_parents").upsert(existingRows) : null,
    newRows.length > 0 ? supabase.from("family_parents").insert(newRows) : null,
  ]) {
    if (!write) continue;
    const { error: parentError } = await write;

    if (parentError) {
      // 23505 = unique_violation on family_parents_email_unique - this
      // parent's email is already registered to a different family.
      if (parentError.code === "23505") {
        throw new ExpectedError(
          "This parent email is already registered to another family.",
        );
      }
      throw parentError;
    }
  }

  const billingWarning = await computeStudentBillingMismatchWarning(
    supabase,
    data.studentId,
  );

  return {
    id: data.studentId,
    familyId,
    firstName: data.firstName,
    lastName: data.lastName,
    gradeLevel: data.gradeLevel,
    email: data.email,
    phone: data.phone ?? "",
    parentFirstName: parentNames.first ?? "",
    parentLastName: parentNames.last ?? "",
    parentName: joinName(parentNames.first, parentNames.last),
    parentEmail: data.parentEmail,
    parentPhone: data.parentPhone,
    parentTwoFirstName: parentNames.twoFirst ?? "",
    parentTwoLastName: parentNames.twoLast ?? "",
    parentTwoName: joinName(parentNames.twoFirst, parentNames.twoLast),
    parentTwoEmail: data.parentTwoEmail,
    parentTwoPhone: data.parentTwoPhone,
    /** Only when the caller sent an address: what was saved ("" = cleared). */
    familyAddress:
      data.familyAddress === undefined
        ? undefined
        : familyStructuredAddress
          ? formatAddress(familyStructuredAddress)
          : "",
    familyStructuredAddress:
      data.familyAddress === undefined ? undefined : familyStructuredAddress,
    tuitionAmount: data.tuitionAmount,
    billingWarning,
  };
}

// Kills a student's or parent's login (auth.users row) and clears the
// roster row's user_id, so a lost-password-and-lost-email-access or a
// mis-typed-registration-email account can register fresh. The roster row
// itself (and everything keyed off its id - receipts, balance, quiz
// attempts, attendance) is never touched: students.user_id/
// family_parents.user_id are both ON DELETE SET NULL, not cascade.
export async function resetStudentAccountAction(studentId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const { data: student, error: lookupError } = await supabase
    .from("students")
    .select("id, user_id")
    .eq("id", studentId)
    .eq("teacher_id", user.id)
    .single();

  if (lookupError || !student) {
    throw new Error("Student not found");
  }

  if (!student.user_id) {
    throw new ExpectedError(
      "This student doesn't have an account to reset yet.",
    );
  }

  const supabaseAdmin = createServiceRoleClient();
  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(
    student.user_id,
  );

  if (deleteError) {
    // The auth user may already be gone (e.g. deleted directly via the
    // Supabase dashboard before this action existed) - clear the stale
    // link ourselves rather than leaving the student permanently unable
    // to re-register over something already effectively done.
    const { error: clearError } = await supabase
      .from("students")
      .update({ user_id: null })
      .eq("id", studentId);
    if (clearError) {
      throw deleteError;
    }
  }

  return { id: studentId };
}

export async function resetParentAccountAction(params: {
  studentId: string;
  parentSlot: "primary" | "secondary";
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const { data: student, error: studentLookupError } = await supabase
    .from("students")
    .select("id, family_id")
    .eq("id", params.studentId)
    .eq("teacher_id", user.id)
    .single();

  if (studentLookupError || !student) {
    throw new Error("Student not found");
  }

  const { data: parents, error: parentsLookupError } = await supabase
    .from("family_parents")
    .select("id, user_id, is_primary")
    .eq("family_id", student.family_id);

  if (parentsLookupError) {
    throw parentsLookupError;
  }

  const parent = (parents ?? []).find((p) =>
    params.parentSlot === "primary" ? p.is_primary : !p.is_primary,
  );

  if (!parent) {
    throw new Error("Parent not found");
  }

  if (!parent.user_id) {
    throw new ExpectedError(
      "This parent doesn't have an account to reset yet.",
    );
  }

  const supabaseAdmin = createServiceRoleClient();
  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(
    parent.user_id,
  );

  if (deleteError) {
    const { error: clearError } = await supabase
      .from("family_parents")
      .update({ user_id: null })
      .eq("id", parent.id);
    if (clearError) {
      throw deleteError;
    }
  }

  return { familyId: student.family_id, parentSlot: params.parentSlot };
}

export async function withdrawStudentAction(studentId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const withdrawnAt = new Date().toISOString();
  const { error } = await supabase
    .from("students")
    .update({ withdrawn_at: withdrawnAt })
    .eq("id", studentId)
    .eq("teacher_id", user.id);

  if (error) {
    throw error;
  }

  return { id: studentId, withdrawnAt };
}

export async function restoreStudentAction(studentId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  const { error } = await supabase
    .from("students")
    .update({ withdrawn_at: null })
    .eq("id", studentId)
    .eq("teacher_id", user.id);

  if (error) {
    throw error;
  }

  return { id: studentId, withdrawnAt: null as string | null };
}

// RLS on student_class_assignments only checks that the student belongs to
// the calling teacher, not the class - verify both explicitly here rather
// than rely on the database catching a cross-teacher class_id.
async function requireOwnedStudent(
  supabase: SupabaseServerClient,
  studentId: string,
  teacherId: string,
) {
  const { data: student, error } = await supabase
    .from("students")
    .select("id")
    .eq("id", studentId)
    .eq("teacher_id", teacherId)
    .single();

  if (error || !student) {
    throw new Error("Student not found");
  }
}

async function requireOwnedClass(
  supabase: SupabaseServerClient,
  classId: string,
  teacherId: string,
) {
  const { data: classRow, error } = await supabase
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("teacher_id", teacherId)
    .single();

  if (error || !classRow) {
    throw new Error("Class not found");
  }
}

export async function enrollStudentInClassAction(
  studentId: string,
  classId: string,
): Promise<{ billingWarning: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
  await requireOwnedStudent(supabase, studentId, user.id);
  await requireOwnedClass(supabase, classId, user.id);

  const { error } = await supabase
    .from("student_class_assignments")
    .upsert(
      { student_id: studentId, class_id: classId },
      { onConflict: "student_id,class_id", ignoreDuplicates: true },
    );

  if (error) {
    throw error;
  }

  const billingWarning = await computeStudentBillingMismatchWarning(
    supabase,
    studentId,
  );

  return { billingWarning };
}

export async function unenrollStudentFromClassAction(
  studentId: string,
  classId: string,
): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
  await requireOwnedStudent(supabase, studentId, user.id);
  await requireOwnedClass(supabase, classId, user.id);

  const { error } = await supabase
    .from("student_class_assignments")
    .delete()
    .eq("student_id", studentId)
    .eq("class_id", classId);

  if (error) {
    throw error;
  }
}

export async function getAttendanceAction(
  data: { classId: string; attendanceDate: string } | { eventId: string },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);

  // family_balance_transactions is embedded (not computed from
  // class.lesson_rate) so this reflects what was ACTUALLY posted - a
  // charge frozen at an old rate, or one that was never posted because
  // the class wasn't per-lesson yet at the time, shows the truth instead
  // of a client-side guess. See post_lesson_charge_row()'s future-only
  // repricing guard for why these can disagree with the class's current rate.
  let query = supabase
    .from("attendance_records")
    .select("student_id, status, family_balance_transactions(amount)")
    .eq("teacher_id", user.id);
  // A one-off lesson's marks belong to the lesson itself, not a class/date.
  query =
    "eventId" in data
      ? query.eq("calendar_event_id", data.eventId)
      : query.eq("class_id", data.classId).eq("attendance_date", data.attendanceDate);
  const { data: rows, error } = await query;

  if (error) {
    throw error;
  }

  return (rows ?? []).map((row) => ({
    student_id: row.student_id,
    status: row.status,
    chargedAmount: toChargedAmount(row.family_balance_transactions),
  }));
}

// family_balance_transactions is the "many" side of the embed (PostgREST
// can't know the partial unique index caps it at one row per attendance
// record), so it always comes back as an array - collapse it to the
// single amount that's actually there, or null.
function toChargedAmount(
  transactions: unknown,
): number | null {
  const rows = transactions as Array<{ amount: string | number }> | null;
  const amount = rows?.[0]?.amount;
  return amount === undefined ? null : Number(amount);
}

export async function setAttendanceAction(data: {
  classId: string;
  className: string;
  studentId: string;
  attendanceDate: string;
  status: "present" | "late" | "absent" | "split" | "";
  /**
   * A one-off lesson's mark: classId/className are ignored, the mark
   * belongs to this calendar event (see setOneOffAttendance).
   */
  eventId?: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
  if (data.eventId) {
    return setOneOffAttendance(supabase, user.id, { ...data, eventId: data.eventId });
  }
  // Belt-and-braces alongside the trigger's own teacher_id check
  // (post_lesson_charge_row(), see the per-lesson-billing-tenant-fix
  // migration): attendance_records RLS only checks the row's own
  // teacher_id, never that class_id/student_id actually belong to that
  // teacher, so this is the one place that gap could otherwise be
  // exploited to write an attendance row - and now a billing charge -
  // against another teacher's class/student.
  await requireOwnedClass(supabase, data.classId, user.id);
  await requireOwnedStudent(supabase, data.studentId, user.id);

  if (!data.status) {
    const { error } = await supabase
      .from("attendance_records")
      .delete()
      .match({
        teacher_id: user.id,
        class_id: data.classId,
        student_id: data.studentId,
        attendance_date: data.attendanceDate,
      });

    if (error) {
      throw error;
    }

    // The FK cascade already removed any lesson_charge with the record -
    // and any absence notice still waiting to be sent.
    return { studentId: data.studentId, status: "", chargedAmount: null };
  }

  const { data: row, error } = await supabase
    .from("attendance_records")
    .upsert(
      {
        teacher_id: user.id,
        class_id: data.classId,
        class_name: data.className,
        student_id: data.studentId,
        attendance_date: data.attendanceDate,
        status: data.status,
      },
      { onConflict: "teacher_id,class_id,student_id,attendance_date" }
    )
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  // Absence notices (lib/push/absences.ts): sent or queued for "absent",
  // withdrawn if a waiting one is corrected to anything else.
  const attendanceRecordId = row.id as string;
  runAfterResponse(() =>
    handleAttendanceChange(createServiceRoleClient(), {
      attendanceRecordId,
      classId: data.classId,
      className: data.className,
      studentId: data.studentId,
      attendanceDate: data.attendanceDate,
      status: data.status,
      triggeredBy: user.id,
    }),
  );

  // Read back what post_lesson_charge_row() actually posted (or removed)
  // for this mark, rather than computing a guess from the class's
  // current rate - the two can legitimately disagree (see
  // getAttendanceAction's chargedAmount comment).
  const { data: transaction } = await supabase
    .from("family_balance_transactions")
    .select("amount")
    .eq("attendance_record_id", row.id)
    .maybeSingle();

  return {
    studentId: data.studentId,
    status: data.status,
    chargedAmount: transaction ? Number(transaction.amount) : null,
  };
}

// A one-off lesson's attendance: the mark belongs to the lesson (class_id
// null, calendar_event_id set, class_name "Ιδιαίτερο μάθημα") and is
// charged at the lesson's own price, if it has one (post_lesson_charge(),
// see the one-off-attendance migration). Everything is taken from the
// teacher's own event row - the student and date the client sent must
// match it, so a mark can't be filed against someone else's lesson.
async function setOneOffAttendance(
  supabase: SupabaseServerClient,
  teacherId: string,
  data: {
    eventId: string;
    studentId: string;
    attendanceDate: string;
    status: "present" | "late" | "absent" | "split" | "";
  },
) {
  const { data: event, error: eventError } = await supabase
    .from("calendar_events")
    .select("id, event_date, start_time, end_time, student_id")
    .eq("id", data.eventId)
    .eq("teacher_id", teacherId)
    .eq("event_type", "ad_hoc_lesson")
    .maybeSingle();
  if (eventError || !event) {
    throw new ExpectedError("That lesson no longer exists");
  }
  if (event.student_id !== data.studentId || event.event_date !== data.attendanceDate) {
    throw new ExpectedError("That student isn't in this lesson");
  }

  if (!data.status) {
    const { error } = await supabase
      .from("attendance_records")
      .delete()
      .match({
        teacher_id: teacherId,
        calendar_event_id: data.eventId,
        student_id: data.studentId,
      });
    if (error) {
      throw error;
    }
    return { studentId: data.studentId, status: "", chargedAmount: null };
  }

  const { data: row, error } = await supabase
    .from("attendance_records")
    .upsert(
      {
        teacher_id: teacherId,
        class_id: null,
        calendar_event_id: data.eventId,
        class_name: ONE_OFF_CLASS_NAME,
        student_id: data.studentId,
        attendance_date: event.event_date,
        status: data.status,
      },
      { onConflict: "calendar_event_id,student_id" },
    )
    .select("id")
    .single();
  if (error) {
    throw error;
  }

  const attendanceRecordId = row.id as string;
  runAfterResponse(() =>
    handleAttendanceChange(createServiceRoleClient(), {
      attendanceRecordId,
      classId: null,
      className: ONE_OFF_CLASS_NAME,
      studentId: data.studentId,
      attendanceDate: event.event_date,
      status: data.status,
      triggeredBy: teacherId,
      lessonEnd: event.end_time ?? oneHourAfter(event.start_time),
    }),
  );

  const { data: transaction } = await supabase
    .from("family_balance_transactions")
    .select("amount")
    .eq("attendance_record_id", row.id)
    .maybeSingle();

  return {
    studentId: data.studentId,
    status: data.status,
    chargedAmount: transaction ? Number(transaction.amount) : null,
  };
}

// A one-off lesson saved without an end time runs an hour (the companion's
// occurrenceWindow() makes the same assumption).
function oneHourAfter(startTime: string | null): string | null {
  if (!startTime) return null;
  const minutes = timeToMinutes(startTime) + 60;
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
