"use server";

import { PORTAL_CLASS_FILE_COLUMNS, portalClassFiles } from "@/lib/class-files";
import { homeworkExerciseLinks } from "@/lib/homework/links";
import { assessmentSyllabusLinks } from "@/lib/assessments/links";
import { hourIncludes } from "@/lib/class-hours";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { practiceSummary, sanitizeProgress } from "@/lib/practice-progress";
import { athensToday } from "@/lib/push/athens-time";
import { redirect } from "next/navigation";
import {
  createRoleAuthUser,
  lookupRoleEmail,
  signInAsRole,
} from "@/lib/auth/role-account-actions";
import { isAssessmentAssignmentLate } from "@/lib/assessment-status";
import type {
  StudentEmailCheckResult,
  StudentDashboardData,
  StudentClassAssignmentWithClass,
  ClassScheduleSlot,
  AttendanceRecord,
  ActionResult,
  QuizSummary,
  PortalCalendarEvent,
  AssessmentSummary,
  AssessmentAssignmentWithAssessment,
  ClassFileSummary,
  HomeworkSummary,
} from "@/lib/types/database";

/**
 * Check if an email exists in the students table and is not already registered
 * Uses service role client to bypass RLS since user is not authenticated during signup
 */
export async function checkStudentEmailAction(
  email: string,
): Promise<StudentEmailCheckResult> {
  return lookupRoleEmail(email, {
    role: "student",
    table: "students",
    columns: "id, user_id, first_name, last_name, email",
    notFoundError:
      "Δεν βρέθηκε μαθητής με αυτό το email. Επικοινωνήστε με τον καθηγητή σας.",
    toSuccess: (row: {
      id: string;
      user_id: string | null;
      first_name: string;
      last_name: string;
    }) => ({
      studentId: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
    }),
  });
}

/**
 * Sign up a student - creates auth user and links to existing student record
 */
export async function signUpStudentAction(data: {
  email: string;
  password: string;
}): Promise<ActionResult> {
  const emailCheck = await checkStudentEmailAction(data.email);
  if (!emailCheck.exists) {
    return { error: emailCheck.error };
  }

  return createRoleAuthUser({
    role: "student",
    table: "students",
    recordId: emailCheck.studentId,
    email: data.email,
    password: data.password,
  });
}

/**
 * Sign in a student
 */
export async function signInStudentAction(data: {
  email: string;
  password: string;
}): Promise<ActionResult | never> {
  return signInAsRole({
    role: "student",
    table: "students",
    email: data.email,
    password: data.password,
    useServiceRoleForVerification: false,
    redirectTo: "/student-dashboard",
  });
}

/**
 * Get student dashboard data
 */
export async function getStudentDashboardDataAction(): Promise<
  StudentDashboardData | never
> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return redirect("/auth/student-login");
  }

  // Get student info
  const { data: student, error: studentError } = await supabase
    .from("students")
    .select(
      `
      id,
      first_name,
      last_name,
      grade_level,
      email,
      tuition_amount,
      family_id
    `,
    )
    .eq("user_id", user.id)
    .single();

  if (studentError || !student) {
    return redirect("/auth/student-login");
  }

  // Get parent info
  const { data: parents } = await supabase
    .from("family_parents")
    .select("name, email, phone, is_primary")
    .eq("family_id", student.family_id)
    .order("is_primary", { ascending: false });

  // Get assigned classes
  const { data: classAssignments } = await supabase
    .from("student_class_assignments")
    .select(
      `
      class_id,
      classes:class_id (
        id,
        name,
        hours_per_week,
        archived_at,
        start_date,
        finish_date
      )
    `,
    )
    .eq("student_id", student.id);

  // Get class schedules
  const classIds =
    (classAssignments as StudentClassAssignmentWithClass[] | null)
      ?.map((a) => a.class_id)
      .filter(Boolean) || [];
  const { data: scheduleRows } = await supabase
    .from("class_schedule_slots")
    .select("class_id, day, time, is_two_hour, end_time, student_ids")
    .in("class_id", classIds);
