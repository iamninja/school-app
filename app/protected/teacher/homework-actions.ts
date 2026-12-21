"use server";

import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import { notifyAfterResponse } from "@/lib/push/hooks";
import { formatShortDateEl } from "@/lib/push/athens-time";
import { shortNote } from "@/lib/push/values";
import type { Homework, HomeworkInput, TeacherHomeworkListItem } from "@/lib/types/database";
import {
  keepMentioned,
  MAX_HOMEWORK_EXERCISES,
  sectionLabel,
  type ExercisePick,
  type HomeworkExercise,
} from "@/lib/homework/exercises";
import type { ExerciseSection } from "@/lib/library/sync";
import { loadPickerBooks } from "@/lib/homework/books";
import type { PickerBook } from "@/lib/homework/exercises";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

const HOMEWORK_COLUMNS = "id, class_id, note, due_date, created_at, pinned";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

async function requireTeacherSession(): Promise<{
  supabase: SupabaseServerClient;
  userId: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
  return { supabase, userId: user.id };
}

// Shared by create/update - turns a raw Postgres CHECK violation into a
// readable ExpectedError before it ever reaches the database.
function validateHomeworkFields(input: {
  note: string;
  dueDate?: string | null;
}): { note: string; due_date: string | null } {
  const note = input.note.trim();
  if (!note) {
    throw new ExpectedError("Give the homework a note");
  }
  if (input.dueDate && !isValidDateString(input.dueDate)) {
    throw new ExpectedError("Pick a valid due date");
  }
  return { note, due_date: input.dueDate || null };
}

/**
 * The picked exercises as stored: each checked against its library file
 * (it must still have that exercise; its page comes from there), then only
 * those the note still mentions. A pick that no longer matches is dropped,
 * not an error: the note is what the teacher wrote.
 */
