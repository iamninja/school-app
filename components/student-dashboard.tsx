"use client";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { el } from "date-fns/locale";
import {
  BookOpenIcon,
  CalendarDays,
  ChevronDownIcon,
  ClipboardCheck,
  ClipboardListIcon,
  ClockIcon,
  ExternalLinkIcon,
  LibraryBigIcon,
  UserRound,
} from "lucide-react";

import {
  AttendanceChip,
  PortalShell,
  SectionLabel,
  StatTile,
} from "@/components/portal-shell";
import { InstallAppCard } from "@/components/install-app-card";
import { NotificationsCard } from "@/components/notifications-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StudentQuizPanel } from "@/components/student-quiz-panel";
import {
  PortalClassFilesCard,
  PortalHomeworkExercises,
  PortalHomeworkFiles,
} from "@/components/portal-class-files";
import { PortalPracticeCard } from "@/components/practice/portal-practice-card";
import type { PracticeSummary } from "@/lib/practice-progress";
import { PortalHistoryDialog } from "@/components/portal-history-dialog";
import { PortalUpcomingCard } from "@/components/portal-upcoming-card";
import type {
  PortalCalendarEvent,
  QuizAttemptReview,
  QuizSummary,
  AssessmentSummary,
  ClassFileSummary,
  HomeworkSummary,
} from "@/lib/types/database";
import {
  ATTENDANCE_STATUS_LABELS_EL,
  DAY_LABELS_EL,
  formatClassDateRangeEl,
  ASSESSMENT_KIND_LABELS_EL,
  ASSESSMENT_OVERDUE_LABEL_EL,
  ASSESSMENT_STATUS_LABELS_EL,
  ASSESSMENT_TAKEN_LATE_LABEL_EL,
} from "@/lib/greek-labels";
import { fromIsoDate } from "@/lib/calendar-projection";
import { lessonTimeLabel, slotWindow } from "@/lib/schedule-grid";

type StudentDashboardProps = {
  student: {
    id: string;
    firstName: string;
    lastName: string;
    gradeLevel: string | null;
    email: string | null;
    tuitionAmount: number | null;
  };
  parents: Array<{
    name: string | null;
    email: string | null;
    phone: string | null;
    is_primary: boolean;
  }>;
  classes: Array<{
    id: string;
    name: string;
    hoursPerWeek: number;
    archivedAt: string | null;
    startDate?: string | null;
    finishDate?: string | null;
  }>;
  schedules: Array<{
    class_id: string;
    day: string;
    time: string;
    is_two_hour?: boolean;
    end_time?: string | null;
  }>;
  attendance: Array<{
    class_id: string | null;
    class_name: string;
    attendance_date: string;
    status: string;
  }>;
  quizzes: QuizSummary[];
  calendarEvents: PortalCalendarEvent[];
  assessments: AssessmentSummary[];
  homework: HomeworkSummary[];
  files?: ClassFileSummary[];
  practice?: PracticeSummary;
  demoMode?: boolean;
  demoReviews?: Record<string, QuizAttemptReview>;
};

const DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RECENT_PREVIEW_COUNT = 5;

// Not shared with parent-dashboard.tsx's AssessmentRow - the two portal
// files don't share row-rendering components anywhere else (QuizRow/
// AttendanceRow are each duplicated too), so this follows that existing
// convention.
// A short_assessment's date is a deadline ("come take it any time before
// this"), not a fixed appointment like a mock_exam's - prefixed with
// "μέχρι" and the weekday so it reads as a due date at a glance, not an
// exam day. className (when class-wide) is shown alongside the date, not
// instead of it - the date is what actually matters for "am I late".
function formatAssessmentWhenLabel(assessment: AssessmentSummary): string {
  const dateLabel =
    assessment.kind === "mock_exam"
      ? assessment.effectiveScheduledDate
        ? format(fromIsoDate(assessment.effectiveScheduledDate), "d MMMM yyyy", {
            locale: el,
          })
        : ""
      : assessment.effectiveDeadlineAt
        ? `μέχρι ${format(new Date(assessment.effectiveDeadlineAt), "EEEE d MMMM yyyy", { locale: el })}`
        : "";
  return [assessment.className, dateLabel].filter(Boolean).join(" · ");
}

