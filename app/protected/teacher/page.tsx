import { cookies, headers } from "next/headers";
import { addressFromFamilyRow, type StructuredAddress } from "@/lib/address";
import { redirect } from "next/navigation";
import { userAgent } from "next/server";

import { TeacherDashboard } from "@/components/teacher-dashboard";
import { createClient } from "@/lib/supabase/server";
import { selectAllResult } from "@/lib/supabase/select-all";
import type { AttendanceStatus } from "@/lib/attendance-records";
import type { AttendanceRecord, CalendarEvent } from "@/lib/types/database";
import { getBusinessSettingsAction } from "@/app/protected/teacher/business-settings-actions";
import { getAppSettingsAction } from "@/app/protected/teacher/app-settings-actions";
import { listReceiptsAction } from "@/app/protected/teacher/receipt-actions";
import { listExpensesAction } from "@/app/protected/teacher/expense-actions";
import { listExpenseMonthsAction } from "@/app/protected/teacher/expense-mydata-actions";
import {
  listChargeRunsAction,
  listFamilyBalancesAction,
} from "@/app/protected/teacher/billing-actions";
import {
  listAssessmentsAction,
  listAssessmentAssignmentsAction,
} from "@/app/protected/teacher/assessments-actions";
import { listHomeworkAction } from "@/app/protected/teacher/homework-actions";
import {
  isPhone,
  teacherHomeFor,
  TEACHER_APP_HOME,
  TEACHER_VIEW_COOKIE,
} from "@/lib/teacher-app/view";
import { parseTeacherSection } from "@/lib/teacher-sections";

// The Supabase client has no Database generic here, so its select-string
// parser can't determine embed cardinality and infers every embed as an
// array. At runtime, `families` is embedded via the forward FK on
// students.family_id (many students -> one family), so PostgREST actually
// returns a single object (or null), not an array - only the NESTED
// family_parents (has-many from families' side) is really an array.
// Indexing families as an array (families?.[0]) silently returns undefined
// on the real response and drops every parent, so this cast corrects the
// type to match actual runtime shape instead of runtime code moving to
// match the (wrong) inferred type.
type FamilyParentRow = {
  id: string;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
  user_id: string | null;
};
type StudentFamilyEmbed = {
  id: string;
  address: string | null;
  address_street: string | null;
  address_number: string | null;
  address_postal_code: string | null;
  address_city: string | null;
  address_legacy: string | null;
  family_parents: FamilyParentRow[];
} | null;