async function resolvePicks(
  supabase: SupabaseServerClient,
  note: string,
  picks: ExercisePick[] | undefined,
): Promise<HomeworkExercise[]> {
  if (!picks || picks.length === 0) return [];
  if (!Array.isArray(picks) || picks.length > MAX_HOMEWORK_EXERCISES) {
    throw new ExpectedError("Too many exercises picked");
  }
  const valid = picks.filter(
    (pick) =>
      pick &&
      typeof pick.fileId === "string" &&
      typeof pick.section === "string" &&
      Number.isInteger(pick.n),
  );
  const fileIds = [...new Set(valid.map((pick) => pick.fileId))];
  if (fileIds.length === 0) return [];

  const { data, error } = await supabase
    .from("library_files")
    .select("id, name, exercises")
    .in("id", fileIds);
  if (error) throw error;
  const files = new Map(
    ((data ?? []) as { id: string; name: string; exercises: ExerciseSection[] }[]).map((row) => [
      row.id,
      row,
    ]),
  );

  const resolved: HomeworkExercise[] = [];
  const seen = new Set<string>();
  for (const pick of valid) {
    const key = `${pick.fileId}|${pick.section}|${pick.n}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const file = files.get(pick.fileId);
    const section = file?.exercises.find((item) => item.section === pick.section);
    const page = section?.exercises.find(([n]) => n === pick.n)?.[1];
    if (!file || page === undefined) continue;
    resolved.push({
      file_id: file.id,
      section: pick.section,
      label: sectionLabel(file.name, pick.section),
      n: pick.n,
      page,
    });
  }
  return keepMentioned(note, resolved);
}

type RawHomeworkRow = Homework & { classes: { name: string } | null };

function toTeacherHomeworkListItem(row: RawHomeworkRow): TeacherHomeworkListItem {
  const { classes, ...homework } = row;
  return { ...homework, className: classes?.name ?? "" };
}

/**
 * The class's books with their exercises, for the desktop's exercise picker
 * (the companion app loads them with the page). Empty when the class has no
 * grade or its grade has no books.
 */
export async function loadHomeworkBooksAction(classId: string): Promise<PickerBook[]> {
  const { supabase, userId } = await requireTeacherSession();
  return loadPickerBooks(supabase, userId, classId);
}

export async function listHomeworkAction(): Promise<TeacherHomeworkListItem[]> {
  const { supabase, userId } = await requireTeacherSession();

  const { data, error } = await supabase
    .from("homework")
    .select(`${HOMEWORK_COLUMNS}, classes:class_id (name)`)
    .eq("teacher_id", userId)
    .order("created_at", { ascending: false });

  if (error) throw error;

  return ((data ?? []) as unknown as RawHomeworkRow[]).map(
    toTeacherHomeworkListItem,
  );
}

export async function createHomeworkAction(
  input: HomeworkInput,
): Promise<TeacherHomeworkListItem> {
  const { supabase, userId } = await requireTeacherSession();

  const fields = validateHomeworkFields(input);
  const exercises = await resolvePicks(supabase, fields.note, input.exercises);

  // Ownership re-validation: class_id is never trusted from the client -
  // re-fetched scoped by teacher_id, and this fetch doubles as the
  // className source for the returned list item.
  const { data: classRow, error: classError } = await supabase
    .from("classes")
    .select("id, name")
    .eq("id", input.classId)
    .eq("teacher_id", userId)
    .maybeSingle();
  if (classError || !classRow) {
    throw new ExpectedError("That class no longer exists");
  }

  const { data: inserted, error: insertError } = await supabase
    .from("homework")
    .insert({
      teacher_id: userId,
      class_id: classRow.id,
      note: fields.note,
      due_date: fields.due_date,
      exercises,
    })
    .select(HOMEWORK_COLUMNS)
    .single();
  if (insertError) throw insertError;

  const homework = inserted as unknown as Homework;
  if (input.notify !== false) {
    notifyAfterResponse({
      event: "homework",
      to: { kind: "class_students", classId: classRow.id },
      classId: classRow.id,
      values: {
        class: classRow.name,
        note: shortNote(fields.note),
        due_date: fields.due_date ? formatShortDateEl(fields.due_date) : null,
      },
      tag: `homework-${homework.id}`,
      triggeredBy: userId,
    });
  }

  return {
    ...homework,
    className: classRow.name,
  };
}

export async function updateHomeworkAction(
  homeworkId: string,
  input: { note: string; dueDate?: string | null },
): Promise<TeacherHomeworkListItem> {
  const { supabase, userId } = await requireTeacherSession();

  const { data: existing, error: existingError } = await supabase
    .from("homework")
    .select(`${HOMEWORK_COLUMNS}, exercises, classes:class_id (name)`)
    .eq("id", homeworkId)
    .eq("teacher_id", userId)
    .maybeSingle();
  if (existingError || !existing) {
    throw new ExpectedError("That homework item no longer exists");
  }

  const fields = validateHomeworkFields(input);
  // Exercises deleted from the note are dropped with it.
  const stored = (existing as { exercises?: HomeworkExercise[] | null }).exercises ?? [];
  const exercises = keepMentioned(fields.note, stored);

  const { data: updated, error: updateError } = await supabase
    .from("homework")
    .update({ note: fields.note, due_date: fields.due_date, exercises })
    .eq("id", homeworkId)
    .eq("teacher_id", userId)
    .select(HOMEWORK_COLUMNS)
    .single();
  if (updateError) throw updateError;

  return toTeacherHomeworkListItem({
    ...(updated as unknown as Homework),
    classes: (existing as unknown as RawHomeworkRow).classes,
  });
}

export async function deleteHomeworkAction(homeworkId: string): Promise<void> {
  const { supabase, userId } = await requireTeacherSession();

  const { error } = await supabase
    .from("homework")
    .delete()
    .eq("id", homeworkId)
    .eq("teacher_id", userId);
  if (error) throw error;
}

/** Pins or unpins one homework item; returns the stored value. */
export async function setHomeworkPinnedAction(
  homeworkId: string,
  pinned: boolean,
): Promise<boolean> {
  const { supabase, userId } = await requireTeacherSession();

  const { data, error } = await supabase
    .from("homework")
    .update({ pinned: Boolean(pinned) })
    .eq("id", homeworkId)
    .eq("teacher_id", userId)
    .select("pinned")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ExpectedError("That homework item no longer exists");
  return data.pinned;
}