function AssessmentRow({ assessment }: { assessment: AssessmentSummary }) {
  const [expanded, setExpanded] = useState(false);
  const whenLabel = formatAssessmentWhenLabel(assessment);
  const hasDetails = Boolean(
    assessment.description ||
      (assessment.status === "marked" &&
        (assessment.teacherComment || assessment.gradedPaperUrl)),
  );

  const summary = (
    <>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{assessment.title}</p>
        <p className="text-xs text-muted-foreground">
          {ASSESSMENT_KIND_LABELS_EL[assessment.kind]}
          {whenLabel ? ` · ${whenLabel}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2 whitespace-nowrap">
        {assessment.status === "marked" ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge variant="outline">
              Βαθμός: {assessment.score} / {assessment.maxScore}
            </Badge>
            {assessment.isLate ? (
              <Badge variant="destructive">
                {ASSESSMENT_TAKEN_LATE_LABEL_EL}
              </Badge>
            ) : null}
          </div>
        ) : assessment.status === "taken" ? (
          <Badge variant="outline">{ASSESSMENT_STATUS_LABELS_EL.taken}</Badge>
        ) : assessment.isLate ? (
          <Badge variant="destructive">{ASSESSMENT_OVERDUE_LABEL_EL}</Badge>
        ) : (
          <Badge variant="outline">
            {ASSESSMENT_STATUS_LABELS_EL.registered}
          </Badge>
        )}
        {hasDetails ? (
          <ChevronDownIcon
            className={`size-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        ) : null}
      </div>
    </>
  );

  if (!hasDetails) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/60 px-3 py-2">
        {summary}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border/70 bg-background/60">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
        aria-expanded={expanded}
      >
        {summary}
      </button>
      {expanded ? (
        <div className="space-y-1 border-t border-border/70 px-3 py-2 text-xs text-muted-foreground">
          {assessment.description ? (
            <p>
              <span className="font-medium text-foreground/80">Ύλη: </span>
              {assessment.description}
            </p>
          ) : null}
          {assessment.status === "marked" && assessment.teacherComment ? (
            <p>
              <span className="font-medium text-foreground/80">Σχόλιο: </span>
              {assessment.teacherComment}
            </p>
          ) : null}
          {assessment.status === "marked" && assessment.gradedPaperUrl ? (
            <Button variant="outline" size="sm" className="h-7" asChild>
              <a
                href={assessment.gradedPaperUrl}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLinkIcon className="mr-1 size-3.5" aria-hidden="true" />
                Δείτε το διορθωμένο γραπτό
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function HomeworkRow({ item }: { item: HomeworkSummary }) {
  const whenLabel = item.dueDate
    ? `μέχρι ${format(fromIsoDate(item.dueDate), "EEEE d MMMM yyyy", { locale: el })}`
    : "χωρίς προθεσμία";
  return (
    <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
      <p className="text-sm font-medium">{item.note}</p>
      <p className="text-xs text-muted-foreground">
        {item.className} · {whenLabel}
      </p>
      <PortalHomeworkExercises exercises={item.exercises} />
      <PortalHomeworkFiles files={item.files} />
    </div>
  );
}

function AttendanceRow({
  record,
  classes,
}: {
  record: {
    class_id: string | null;
    class_name: string;
    attendance_date: string;
    status: string;
  };
  classes: Array<{ id: string; name: string }>;
}) {
  const classInfo = classes.find((c) => c.id === record.class_id);
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/60 px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {classInfo?.name || record.class_name}
        </p>
        <p className="text-xs text-muted-foreground">
          {format(new Date(record.attendance_date), "d MMMM yyyy", {
            locale: el,
          })}
        </p>
      </div>
      <AttendanceChip
        status={record.status}
        label={ATTENDANCE_STATUS_LABELS_EL[record.status] ?? record.status}
      />
    </div>
  );
}

export function StudentDashboard(props: StudentDashboardProps) {
  // Group schedules by class
  const schedulesByClass = props.schedules.reduce(
    (acc, schedule) => {
      if (!acc[schedule.class_id]) {
        acc[schedule.class_id] = [];
      }
      acc[schedule.class_id].push(schedule);
      return acc;
    },
    {} as Record<string, typeof props.schedules>,
  );

  // Sort schedules by day and time
  Object.keys(schedulesByClass).forEach((classId) => {
    schedulesByClass[classId].sort((a, b) => {
      const dayDiff = DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day);
      if (dayDiff !== 0) return dayDiff;
      return a.time.localeCompare(b.time);
    });
  });

  // Calculate attendance statistics
  const attendanceStats = {
    present: props.attendance.filter((a) => a.status === "present").length,
    late: props.attendance.filter((a) => a.status === "late").length,
    absent: props.attendance.filter((a) => a.status === "absent").length,
    split: props.attendance.filter((a) => a.status === "split").length,
  };
  const totalRecords =
    attendanceStats.present +
    attendanceStats.late +
    attendanceStats.absent +
    attendanceStats.split;
  // "split" (1+1) counts as half a present toward the rate.
  const attendanceRate =
    totalRecords > 0
      ? Math.round(
          ((attendanceStats.present +
            attendanceStats.late +
            attendanceStats.split * 0.5) /
            totalRecords) *
            100,
        )
      : 0;

  return (
    <PortalShell roleLabel="Πύλη μαθητή" demoMode={props.demoMode}>
      <div className="flex w-full flex-col gap-8">
        <InstallAppCard demoMode={props.demoMode} />
        <NotificationsCard demoMode={props.demoMode} />

        {/* Greeting */}
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {format(new Date(), "EEEE d MMMM yyyy", { locale: el })}
          </p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Καλωσήρθες, {props.student.firstName}
            <span className="text-brand">.</span>
          </h1>
          <p className="text-muted-foreground">
            Το πρόγραμμά σου, οι παρουσίες σου και τα διαγωνίσματά σου, με μια
            ματιά.
          </p>
        </div>

        {/* Attendance stats */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <StatTile
            label="Ποσοστό παρουσιών"
            value={totalRecords > 0 ? `${attendanceRate}%` : "—"}
            tone="brand"
          />
          <StatTile
            label={ATTENDANCE_STATUS_LABELS_EL.present}
            value={attendanceStats.present}
            tone="positive"
          />
          <StatTile
            label={ATTENDANCE_STATUS_LABELS_EL.late}
            value={attendanceStats.late}
            tone="warning"
          />
          <StatTile
            label={ATTENDANCE_STATUS_LABELS_EL.absent}
            value={attendanceStats.absent}
            tone="negative"
          />
          <StatTile
            label={ATTENDANCE_STATUS_LABELS_EL.split}
            value={attendanceStats.split}
            tone="brand"
          />
        </div>

        {props.practice ? <PortalPracticeCard summary={props.practice} /> : null}

        <div className="grid items-start gap-6 xl:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
          {/* Left column */}
          <div className="flex flex-col gap-6">
            <div className="space-y-3">
              <SectionLabel>Τα μαθήματά μου</SectionLabel>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CalendarDays
                      className="size-4 text-brand"
                      aria-hidden="true"
                    />
                    Τμήματα & Πρόγραμμα
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {props.classes.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Δεν έχεις εγγραφεί σε κανένα τμήμα ακόμα.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {props.classes.map((classItem) => (
                        <div
                          key={classItem.id}
                          className="space-y-3 rounded-xl border border-border/80 bg-background/60 p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="flex items-center gap-2 font-semibold">
                                {classItem.name}
                                {classItem.archivedAt ? (
                                  <Badge variant="secondary">
                                    Αρχειοθετημένο
                                  </Badge>
                                ) : null}
                              </h3>
                              <p className="text-sm text-muted-foreground">
                                {classItem.hoursPerWeek} ώρες/εβδομάδα
                                {(() => {
                                  const range = formatClassDateRangeEl(
                                    classItem.startDate,
                                    classItem.finishDate,
                                  );
                                  return range ? ` · ${range}` : "";
                                })()}
                              </p>
                            </div>
                          </div>

                          {schedulesByClass[classItem.id]?.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {schedulesByClass[classItem.id].map(
                                (schedule, idx) => (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium"
                                  >
                                    <ClockIcon
                                      className="size-3 text-brand"
                                      aria-hidden="true"
                                    />
                                    {DAY_LABELS_EL[schedule.day] ??
                                      schedule.day}{" "}
                                    στις{" "}
                                    {(() => {
                                      const window = schedule.end_time
                                        ? slotWindow(schedule.day, schedule.time, {
                                            endTime: schedule.end_time,
                                          })
                                        : null;
                                      return lessonTimeLabel(
                                        window ? window.start : schedule.time,
                                        schedule.is_two_hour ?? false,
                                        schedule.end_time,
                                      );
                                    })()}
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-3">
              <SectionLabel>Online Τεστ</SectionLabel>
              <StudentQuizPanel
                quizzes={props.quizzes}
                demoReviews={props.demoReviews}
              />
            </div>

            <div className="space-y-3">
              <SectionLabel>Τεστ &amp; Διαγωνίσματα</SectionLabel>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ClipboardListIcon
                      className="size-4 text-brand"
                      aria-hidden="true"
                    />
                    Τεστ &amp; Διαγωνίσματα
                  </CardTitle>
                  {props.assessments.length > RECENT_PREVIEW_COUNT ? (
                    <PortalHistoryDialog
                      triggerLabel="Ιστορικό"
                      title="Τεστ & Διαγωνίσματα"
                    >
                      {props.assessments.map((assessment) => (
                        <AssessmentRow key={assessment.id} assessment={assessment} />
                      ))}
                    </PortalHistoryDialog>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {props.assessments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Δεν έχουν προγραμματιστεί τεστ ακόμα.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {props.assessments
                        .slice(0, RECENT_PREVIEW_COUNT)
                        .map((assessment) => (
                          <AssessmentRow key={assessment.id} assessment={assessment} />
                        ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-3">
              <SectionLabel>Εργασίες για το σπίτι</SectionLabel>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <BookOpenIcon className="size-4 text-brand" aria-hidden="true" />
                    Εργασίες για το σπίτι
                  </CardTitle>
                  {props.homework.length > RECENT_PREVIEW_COUNT ? (
                    <PortalHistoryDialog
                      triggerLabel="Ιστορικό"
                      title="Εργασίες για το σπίτι"
                    >
                      {props.homework.map((item) => (
                        <HomeworkRow key={item.id} item={item} />
                      ))}
                    </PortalHistoryDialog>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {props.homework.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Δεν υπάρχουν εργασίες ακόμα.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {props.homework
                        .slice(0, RECENT_PREVIEW_COUNT)
                        .map((item) => (
                          <HomeworkRow key={item.id} item={item} />
                        ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-3">
              <SectionLabel>Αρχεία</SectionLabel>
              <PortalClassFilesCard files={props.files} />
              {props.demoMode ? null : (
                <Link
                  href="/student-dashboard/library"
                  className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-brand/60"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
                    <LibraryBigIcon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold">Βιβλιοθήκη</span>
                    <span className="block text-sm text-muted-foreground">
                      Φυλλάδια, τεστ και βιβλία για την τάξη σου
                    </span>
                  </span>
                </Link>
              )}
            </div>
          </div>

          {/* Right column */}
          <div className="flex flex-col gap-6">
            <div className="space-y-3">
              <SectionLabel>Επόμενα</SectionLabel>
              <PortalUpcomingCard
                classes={props.classes}
                schedules={props.schedules}
                calendarEvents={props.calendarEvents}
              />
            </div>

            <div className="space-y-3">
              <SectionLabel>Παρουσίες</SectionLabel>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ClipboardCheck
                      className="size-4 text-brand"
                      aria-hidden="true"
                    />
                    Πρόσφατες καταγραφές
                  </CardTitle>
                  {props.attendance.length > RECENT_PREVIEW_COUNT ? (
                    <PortalHistoryDialog
                      triggerLabel="Ιστορικό"
                      title="Παρουσίες"
                    >
                      {props.attendance.map((record, idx) => (
                        <AttendanceRow
                          key={idx}
                          record={record}
                          classes={props.classes}
                        />
                      ))}
                    </PortalHistoryDialog>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {props.attendance.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Δεν υπάρχουν καταγραφές παρουσίας ακόμα.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {props.attendance
                        .slice(0, RECENT_PREVIEW_COUNT)
                        .map((record, idx) => (
                          <AttendanceRow
                            key={idx}
                            record={record}
                            classes={props.classes}
                          />
                        ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-3">
              <SectionLabel>Στοιχεία</SectionLabel>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <UserRound className="size-4 text-brand" aria-hidden="true" />
                    Προσωπικά στοιχεία
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="grid gap-3 text-sm [&>*]:min-w-0">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted-foreground">Ονοματεπώνυμο</dt>
                      <dd className="font-medium">
                        {props.student.firstName} {props.student.lastName}
                      </dd>
                    </div>
                    {props.student.gradeLevel && (
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted-foreground">Τάξη</dt>
                        <dd className="font-medium">
                          {props.student.gradeLevel}
                        </dd>
                      </div>
                    )}
                    {props.student.email && (
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted-foreground">Email</dt>
                        <dd className="truncate font-medium">
                          {props.student.email}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {props.parents.length > 0 && (
                    <div className="border-t border-border/70 pt-4">
                      <p className="mb-2 text-sm font-medium">
                        Στοιχεία γονέα/κηδεμόνα
                      </p>
                      <div className="grid gap-2 [&>*]:min-w-0">
                        {props.parents.map((parent, idx) => (
                          <div
                            key={idx}
                            className="space-y-0.5 rounded-lg border border-border/70 bg-background/60 p-3"
                          >
                            {parent.name && (
                              <p className="text-sm font-medium">
                                {parent.name}
                              </p>
                            )}
                            {parent.email && (
                              <p className="text-xs text-muted-foreground">
                                {parent.email}
                              </p>
                            )}
                            {parent.phone && (
                              <p className="text-xs text-muted-foreground">
                                {parent.phone}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </div>
    </PortalShell>
  );
}