// Only the hours that include this student (lib/class-hours.ts): a split
// hour's list never reaches the browser, and a student's own hour shows
// only to them and their parents.
  const schedules = ownHours(scheduleRows, student.id);

  // Get attendance records
  const { data: attendance } = await supabase
    .from("attendance_records")
    .select("class_id, class_name, attendance_date, status")
    .eq("student_id", student.id)
    .order("attendance_date", { ascending: false })
    .limit(300);

  const classNameById = new Map(
    (classAssignments as StudentClassAssignmentWithClass[] | null ?? []).map(
      (a) => [a.class_id, a.classes.name],
    ),
  );

  // Get quizzes assigned to this student's classes, plus their own attempts
  let quizzes: QuizSummary[] = [];
  if (classIds.length > 0) {
    const { data: assignmentRows } = await supabase
      .from("quiz_assignments")
      .select("quiz_id, class_id, max_attempts, due_date")
      .in("class_id", classIds);

    const quizIds = [...new Set((assignmentRows ?? []).map((a) => a.quiz_id))];
    const classNamesByQuiz = new Map<string, string[]>();
    const maxAttemptsRowsByQuiz = new Map<string, (number | null)[]>();
    for (const row of assignmentRows ?? []) {
      const list = classNamesByQuiz.get(row.quiz_id) ?? [];
      list.push(classNameById.get(row.class_id) ?? "");
      classNamesByQuiz.set(row.quiz_id, list);

      const maxAttemptsList = maxAttemptsRowsByQuiz.get(row.quiz_id) ?? [];
      maxAttemptsList.push(row.max_attempts);
      maxAttemptsRowsByQuiz.set(row.quiz_id, maxAttemptsList);
    }
    // Most generous limit across every class this quiz is assigned to for
    // this student - null (unlimited) wins over any finite number,
    // mirroring is_quiz_shuffled_for_student's permissive-OR resolution.
    const dueDateByQuiz = new Map<string, string>();
    for (const row of assignmentRows ?? []) {
      const current = dueDateByQuiz.get(row.quiz_id);
      if (row.due_date && (!current || row.due_date < current)) {
        dueDateByQuiz.set(row.quiz_id, row.due_date);
      }
    }
    const maxAttemptsByQuiz = new Map<string, number | null>();
    for (const [quizId, rows] of maxAttemptsRowsByQuiz) {
      maxAttemptsByQuiz.set(
        quizId,
        rows.some((value) => value === null)
          ? null
          : Math.max(...(rows as number[])),
      );
    }

    if (quizIds.length > 0) {
      const [{ data: quizRows }, { data: attempts }, { data: questions }] =
        await Promise.all([
          supabase.from("quizzes").select("id, title").in("id", quizIds),
          supabase
            .from("quiz_attempts")
            .select("id, quiz_id, score, submitted_at")
            .eq("student_id", student.id)
            .in("quiz_id", quizIds),
          // Totals only: the questions themselves stay closed until the quiz
          // is started (20261115213340_quiz-timer-server-side.sql).
          supabase.rpc("quiz_max_scores", { quiz_ids: quizIds }),
        ]);

      const attemptByQuiz = new Map(
        (attempts ?? []).map((attempt) => [attempt.quiz_id, attempt]),
      );
      const maxScoreByQuiz = new Map<string, number>();
      for (const row of (questions ?? []) as { quiz_id: string; max_score: number | string }[]) {
        maxScoreByQuiz.set(row.quiz_id, Number(row.max_score));
      }

      const attemptIds = (attempts ?? []).map((attempt) => attempt.id);
      const { data: bestRows } =
        attemptIds.length > 0
          ? await supabase
              .from("quiz_attempt_bests")
              .select("attempt_id, score, attempts_used")
              .in("attempt_id", attemptIds)
          : { data: [] as { attempt_id: string; score: number; attempts_used: number }[] };
      const bestByAttempt = new Map(
        (bestRows ?? []).map((row) => [row.attempt_id, row]),
      );

      quizzes = (quizRows ?? []).map((quiz) => {
        const attempt = attemptByQuiz.get(quiz.id);
        const best = attempt ? bestByAttempt.get(attempt.id) : undefined;
        const maxAttempts = maxAttemptsByQuiz.get(quiz.id) ?? null;
        const attemptsUsed = best?.attempts_used ?? (attempt ? 1 : 0);

        return {
          id: quiz.id,
          title: quiz.title,
          className: (classNamesByQuiz.get(quiz.id) ?? []).join(", "),
          completed: Boolean(attempt),
          score: attempt?.score ?? null,
          maxScore: maxScoreByQuiz.get(quiz.id) ?? 0,
          submittedAt: attempt?.submitted_at ?? null,
          quizDeleted: false,
          bestScore: best?.score ?? attempt?.score ?? null,
          attemptsUsed,
          maxAttempts,
          canRetake:
            Boolean(attempt) &&
            (maxAttempts === null || attemptsUsed < maxAttempts),
          dueDate: dueDateByQuiz.get(quiz.id) ?? null,
        };
      });
    }
  }

  // Get homework assigned to this student's classes
  let homework: HomeworkSummary[] = [];
  let files: ClassFileSummary[] = [];
  if (classIds.length > 0) {
    const { data: homeworkRows } = await supabase
      .from("homework")
      .select("id, class_id, note, due_date, created_at, pinned, exercises")
      .in("class_id", classIds)
      .order("due_date", { ascending: true, nullsFirst: false });

    const exerciseLinks = await homeworkExerciseLinks(supabase, homeworkRows ?? []);
    homework = (homeworkRows ?? []).map((row) => ({
      id: row.id,
      className: classNameById.get(row.class_id) ?? "",
      note: row.note,
      dueDate: row.due_date,
      createdAt: row.created_at,
      pinned: row.pinned ?? false,
      exercises: exerciseLinks.get(row.id) ?? [],
    }));

    // Class files: attached ones go with their homework, the rest are
    // the class file list. A failed read (no table yet) shows none.
    const { data: fileRows, error: filesError } = await supabase
      .from("class_files")
      .select(PORTAL_CLASS_FILE_COLUMNS)
      .in("class_id", classIds);
    if (!filesError) {
      const split = portalClassFiles(fileRows ?? [], classNameById);
      files = split.files;
      homework = homework.map((item) => ({
        ...item,
        files: split.byHomework.get(item.id) ?? [],
      }));
    }
  }

  // Attempts whose quiz has since been deleted (quiz_id is SET NULL on
  // delete) aren't reachable via quiz_assignments above - the quiz's own
  // assignment rows are gone too. Surface them from their quiz_title/
  // max_score snapshot instead, so a student doesn't lose their own
  // history just because the teacher deleted the quiz.
  const { data: orphanedAttempts } = await supabase
    .from("quiz_attempts")
    .select("id, quiz_title, max_score, score, submitted_at")
    .eq("student_id", student.id)
    .is("quiz_id", null);

  for (const attempt of orphanedAttempts ?? []) {
    quizzes.push({
      id: attempt.id,
      title: attempt.quiz_title,
      className: "",
      completed: true,
      score: attempt.score,
      maxScore: attempt.max_score,
      submittedAt: attempt.submitted_at,
      quizDeleted: true,
      // The quiz (and its assignment/retry setting) is gone - nothing left
      // to retake.
      bestScore: attempt.score,
      attemptsUsed: 1,
      maxAttempts: null,
      canRetake: false,
    });
  }

  // RLS (is_student_of_class / the student's own ad_hoc_lesson) already
  // scopes this to their own classes and record - the event_type/student_id
  // filter here is belt-and-braces, not the security boundary.
  const todayIso = athensToday();
  const { data: calendarEventRows } = await supabase
    .from("calendar_events")
    .select(
      "id, event_type, event_date, start_time, end_time, class_id, class_name, student_id, notes, cancellation_reason, closure_id, closure_from, closure_to",
    )
    .gte("event_date", todayIso)
    .order("event_date", { ascending: true })
    .limit(100);
  const calendarEvents: PortalCalendarEvent[] = (
    (calendarEventRows ?? []) as unknown as Array<
      PortalCalendarEvent & { student_id: string | null }
    >
  )
    .filter(
      (event) =>
        (event.class_id && classIds.includes(event.class_id)) ||
        event.student_id === student.id,
    )
    .map((event) => ({
      id: event.id,
      event_type: event.event_type,
      event_date: event.event_date,
      start_time: event.start_time,
      end_time: event.end_time,
      class_id: event.class_id,
      class_name: event.class_name,
      notes: event.notes,
      cancellation_reason: event.cancellation_reason ?? null,
      closure_id: event.closure_id ?? null,
      closure_from: event.closure_from ?? null,
      closure_to: event.closure_to ?? null,
    }));

  // Assessments: student_id is a direct column on assessment_assignments,
  // so this needs no classIds indirection the way the quizzes block above
  // does.
  const { data: assessmentAssignmentRows } = await supabase
    .from("assessment_assignments")
    .select(
      "id, assessment_id, kind, effective_scheduled_date, effective_scheduled_time, effective_deadline_at, taken_at, status, score, teacher_comment, graded_paper_url, assessments(title, max_score, class_id, class_name, description, syllabus)",
    )
    .eq("student_id", student.id)
    .order("created_at", { ascending: false });

  const assessmentRows =
    (assessmentAssignmentRows as unknown as AssessmentAssignmentWithAssessment[] | null) ?? [];
  const syllabusLinks = await assessmentSyllabusLinks(
    supabase,
    assessmentRows.map((row) => ({ id: row.assessment_id, syllabus: row.assessments.syllabus })),
  );
  const assessments: AssessmentSummary[] = assessmentRows.map((row) => ({
    id: row.id,
    assessmentId: row.assessment_id,
    kind: row.kind,
    title: row.assessments.title,
    description: row.assessments.description,
    syllabus: syllabusLinks.get(row.assessment_id),
    className: row.assessments.class_name,
    maxScore: row.assessments.max_score,
    effectiveScheduledDate: row.effective_scheduled_date,
    effectiveScheduledTime: row.effective_scheduled_time,
    effectiveDeadlineAt: row.effective_deadline_at,
    status: row.status,
    score: row.score,
    teacherComment: row.teacher_comment,
    gradedPaperUrl: row.graded_paper_url,
    isLate: isAssessmentAssignmentLate({
      kind: row.kind,
      effectiveScheduledDate: row.effective_scheduled_date,
      effectiveScheduledTime: row.effective_scheduled_time,
      effectiveDeadlineAt: row.effective_deadline_at,
      takenAt: row.taken_at,
    }),
  }));

  // Practice: the student's own progress (their row), and whether there's
  // anything to play (the bank isn't readable by students - service role).
  const [{ data: practiceRow }, { count: practiceCount }] = await Promise.all([
    supabase.from("practice_progress").select("data").eq("student_id", student.id).maybeSingle(),
    createServiceRoleClient()
      .from("practice_questions")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true),
  ]);
  const practice = practiceSummary(
    practiceRow ? sanitizeProgress((practiceRow as { data: unknown }).data) : null,
    athensToday(),
    (practiceCount ?? 0) > 0,
  );

  return {
    student: {
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
      gradeLevel: student.grade_level,
      email: student.email,
      tuitionAmount: student.tuition_amount,
    },
    parents: parents || [],
    classes:
      (classAssignments as StudentClassAssignmentWithClass[] | null)?.map(
        (a) => ({
          id: a.classes.id,
          name: a.classes.name,
          hoursPerWeek: a.classes.hours_per_week,
          archivedAt: a.classes.archived_at,
          startDate: a.classes.start_date ?? null,
          finishDate: a.classes.finish_date ?? null,
        }),
      ) || [],
    schedules,
    attendance: (attendance as AttendanceRecord[] | null) || [],
    quizzes,
    calendarEvents,
    assessments,
    homework,
    files,
    practice,
  };
}

function ownHours(
  rows: unknown[] | null,
  studentId: string,
): ClassScheduleSlot[] {
  return ((rows ?? []) as (ClassScheduleSlot & { student_ids?: string[] | null })[])
    .filter((row) => hourIncludes(row.student_ids, studentId))
    .map(({ student_ids: _omit, ...slot }) => {
      void _omit;
      return slot;
    });
}