export default async function TeacherPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/teacher-login");
  }

  const { data: teacherRow } = await supabase
    .from("teachers")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!teacherRow) {
    redirect("/");
  }

  // Phones open the companion unless the teacher chose the console from its
  // menu (covers bookmarks and old links; /start applies the same rule). A
  // link to a specific tab (`?section=`, e.g. from a teacher alert) always
  // opens the console, since the companion has no such screen.
  const [requestHeaders, cookieStore, query] = await Promise.all([
    headers(),
    cookies(),
    searchParams,
  ]);
  const initialSection = parseTeacherSection(query.section);
  const home = teacherHomeFor({
    isMobile: isPhone(userAgent({ headers: requestHeaders }).device.type),
    cookie: cookieStore.get(TEACHER_VIEW_COOKIE)?.value,
  });
  if (home === TEACHER_APP_HOME && !initialSection) {
    redirect(TEACHER_APP_HOME);
  }

  const [
    { data: classes, error: classesError },
    { data: scheduleSlots, error: scheduleError },
    { data: students, error: studentsError },
    { data: attendance, error: attendanceError },
    { data: quizzes, error: quizzesError },
    { data: calendarEvents, error: calendarError },
  ] = await Promise.all([
    supabase
      .from("classes")
      .select(
        "id, name, hours_per_week, grade, archived_at, created_at, start_date, finish_date, billing_type, lesson_rate",
      )
      .eq("teacher_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("class_schedule_slots")
      .select("day, time, class_id, is_two_hour, end_time, student_ids")
      .eq("teacher_id", user.id),
    supabase
      .from("students")
      .select(
        "id, first_name, last_name, grade_level, email, phone, user_id, tuition_amount, created_at, family_id, withdrawn_at, families(id, address, address_street, address_number, address_postal_code, address_city, address_legacy, family_parents(id, name, first_name, last_name, email, phone, is_primary, user_id)), student_class_assignments(class_id)"
      )
      .eq("teacher_id", user.id)
      .order("created_at", { ascending: false }),
    // Paged: PostgREST silently stops at 1000 rows, and attendance passes
    // that within a school year.
    selectAllResult<Pick<AttendanceRecord, "student_id" | "class_id" | "class_name" | "attendance_date"> & { status: AttendanceStatus }>((from, to) =>
      supabase
        .from("attendance_records")
        .select("student_id, class_id, class_name, attendance_date, status")
        .eq("teacher_id", user.id)
        .order("attendance_date", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("quizzes")
      .select("id, title, description, time_limit_minutes, created_at")
      .eq("teacher_id", user.id)
      .order("created_at", { ascending: false }),
    // Paged like attendance: sorted ascending, so past the row cap the
    // newest events would be the ones dropped.
    selectAllResult<CalendarEvent>((from, to) =>
      supabase
        .from("calendar_events")
        .select(
          "id, event_type, event_date, start_time, end_time, class_id, class_name, student_id, student_name, contact_name, contact_phone, title, notes, cancellation_reason, closure_id, closure_from, closure_to, created_at",
        )
        .eq("teacher_id", user.id)
        .order("event_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);

  const loadErrors = [
    classesError?.message,
    scheduleError?.message,
    studentsError?.message,
    attendanceError?.message,
    quizzesError?.message,
    calendarError?.message,
  ].filter(Boolean) as string[];

  const initialClasses = (classes ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    hoursPerWeek: item.hours_per_week,
    grade: item.grade,
    archivedAt: item.archived_at,
    startDate: item.start_date,
    finishDate: item.finish_date,
    billingType: item.billing_type as "monthly" | "per_lesson",
    lessonRate: item.lesson_rate === null ? null : Number(item.lesson_rate),
  }));

  const initialSlots = (scheduleSlots ?? []).map((slot) => ({
    day: slot.day,
    time: slot.time,
    classId: slot.class_id,
    isTwoHour: slot.is_two_hour,
    endTime: slot.end_time,
    studentIds: (slot.student_ids as string[] | null) ?? null,
  }));

  const initialStudents = (students ?? []).map((student) => {
    const familyEmbed = student.families as unknown as StudentFamilyEmbed;
    const parents = familyEmbed?.family_parents ?? [];
    const primaryParent = parents.find((parent) => parent.is_primary) ?? parents[0];
    const secondaryParent = parents.find((parent) => !parent.is_primary);

    return {
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
      gradeLevel: student.grade_level ?? "",
      email: student.email ?? "",
      phone: student.phone ?? "",
      hasAccount: student.user_id != null,
      familyId: student.family_id,
      withdrawnAt: student.withdrawn_at,
      parentFirstName: primaryParent?.first_name ?? "",
      parentLastName: primaryParent?.last_name ?? "",
      parentName: primaryParent?.name ?? "",
      parentEmail: primaryParent?.email ?? "",
      parentPhone: primaryParent?.phone ?? "",
      parentHasAccount: primaryParent?.user_id != null,
      parentTwoFirstName: secondaryParent?.first_name ?? "",
      parentTwoLastName: secondaryParent?.last_name ?? "",
      parentTwoName: secondaryParent?.name ?? "",
      parentTwoEmail: secondaryParent?.email ?? "",
      parentTwoPhone: secondaryParent?.phone ?? "",
      parentTwoHasAccount: secondaryParent?.user_id != null,
      familyAddress: familyEmbed?.address ?? "",
      familyStructuredAddress: addressFromFamilyRow(familyEmbed),
      tuitionAmount:
        student.tuition_amount === null || student.tuition_amount === undefined
          ? ""
          : String(student.tuition_amount),
      assignedClassIds:
        student.student_class_assignments?.map((row) => row.class_id) ?? [],
    };
  });

  const familyMap = new Map<
    string,
    {
      id: string;
      parentNames: string[];
      parentEmails: string[];
      studentNames: string[];
      address: string | null;
      structuredAddress: StructuredAddress | null;
      addressLegacy: string | null;
    }
  >();
  for (const student of students ?? []) {
    const familyId = student.family_id;
    if (!familyMap.has(familyId)) {
      const familyEmbed = student.families as unknown as StudentFamilyEmbed;
      const parents = familyEmbed?.family_parents ?? [];
      familyMap.set(familyId, {
        id: familyId,
        parentNames: parents.map((p) => p.name).filter((n): n is string => Boolean(n)),
        parentEmails: parents.map((p) => p.email).filter((e): e is string => Boolean(e)),
        studentNames: [],
        address: familyEmbed?.address ?? null,
        structuredAddress: addressFromFamilyRow(familyEmbed),
        addressLegacy: familyEmbed?.address_legacy ?? null,
      });
    }
    familyMap
      .get(familyId)!
      .studentNames.push(`${student.first_name} ${student.last_name}`);
  }
  const initialFamilies = Array.from(familyMap.values());

  const initialAttendance = (attendance ?? []).map((record) => ({
    studentId: record.student_id,
    classId: record.class_id,
    className: record.class_name,
    attendanceDate: record.attendance_date,
    status: record.status,
  }));

  const quizIds = (quizzes ?? []).map((quiz) => quiz.id);
  const questionCountByQuiz = new Map<string, number>();
  const assignedClassesByQuiz = new Map<
    string,
    {
      id: string;
      name: string;
      shuffleQuestions: boolean;
      maxAttempts: number | null;
      dueDate: string | null;
    }[]
  >();
  const quizzesWithAttempts = new Set<string>();
  if (quizIds.length > 0) {
    const classNameById = new Map(
      (classes ?? []).map((classRow) => [classRow.id, classRow.name]),
    );

    const [{ data: questionRows }, { data: assignmentRows }, { data: attemptRows }] =
      await Promise.all([
        selectAllResult<{ quiz_id: string }>((from, to) =>
          supabase.from("quiz_questions").select("quiz_id").in("quiz_id", quizIds).order("id").range(from, to),
        ),
        supabase
          .from("quiz_assignments")
          .select("quiz_id, class_id, shuffle_questions, max_attempts, due_date")
          .in("quiz_id", quizIds),
        selectAllResult<{ quiz_id: string }>((from, to) =>
          supabase.from("quiz_attempts").select("quiz_id").in("quiz_id", quizIds).order("id").range(from, to),
        ),
      ]);

    for (const row of questionRows ?? []) {
      questionCountByQuiz.set(
        row.quiz_id,
        (questionCountByQuiz.get(row.quiz_id) ?? 0) + 1,
      );
    }

    for (const row of assignmentRows ?? []) {
      const list = assignedClassesByQuiz.get(row.quiz_id) ?? [];
      list.push({
        id: row.class_id,
        name: classNameById.get(row.class_id) ?? "",
        shuffleQuestions: row.shuffle_questions,
        maxAttempts: row.max_attempts,
        dueDate: row.due_date,
      });
      assignedClassesByQuiz.set(row.quiz_id, list);
    }

    for (const row of attemptRows ?? []) {
      quizzesWithAttempts.add(row.quiz_id);
    }
  }

  const initialQuizzes = (quizzes ?? []).map((quiz) => ({
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    timeLimitMinutes: quiz.time_limit_minutes,
    assignedClasses: assignedClassesByQuiz.get(quiz.id) ?? [],
    questionCount: questionCountByQuiz.get(quiz.id) ?? 0,
    hasAttempts: quizzesWithAttempts.has(quiz.id),
    createdAt: quiz.created_at,
  }));

  // Business identity + integration config. Credential *statuses* only -
  // getBusinessSettingsAction never returns a decrypted value.
  //
  // Parallelized - each of these does its own auth handshake (createClient
  // + getUser + requireTeacher) before its query, so awaiting them one at
  // a time serially stacks up seven round-trips of latency with no
  // loading.tsx to show progress in between. That's directly why a slow
  // connection to the database made this page load feel "stuck" after two
  // more calls (assessments) were added to the chain - Promise.all bounds
  // the wait to the slowest single call instead of the sum of all of them.
  const [
    businessSettings,
    initialReceipts,
    initialExpenses,
    initialExpenseMonths,
    initialFamilyBalances,
    initialChargeRuns,
    initialAssessments,
    initialAssessmentAssignments,
    initialHomework,
    appSettings,
  ] = await Promise.all([
    getBusinessSettingsAction(),
    listReceiptsAction(),
    listExpensesAction(),
    // Null (the card offers a reload) if the tables are missing or unreachable.
    listExpenseMonthsAction().catch(() => null),
    listFamilyBalancesAction(),
    listChargeRunsAction(),
    listAssessmentsAction(),
    listAssessmentAssignmentsAction(),
    listHomeworkAction(),
    // Null (the App tab offers "try again") rather than failing the whole
    // console if the notifications tables are missing or unreachable.
    getAppSettingsAction().catch(() => null),
  ]);

  return (
    <TeacherDashboard
      initialClasses={initialClasses}
      initialSlots={initialSlots}
      initialStudents={initialStudents}
      initialFamilies={initialFamilies}
      initialAttendance={initialAttendance}
      initialQuizzes={initialQuizzes}
      initialAssessments={initialAssessments}
      initialAssessmentAssignments={initialAssessmentAssignments}
      initialHomework={initialHomework}
      businessProfile={businessSettings.profile}
      integrationSettings={businessSettings.integrations}
      credentialStatuses={businessSettings.credentialStatuses}
      initialReceipts={initialReceipts}
      initialExpenses={initialExpenses}
      initialExpenseMonths={initialExpenseMonths}
      initialFamilyBalances={initialFamilyBalances}
      initialChargeRuns={initialChargeRuns}
      initialCalendarEvents={calendarEvents ?? []}
      appSettings={appSettings}
      loadErrors={loadErrors}
      initialSection={initialSection}
    />
  );
}
