"use client";

import { getErrorMessage } from "@/lib/expected-error";
import * as React from "react";
import { TeacherAppSettings } from "@/components/teacher-app-settings";
import type { AppSettingsData } from "@/app/protected/teacher/app-settings-actions";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { format } from "date-fns";
import {
  ArchiveIcon,
  Gamepad2Icon,
  LibraryBigIcon,
  Building2Icon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  EuroIcon,
  FileTextIcon,
  InfoIcon,
  LayersIcon,
  PencilIcon,
  PlusIcon,
  ReceiptTextIcon,
  RotateCcwIcon,
  SearchIcon,
  SmartphoneIcon,
  Trash2Icon,
  UsersIcon,
  WalletIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  archiveClassAction,
  createClassAction,
  createStudentAction,
  deleteClassAction,
  enrollStudentInClassAction,
  getAttendanceAction,
  resetParentAccountAction,
  resetStudentAccountAction,
  restoreClassAction,
  restoreStudentAction,
  setScheduleSlotAction,
  setScheduleSlotStudentsAction,
  setScheduleSlotTimesAction,
  unenrollStudentFromClassAction,
  updateClassAction,
  updateStudentAction,
  withdrawStudentAction,
} from "@/app/protected/teacher/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AddressFields } from "@/components/address-fields";
import {
  EMPTY_ADDRESS_FORM,
  addressFormFrom,
  formatAddress,
  type AddressFormValue,
  type StructuredAddress,
} from "@/lib/address";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LogoutButton } from "@/components/logout-button";
import type { TeacherSectionId } from "@/lib/teacher-sections";
import { TeacherClassDetail } from "@/components/teacher-class-detail";
import { TeacherQuizBuilder } from "@/components/teacher-quiz-builder";
import { TeacherContacts } from "@/components/teacher-contacts";
import { examSittings } from "@/lib/calendar-exams";
import { dayRoster, dragSource, hoursToPlace, type HoursToPlace } from "@/lib/class-hours";
import { TeacherSiteSettings } from "@/components/teacher-site-settings";
import { TagOpenerProvider, type TagOpener } from "@/components/task-tags-ui";
import { TeacherPractice } from "@/components/teacher-practice";
import { TeacherLibrary } from "@/components/teacher-library";
import { TeacherAssessments } from "@/components/teacher-assessments";
import { AssessmentStatusBadge } from "@/components/assessment-status-badge";
import {
  TeacherBusinessSettings,
  type CredentialStatusView,
} from "@/components/teacher-business-settings";
import { TeacherReceipts } from "@/components/teacher-receipts";
import { TeacherExpenses } from "@/components/teacher-expenses";
import { MyDataRecurringExpenses } from "@/components/mydata-recurring-expenses";
import type { ExpenseMonthsData } from "@/app/protected/teacher/expense-mydata-actions";
import { TeacherBilling } from "@/components/teacher-billing";
import { TeacherCalendar } from "@/components/teacher-calendar";
import { AttendanceRosterTable } from "@/components/attendance-roster-table";
import { ThemeSwitcher } from "@/components/theme-switcher";
import {
  buildAttendanceDateSets,
  findNextEnabledDate,
  isDateEnabledForAttendance,
} from "@/lib/attendance-dates";
import {
  upsertAttendanceRecord,
  type AttendanceRecord,
} from "@/lib/attendance-records";
import { weekdayLabelFromDate } from "@/lib/calendar-projection";
import { lessonTimeLabel, slotWindow, SCHEDULE_ROWS } from "@/lib/schedule-grid";
import { CLASS_GRADES, CLASS_GRADE_LABELS } from "@/lib/class-grades";
import { formatEuro } from "@/lib/format-currency";
import { missingNamePart } from "@/lib/person-name";
import {
  deriveTuitionStatus,
  TUITION_STATUS_LABELS_EN,
} from "@/lib/billing/tuition-status";
import type {
  BusinessProfile,
  CalendarEvent,
  ChargeRun,
  Expense,
  FamilyBalanceSummary,
  IntegrationSettings,
  Receipt,
  ReceiptPrefill,
  TeacherQuizListItem,
  TeacherAssessmentAssignmentRow,
  TeacherAssessmentListItem,
  TeacherHomeworkListItem,
} from "@/lib/types/database";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
// Values must match lib/teacher-sections.ts (the console's ?section= links).
type Section = {
  value: TeacherSectionId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
};
const SECTIONS: readonly Section[] = [
  {
    value: "schedule",
    label: "Schedule",
    description: "Drag classes onto the weekly grid",
    icon: CalendarDaysIcon,
  },
  {
    value: "calendar",
    label: "Calendar",
    description: "Cancellations, extra sessions, and one-off lessons",
    icon: CalendarRangeIcon,
  },
  {
    value: "classes",
    label: "Classes",
    description: "Create, edit, and archive classes",
    icon: LayersIcon,
  },
  {
    value: "students",
    label: "Students",
    description: "Roster, families, and tuition",
    icon: UsersIcon,
  },
  {
    value: "attendance",
    label: "Attendance",
    description: "Mark presence per class and date",
    icon: ClipboardCheckIcon,
  },
  {
    value: "quizzes",
    label: "Quizzes",
    description: "Build and assign quizzes",
    icon: FileTextIcon,
  },
  {
    value: "practice",
    label: "Practice",
    description: "Question bank for practice rounds",
    icon: Gamepad2Icon,
  },
  {
    value: "library",
    label: "Library",
    description: "Worksheets, tests and books; release them to students",
    icon: LibraryBigIcon,
  },
  {
    value: "assessments",
    label: "Assessments",
    description: "Register, schedule, and mark in-person assessments",
    icon: ClipboardListIcon,
  },
  {
    value: "billing",
    label: "Billing",
    description: "Family balances, payments, and monthly charges",
    icon: EuroIcon,
  },
  {
    value: "receipts",
    label: "Receipts",
    description: "Issue and print receipts",
    icon: ReceiptTextIcon,
  },
  {
    value: "expenses",
    label: "Expenses",
    description: "Log business expenses",
    icon: WalletIcon,
  },
  {
    value: "business",
    label: "Business",
    description: "Tax details and integrations",
    icon: Building2Icon,
  },
  {
    value: "app",
    label: "App",
    description: "Notifications for families and you",
    icon: SmartphoneIcon,
  },
] as const;

const COLOR_CLASSES = [
  "border-amber-500/30 bg-amber-400/15 text-amber-800 dark:text-amber-300",
  "border-teal-500/30 bg-teal-500/10 text-teal-800 dark:text-teal-300",
  "border-violet-500/30 bg-violet-500/10 text-violet-800 dark:text-violet-300",
  "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300",
  "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300",
];

type ClassItem = {
  id: string;
  name: string;
  hoursPerWeek: number;
  grade: string | null;
  color: string;
  archivedAt: string | null;
  startDate: string | null;
  finishDate: string | null;
  billingType: "monthly" | "per_lesson";
  lessonRate: number | null;
};

type ScheduleSlotValue = {
  classId: string;
  isTwoHour: boolean;
  endTime: string | null;
  /** Who this hour is for, when not the whole class (lib/class-hours.ts). */
  studentIds: string[] | null;
};
type ScheduleState = Record<string, ScheduleSlotValue | null>;

type StudentItem = {
  id: string;
  firstName: string;
  lastName: string;
  gradeLevel: string;
  email: string;
  phone?: string;
  hasAccount?: boolean;
  familyId?: string;
  withdrawnAt?: string | null;
  /** Display name, "first last" (family_parents.name). */
  parentName: string;
  parentFirstName?: string;
  parentLastName?: string;
  parentEmail: string;
  parentPhone: string;
  parentHasAccount?: boolean;
  parentTwoName?: string;
  parentTwoFirstName?: string;
  parentTwoLastName?: string;
  parentTwoEmail?: string;
  parentTwoPhone?: string;
  parentTwoHasAccount?: boolean;
  familyAddress?: string;
  familyStructuredAddress?: StructuredAddress | null;
  tuitionAmount: string;
  assignedClassIds: string[];
};

type FamilyItem = {
  id: string;
  parentNames: string[];
  parentEmails: string[];
  studentNames: string[];
  address?: string | null;
  structuredAddress?: StructuredAddress | null;
  addressLegacy?: string | null;
};


/**
 * Flags a parent whose first or last name is missing (some were saved as one
 * word before names were split): receipts need the full name.
 */
function ParentNameGap({ first, last }: { first?: string; last?: string }) {
  const missing = missingNamePart(first, last);
  if (!missing) return null;
  return (
    <span className="ml-1 text-xs font-normal text-amber-600 dark:text-amber-400">
      ({missing === "last" ? "surname missing" : "first name missing"})
    </span>
  );
}

type TeacherDashboardProps = {
  initialClasses: Array<{
    id: string;
    name: string;
    hoursPerWeek: number;
    grade?: string | null;
    archivedAt: string | null;
    startDate?: string | null;
    finishDate?: string | null;
    billingType?: "monthly" | "per_lesson";
    lessonRate?: number | null;
  }>;
  initialSlots: Array<{
    day: string;
    time: string;
    classId: string;
    isTwoHour?: boolean;
    endTime?: string | null;
    studentIds?: string[] | null;
  }>;
  initialStudents: StudentItem[];
  initialFamilies?: FamilyItem[];
  initialAttendance: AttendanceRecord[];
  initialQuizzes?: TeacherQuizListItem[];
  initialAssessments?: TeacherAssessmentListItem[];
  initialAssessmentAssignments?: TeacherAssessmentAssignmentRow[];
  initialHomework?: TeacherHomeworkListItem[];
  businessProfile?: BusinessProfile | null;
  integrationSettings?: IntegrationSettings[];
  credentialStatuses?: Record<string, CredentialStatusView>;
  initialReceipts?: Receipt[];
  initialExpenses?: Expense[];
  initialExpenseMonths?: ExpenseMonthsData | null;
  initialFamilyBalances?: FamilyBalanceSummary[];
  initialChargeRuns?: ChargeRun[];
  initialCalendarEvents?: CalendarEvent[];
  appSettings?: AppSettingsData | null;
  loadErrors?: string[];
  /** The tab to open first (a `?section=` deep link, e.g. from a teacher alert). */
  initialSection?: TeacherSectionId | null;
};

function createSlotId(day: string, time: string) {
  return `${day}-${time}`;
}

function parseSlotId(slotId: string) {
  const [day, time] = slotId.split("-");
  return { day, time };
}

// The slotId one grid row below (day, time) - null when time is the day's
// last SCHEDULE_ROWS entry, since a 2-hour lesson can't extend past it.
function nextSlotId(day: string, time: string): string | null {
  const column: "time" | "satTime" = day === "Sat" ? "satTime" : "time";
  const index = SCHEDULE_ROWS.findIndex((row) => row[column] === time);
  const next = index === -1 ? undefined : SCHEDULE_ROWS[index + 1];
  return next ? createSlotId(day, next[column]) : null;
}

// True only for a (day, time) that actually corresponds to a rendered grid
// cell. A stray DB row with a malformed day ("Monday" instead of "Mon") or a
// time that isn't one of SCHEDULE_ROWS's slots renders nowhere in the grid -
// it must be excluded from `schedule` state entirely, or it would silently
// eat into that class's remaining-hours count (Class dock) without ever
// being visible anywhere to explain why.
function isRenderedGridSlot(day: string, time: string): boolean {
  if (!(DAYS as readonly string[]).includes(day)) return false;
  const column: "time" | "satTime" = day === "Sat" ? "satTime" : "time";
  return SCHEDULE_ROWS.some((row) => row[column] === time);
}

function DraggableClassChip({
  classItem,
  isCompact = false,
  remaining,
}: {
  classItem: ClassItem;
  isCompact?: boolean;
  remaining?: number;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: `class:${classItem.id}`,
      disabled: typeof remaining === "number" && remaining <= 0,
    });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform) }}
      className={
        "inline-flex items-center gap-2 rounded-md border px-3 py-1 text-xs font-semibold shadow-xs transition " +
        classItem.color +
        (isCompact ? " text-[11px]" : "") +
        (isDragging ? " opacity-60" : "") +
        (typeof remaining === "number" && remaining <= 0
          ? " cursor-not-allowed opacity-50"
          : "")
      }
    >
      <span className="truncate">{classItem.name}</span>
      {typeof remaining === "number" ? (
        <span className="text-[10px] uppercase tracking-wide opacity-70">
          {remaining} left
        </span>
      ) : null}
      <span className="text-[10px] uppercase tracking-wide opacity-70">
        Drag
      </span>
    </div>
  );
}

/**
 * "Who comes to this hour": tick the students of one of a class's hours.
 * Some of them splits the hour; all of them joins it back for everyone.
 * A two-hour lesson asks which of its hours. Joining back offers to
 * remove the students' own hours that would then be one too many.
 */
function HourStudentsDialog({
  slotId,
  value,
  classItem,
  enrolled,
  schedule,
  onClose,
  onSaved,
}: {
  slotId: string;
  value: ScheduleSlotValue;
  classItem: ClassItem | undefined;
  enrolled: StudentItem[];
  schedule: ScheduleState;
  onClose: () => void;
  onSaved: (changes: ScheduleState) => void;
}) {
  const { day, time } = parseSlotId(slotId);
  const nextId = nextSlotId(day, time);
  const [hour, setHour] = React.useState<"first" | "second">("second");
  const [picked, setPicked] = React.useState<string[]>(
    value.studentIds ?? enrolled.map((student) => student.id),
  );
  const [saving, setSaving] = React.useState(false);
  const everyone = enrolled.length > 0 && enrolled.every((student) => picked.includes(student.id));

  // The class's other hours that only some students have: once this hour
  // includes them again, those may be one hour too many.
  const hoursPerWeek = classItem?.hoursPerWeek ?? 0;
  const ownHours = Object.entries(schedule).filter(
    (entry): entry is [string, ScheduleSlotValue] =>
      entry[0] !== slotId && entry[1]?.classId === value.classId && !!entry[1]?.studentIds,
  );
  const afterChange = (studentId: string) => {
    const others = Object.entries(schedule).filter(
      ([id, slot]) => id !== slotId && slot?.classId === value.classId,
    );
    const otherHours = others.reduce(
      (sum, [, slot]) => sum + (slot && (!slot.studentIds || slot.studentIds.includes(studentId)) ? (slot.isTwoHour ? 2 : 1) : 0),
      0,
    );
    const thisHour = picked.includes(studentId) ? (value.isTwoHour ? 2 : 1) : 0;
    return otherHours + thisHour;
  };
  const removable = ownHours.filter(([, slot]) =>
    slot.studentIds!.every((id) => afterChange(id) > hoursPerWeek),
  );
  // Suggested for removal unless unticked.
  const [kept, setKept] = React.useState<Set<string>>(() => new Set());
  const remove = new Set(removable.map(([id]) => id).filter((id) => !kept.has(id)));

  const studentName = (id: string) => enrolled.find((student) => student.id === id)?.firstName ?? "Student";

  const save = async () => {
    if (picked.length === 0) {
      toast.error("Pick at least one student for this hour");
      return;
    }
    setSaving(true);
    try {
      const saved = await setScheduleSlotStudentsAction({
        day,
        time,
        studentIds: everyone ? null : picked,
        hour: value.isTwoHour ? hour : undefined,
      });
      const changes: ScheduleState = {};
      for (const slot of saved) {
        changes[createSlotId(slot.day, slot.time)] = {
          classId: slot.classId,
          isTwoHour: slot.isTwoHour,
          endTime: slot.endTime,
          studentIds: slot.studentIds,
        };
      }
      for (const id of remove) {
        const target = parseSlotId(id);
        await setScheduleSlotAction({ day: target.day, time: target.time, classId: null });
        changes[id] = null;
      }
      onSaved(changes);
      toast.success(everyone ? "Back to the whole class" : "Hour split");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Couldn't save who comes to this hour"));
    } finally {
      setSaving(false);
    }
  };

  const nextTime = nextId ? parseSlotId(nextId).time : null;
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Who comes to this hour</DialogTitle>
          <DialogDescription>
            {classItem?.name} · {day} {time}. Students left out get their own hour to place, in
            the class dock.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {value.isTwoHour ? (
            <div className="space-y-2">
              <Label>Which hour</Label>
              <RadioGroup
                value={hour}
                onValueChange={(next) => setHour(next as "first" | "second")}
                className="flex gap-4"
              >
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="first" /> First hour ({time})
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="second" /> Second hour{nextTime ? ` (${nextTime})` : ""}
                </label>
              </RadioGroup>
              <p className="text-xs text-muted-foreground">
                The lesson becomes two one-hour blocks; the other hour stays as it is.
              </p>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>Students</Label>
            {enrolled.length === 0 ? (
              <p className="text-sm text-muted-foreground">No students in this class yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {enrolled.map((student) => (
                  <li key={student.id}>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={picked.includes(student.id)}
                        onCheckedChange={(checked) =>
                          setPicked((prev) =>
                            checked === true
                              ? [...prev, student.id]
                              : prev.filter((id) => id !== student.id),
                          )
                        }
                      />
                      {student.firstName} {student.lastName}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {everyone ? "Everyone ticked: the hour is for the whole class." : `${picked.length} of ${enrolled.length} students.`}
            </p>
          </div>
          {removable.length > 0 ? (
            <div className="space-y-1.5 rounded-md border border-dashed p-2">
              {removable.map(([id, slot]) => {
                const where = parseSlotId(id);
                return (
                  <label key={id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={remove.has(id)}
                      onCheckedChange={(checked) =>
                        setKept((prev) => {
                          const next = new Set(prev);
                          if (checked === true) next.delete(id);
                          else next.add(id);
                          return next;
                        })
                      }
                    />
                    Also remove {slot.studentIds!.map(studentName).join(", ")}&apos;s own hour ({where.day}{" "}
                    {where.time})
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={saving || picked.length === 0}>
            {everyone ? "Join back" : "Split this hour"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A split hour's badge: "Νίκος only", "Μαρία, Γιώργος" - null for everyone. */
function hourWhoLabel(studentIds: string[] | null, enrolled: StudentItem[]): string | null {
  if (!studentIds) return null;
  const names = enrolled.filter((student) => studentIds.includes(student.id)).map((student) => student.firstName);
  if (names.length === 0) return "No one enrolled";
  if (names.length === 1) return `${names[0]} only`;
  return `${names.length} of ${enrolled.length} · ${names.join(", ")}`;
}

/** A student's own hour to place, after a split hour left them short. */
function DraggableStudentHourChip({
  classItem,
  studentId,
  studentName,
  remaining,
}: {
  classItem: ClassItem;
  studentId: string;
  studentName: string;
  remaining: number;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `student:${classItem.id}:${studentId}`,
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform) }}
      className={
        "inline-flex items-center gap-2 rounded-md border border-dashed px-3 py-1 text-xs font-semibold shadow-xs transition " +
        classItem.color +
        (isDragging ? " opacity-60" : "")
      }
      title={`${studentName}'s own hour of ${classItem.name}`}
    >
      <UsersIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {classItem.name} · {studentName}
      </span>
      <span className="text-[10px] uppercase tracking-wide opacity-70">{remaining} left</span>
    </div>
  );
}

function ScheduledClassCard({
  classItem,
  slotId,
  label,
  isTwoHour,
  canExtend,
  onClear,
  onToggleTwoHour,
  onEditTime,
  onEditStudents,
  studentIds,
  whoLabel,
}: {
  classItem: ClassItem;
  slotId: string;
  label: string;
  isTwoHour: boolean;
  canExtend: boolean;
  onClear: (slotId: string) => void;
  onToggleTwoHour: (slotId: string) => void;
  onEditTime: (slotId: string) => void;
  onEditStudents: (slotId: string) => void;
  studentIds: string[] | null;
  whoLabel: string | null;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: `scheduled:${slotId}`,
      data: {
        sourceSlotId: slotId,
        classId: classItem.id,
        isTwoHour,
        studentIds,
      },
    });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform) }}
      className={
        "group flex h-full flex-col gap-1 rounded-md border bg-linear-to-br from-background to-muted/50 p-2 text-left shadow-xs transition " +
        classItem.color +
        (isDragging ? " opacity-60" : "")
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">
          {classItem.name}
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={(event) => {
              event.stopPropagation();
              onEditTime(slotId);
            }}
            aria-label="Set a custom lesson time"
          >
            <PencilIcon className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => onClear(slotId)}
            aria-label="Clear slot"
          >
            <XIcon className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="text-[11px] leading-tight text-muted-foreground">
        <div className="truncate" title={label}>
          {label}
        </div>
        {whoLabel ? (
          <div
            className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 dark:text-violet-300"
            title={whoLabel}
          >
            <UsersIcon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{whoLabel}</span>
          </div>
        ) : (
          <div>{classItem.hoursPerWeek} hrs/week</div>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-6 gap-1 px-1.5 text-[10px]"
          onClick={(event) => {
            event.stopPropagation();
            onEditStudents(slotId);
          }}
          aria-label="Who comes to this hour"
          title="Who comes to this hour - split it for some students"
        >
          <UsersIcon className="h-3 w-3" aria-hidden="true" />
          Who
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-[10px]"
          disabled={!isTwoHour && !canExtend}
          onClick={(event) => {
            event.stopPropagation();
            onToggleTwoHour(slotId);
          }}
          title={
            isTwoHour
              ? "Collapse to a 1-hour class"
              : canExtend
                ? "Extend to a 2-hour class"
                : "Can't extend — next slot isn't free"
          }
        >
          {isTwoHour ? "Collapse to 1h" : "Extend to 2h"}
        </Button>
      </div>
    </div>
  );
}

function ScheduleCell({
  slotId,
  classItem,
  label,
  isTwoHour,
  canExtend,
  onClear,
  onToggleTwoHour,
  onEditTime,
  onEditStudents,
  studentIds,
  whoLabel,
  tinted = false,
  style,
  showBottomBorder = true,
}: {
  slotId: string;
  classItem?: ClassItem;
  label: string;
  isTwoHour: boolean;
  canExtend: boolean;
  onClear: (slotId: string) => void;
  onToggleTwoHour: (slotId: string) => void;
  onEditTime: (slotId: string) => void;
  onEditStudents: (slotId: string) => void;
  studentIds: string[] | null;
  whoLabel: string | null;
  tinted?: boolean;
  style?: React.CSSProperties;
  showBottomBorder?: boolean;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: `slot:${slotId}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={
        "min-h-[64px] border-l border-dashed border-border/70 p-2 transition " +
        (showBottomBorder ? "border-b " : "") +
        (isOver ? "bg-brand/10" : tinted ? "bg-accent/30" : "bg-card")
      }
    >
      {classItem ? (
        <ScheduledClassCard
          classItem={classItem}
          slotId={slotId}
          label={label}
          isTwoHour={isTwoHour}
          canExtend={canExtend}
          onClear={onClear}
          onToggleTwoHour={onToggleTwoHour}
          onEditTime={onEditTime}
          onEditStudents={onEditStudents}
          studentIds={studentIds}
          whoLabel={whoLabel}
        />
      ) : (
        <div className="text-[11px] text-muted-foreground/60">
          Drop class here
        </div>
      )}
    </div>
  );
}

export function TeacherDashboard({
  initialClasses,
  initialSlots,
  initialStudents,
  initialFamilies = [],
  initialAttendance,
  initialQuizzes = [],
  initialAssessments = [],
  initialAssessmentAssignments = [],
  initialHomework = [],
  businessProfile = null,
  integrationSettings = [],
  credentialStatuses = {},
  initialReceipts = [],
  initialExpenses = [],
  initialExpenseMonths = null,
  initialFamilyBalances = [],
  initialChargeRuns = [],
  initialCalendarEvents = [],
  appSettings = null,
  loadErrors = [],
  initialSection = null,
}: TeacherDashboardProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  // Replaces the old hand-maintained tuition_status: derived from the
  // real family_balance_transactions ledger (see lib/billing), keyed by
  // family so the Students tab can show it without its own balance query.
  const familyBalanceById = React.useMemo(
    () => new Map(initialFamilyBalances.map((family) => [family.id, family])),
    [initialFamilyBalances],
  );
  const studentTuitionStatus = React.useCallback(
    (student: { familyId?: string }) => {
      const family = student.familyId
        ? familyBalanceById.get(student.familyId)
        : undefined;
      if (!family) return null;
      return deriveTuitionStatus({
        balance: family.balance,
        monthlyAmount: family.monthlyAmount,
        billsPerLesson: family.billsPerLesson,
      });
    },
    [familyBalanceById],
  );
  const [section, setSection] = React.useState<string>(initialSection ?? "schedule");
  // Hand-off from Billing's "Issue a receipt for this" to the Receipts
  // tab's create-form - see TeacherReceipts' prefill prop.
  const [receiptPrefill, setReceiptPrefill] =
    React.useState<ReceiptPrefill | null>(null);
  const [isAddStudentOpen, setIsAddStudentOpen] = React.useState(false);
  const [studentQuery, setStudentQuery] = React.useState("");
  const [isCreateClassOpen, setIsCreateClassOpen] = React.useState(false);

  // Radix portals (dialogs, popovers, dropdowns) mount on <body>, outside
  // this component's subtree - tag the body so they pick up the console
  // theme tokens too.
  React.useEffect(() => {
    document.body.classList.add("theme-console");
    return () => {
      document.body.classList.remove("theme-console");
    };
  }, []);
  const [editClassId, setEditClassId] = React.useState<string | null>(null);
  const [classFormName, setClassFormName] = React.useState("");
  const [classFormHours, setClassFormHours] = React.useState("2");
  const [classFormGrade, setClassFormGrade] = React.useState("");
  const [classFormStartDate, setClassFormStartDate] = React.useState("");
  const [classFormFinishDate, setClassFormFinishDate] = React.useState("");
  const [classFormBillingType, setClassFormBillingType] = React.useState<
    "monthly" | "per_lesson"
  >("monthly");
  const [classFormLessonRate, setClassFormLessonRate] = React.useState("");
  const [isSavingClass, setIsSavingClass] = React.useState(false);
  const [isMutatingEnrollment, setIsMutatingEnrollment] = React.useState(false);
  const [showArchivedClasses, setShowArchivedClasses] = React.useState(false);
  const [selectedClassId, setSelectedClassId] = React.useState<
    string | null
  >(null);
  const [classes, setClasses] = React.useState<ClassItem[]>(() =>
    initialClasses.map((item, index) => ({
      ...item,
      grade: item.grade ?? null,
      startDate: item.startDate ?? null,
      finishDate: item.finishDate ?? null,
      billingType: item.billingType ?? "monthly",
      lessonRate: item.lessonRate ?? null,
      color: COLOR_CLASSES[index % COLOR_CLASSES.length],
    })),
  );
  const [schedule, setSchedule] = React.useState<ScheduleState>(() => {
    const initial: ScheduleState = {};
    DAYS.forEach((day) => {
      SCHEDULE_ROWS.forEach((row) => {
        const cellTime = day === "Sat" ? row.satTime : row.time;
        initial[createSlotId(day, cellTime)] = null;
      });
    });
    initialSlots.forEach((slot) => {
      if (!isRenderedGridSlot(slot.day, slot.time)) return;
      const slotId = createSlotId(slot.day, slot.time);
      initial[slotId] = {
        classId: slot.classId,
        isTwoHour: slot.isTwoHour ?? false,
        endTime: slot.endTime ?? null,
        studentIds: slot.studentIds ?? null,
      };
    });
    return initial;
  });
  const [editingTimeSlotId, setEditingTimeSlotId] = React.useState<string | null>(null);
  const [editEndTimeInput, setEditEndTimeInput] = React.useState("");
  const [isSavingEndTime, setIsSavingEndTime] = React.useState(false);
  const [studentForm, setStudentForm] = React.useState({
    firstName: "",
    lastName: "",
    gradeLevel: "",
    email: "",
    phone: "",
    familyMode: "new" as "new" | "existing",
    familyId: "",
    parentFirstName: "",
    parentLastName: "",
    parentEmail: "",
    parentPhone: "",
    parentTwoFirstName: "",
    parentTwoLastName: "",
    parentTwoEmail: "",
    parentTwoPhone: "",
    tuitionAmount: "",
    assignedClassIds: [] as string[],
  });
  const [newFamilyAddress, setNewFamilyAddress] =
    React.useState<AddressFormValue>(EMPTY_ADDRESS_FORM);
  const [students, setStudents] =
    React.useState<StudentItem[]>(initialStudents);
  const [families, setFamilies] =
    React.useState<FamilyItem[]>(initialFamilies);
  const [showWithdrawn, setShowWithdrawn] = React.useState(false);
  const [showArchivedStudentClasses, setShowArchivedStudentClasses] =
    React.useState(false);
  const [showSecondParent, setShowSecondParent] = React.useState(false);
  const [studentFormErrors, setStudentFormErrors] = React.useState<
    Record<string, boolean>
  >({});
  const [selectedStudentId, setSelectedStudentId] = React.useState<
    string | null
  >(null);
  const [editStudentId, setEditStudentId] = React.useState<string | null>(
    null,
  );
  const [editStudentForm, setEditStudentForm] = React.useState({
    firstName: "",
    lastName: "",
    gradeLevel: "",
    email: "",
    phone: "",
    parentFirstName: "",
    parentLastName: "",
    parentEmail: "",
    parentPhone: "",
    parentTwoFirstName: "",
    parentTwoLastName: "",
    parentTwoEmail: "",
    parentTwoPhone: "",
    tuitionAmount: "",
  });
  // The family's address in the edit dialog. Sent only when the teacher
  // changed it (or confirmed a split old address), so an old one-line
  // address is never half-split behind their back.
  const [editFamilyAddress, setEditFamilyAddress] = React.useState<{
    value: AddressFormValue;
    legacy: string | null;
    dirty: boolean;
  }>({ value: EMPTY_ADDRESS_FORM, legacy: null, dirty: false });
  const [showEditSecondParent, setShowEditSecondParent] =
    React.useState(false);
  const [editStudentFormErrors, setEditStudentFormErrors] = React.useState<
    Record<string, boolean>
  >({});
  const [isSavingStudent, setIsSavingStudent] = React.useState(false);
  const [manageStudentClassesId, setManageStudentClassesId] = React.useState<
    string | null
  >(null);
  const [attendanceDate, setAttendanceDate] = React.useState(() => new Date());
  const [attendanceClassId, setAttendanceClassId] = React.useState<string>("");
  const [attendanceStatusByStudent, setAttendanceStatusByStudent] =
    React.useState<Record<string, "present" | "late" | "absent" | "split" | "">>({});
  // The amount actually posted for each student's current mark - read
  // back from the server (getAttendanceAction/setAttendanceAction), never
  // computed client-side, so it can't lie after a rate change or a
  // monthly<->per-lesson mode switch. See AttendanceRosterTable.
  const [attendanceChargeByStudent, setAttendanceChargeByStudent] =
    React.useState<Record<string, number | null>>({});
  const [attendanceDateError, setAttendanceDateError] = React.useState("");
  const [attendanceRecords, setAttendanceRecords] =
    React.useState<AttendanceRecord[]>(initialAttendance);
  // Hoisted here rather than owned inside <TeacherCalendar> - adding an
  // extra session or a cancellation must unlock/lock the Attendance tab's
  // date picker immediately, not after a page reload.
  const [calendarEvents, setCalendarEvents] = React.useState<CalendarEvent[]>(
    initialCalendarEvents,
  );
  // Hoisted here (not owned inside <TeacherAssessments>) for the same
  // reason as calendarEvents above: the Calendar tab's mock-exam overlay
  // and the Classes/Students tie-in cards need to read this live, not
  // after a page reload.
  const [assessments, setAssessments] = React.useState<
    TeacherAssessmentListItem[]
  >(initialAssessments);
  const [assessmentAssignments, setAssessmentAssignments] = React.useState<
    TeacherAssessmentAssignmentRow[]
  >(initialAssessmentAssignments);
  const [selectedAssessmentId, setSelectedAssessmentId] = React.useState<
    string | null
  >(null);
  // A task's # chip (test, homework, quiz) opens it here, in place.
  const taskTagOpener = React.useMemo<TagOpener>(
    () => ({
      open: (tag, entry) => {
        if (tag.kind === "assessment") {
          setSection("assessments");
          setSelectedAssessmentId(tag.id);
        } else if (tag.kind === "homework") {
          if (entry?.classId) setSelectedClassId(entry.classId);
          setSection("classes");
        } else if (tag.kind === "quiz") {
          setSection("quizzes");
        }
      },
    }),
    [],
  );
  // Owned here rather than inside <TeacherClassDetail> since that
  // component only ever sees one class's homework at a time (already
  // filtered below) but needs to write back into the full list.
  const [homework, setHomework] = React.useState<TeacherHomeworkListItem[]>(
    initialHomework,
  );

  // Each class's enrolled students, for split hours (lib/class-hours.ts).
  const enrolledByClass = React.useMemo(() => {
    const map = new Map<string, StudentItem[]>();
    for (const student of students) {
      if (student.withdrawnAt) continue;
      for (const classId of student.assignedClassIds) {
        map.set(classId, [...(map.get(classId) ?? []), student]);
      }
    }
    return map;
  }, [students]);

  // Hours still to place: for the whole class (its dock chip), and for any
  // student a split hour left short (their own chip).
  const hoursToPlaceById = React.useMemo(() => {
    const slotsByClass = new Map<string, ScheduleSlotValue[]>();
    Object.values(schedule).forEach((value) => {
      if (!value) return;
      slotsByClass.set(value.classId, [...(slotsByClass.get(value.classId) ?? []), value]);
    });
    const result = new Map<string, HoursToPlace>();
    classes.forEach((item) => {
      result.set(
        item.id,
        hoursToPlace(
          item.hoursPerWeek,
          (enrolledByClass.get(item.id) ?? []).map((student) => student.id),
          slotsByClass.get(item.id) ?? [],
        ),
      );
    });
    return result;
  }, [classes, schedule, enrolledByClass]);

  const remainingById = React.useMemo(() => {
    const remaining = new Map<string, number>();
    hoursToPlaceById.forEach((value, classId) => remaining.set(classId, value.everyone));
    return remaining;
  }, [hoursToPlaceById]);

  // "N of H placed": full only when every student has their hours.
  const placedHours = (item: ClassItem): number => {
    const toPlace = hoursToPlaceById.get(item.id);
    if (!toPlace) return 0;
    const mostMissing = toPlace.everyone + Math.max(0, ...toPlace.students.map((s) => s.hours));
    return Math.max(item.hoursPerWeek - mostMissing, 0);
  };

  /** Hours left for the students of one hour - all of them must have room. */
  const remainingForHour = (classId: string, studentIds: string[] | null): number => {
    const toPlace = hoursToPlaceById.get(classId);
    if (!toPlace) return 0;
    if (!studentIds) return toPlace.everyone;
    return Math.min(
      ...studentIds.map(
        (id) => toPlace.everyone + (toPlace.students.find((item) => item.studentId === id)?.hours ?? 0),
      ),
    );
  };

  // "Who comes to this hour" dialog (Split this hour / Join back).
  const [whoSlotId, setWhoSlotId] = React.useState<string | null>(null);

  const activeClasses = React.useMemo(
    () => classes.filter((item) => !item.archivedAt),
    [classes],
  );

  // Read-only overlay for the Calendar tab: mock exams at their times,
  // never written into calendar_events (lib/calendar-exams.ts). One
  // sitting per (assessment, date, time), counting the students there.
  const examSittingsForCalendar = React.useMemo(
    () => examSittings(assessments, assessmentAssignments),
    [assessments, assessmentAssignments],
  );

  const resetClassForm = () => {
    setClassFormName("");
    setClassFormHours("2");
    setClassFormGrade("");
    setClassFormStartDate("");
    setClassFormFinishDate("");
    setClassFormBillingType("monthly");
    setClassFormLessonRate("");
  };

  const handleCreateClass = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = classFormName.trim();
    const hours = Number.parseInt(classFormHours, 10);
    if (!trimmed) {
      toast.error("Give the class a name");
      return;
    }
    if (Number.isNaN(hours) || hours < 1) {
      toast.error("Hours per week must be at least 1");
      return;
    }
    if (
      classFormStartDate &&
      classFormFinishDate &&
      classFormFinishDate < classFormStartDate
    ) {
      toast.error("Finish date can't be before the start date");
      return;
    }
    const lessonRate = Number.parseFloat(classFormLessonRate);
    if (
      classFormBillingType === "per_lesson" &&
      (!Number.isFinite(lessonRate) || lessonRate <= 0)
    ) {
      toast.error("Set a rate per lesson for a per-lesson class");
      return;
    }
    setIsSavingClass(true);
    try {
      const nextColor = COLOR_CLASSES[classes.length % COLOR_CLASSES.length];
      const created = await createClassAction({
        name: trimmed,
        hoursPerWeek: hours,
        grade: classFormGrade || null,
        startDate: classFormStartDate || null,
        finishDate: classFormFinishDate || null,
        billingType: classFormBillingType,
        lessonRate: classFormBillingType === "per_lesson" ? lessonRate : null,
      });
      setClasses((prev) => [
        ...prev,
        {
          id: created.id,
          name: created.name,
          hoursPerWeek: created.hoursPerWeek,
          grade: created.grade,
          color: nextColor,
          archivedAt: null,
          startDate: created.startDate,
          finishDate: created.finishDate,
          billingType: created.billingType,
          lessonRate: created.lessonRate,
        },
      ]);
      toast.success("Class created");
      resetClassForm();
      setIsCreateClassOpen(false);
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to create class"),
      );
    } finally {
      setIsSavingClass(false);
    }
  };

  const openEditClassDialog = (classId: string) => {
    const classItem = classes.find((item) => item.id === classId);
    if (!classItem) {
      return;
    }
    setClassFormName(classItem.name);
    setClassFormHours(String(classItem.hoursPerWeek));
    setClassFormGrade(classItem.grade ?? "");
    setClassFormStartDate(classItem.startDate ?? "");
    setClassFormFinishDate(classItem.finishDate ?? "");
    setClassFormBillingType(classItem.billingType);
    setClassFormLessonRate(
      classItem.lessonRate === null ? "" : String(classItem.lessonRate),
    );
    setEditClassId(classId);
  };

  const closeEditClassDialog = () => {
    setEditClassId(null);
    resetClassForm();
  };

  const handleSaveEditClass = async () => {
    if (!editClassId) {
      return;
    }
    const trimmed = classFormName.trim();
    const hours = Number.parseInt(classFormHours, 10);
    if (!trimmed) {
      toast.error("Give the class a name");
      return;
    }
    if (Number.isNaN(hours) || hours < 1) {
      toast.error("Hours per week must be at least 1");
      return;
    }
    if (
      classFormStartDate &&
      classFormFinishDate &&
      classFormFinishDate < classFormStartDate
    ) {
      toast.error("Finish date can't be before the start date");
      return;
    }
    const lessonRate = Number.parseFloat(classFormLessonRate);
    if (
      classFormBillingType === "per_lesson" &&
      (!Number.isFinite(lessonRate) || lessonRate <= 0)
    ) {
      toast.error("Set a rate per lesson for a per-lesson class");
      return;
    }
    setIsSavingClass(true);
    try {
      const updated = await updateClassAction({
        classId: editClassId,
        name: trimmed,
        hoursPerWeek: hours,
        grade: classFormGrade || null,
        startDate: classFormStartDate || null,
        finishDate: classFormFinishDate || null,
        billingType: classFormBillingType,
        lessonRate: classFormBillingType === "per_lesson" ? lessonRate : null,
      });
      setClasses((prev) =>
        prev.map((item) =>
          item.id === updated.id
            ? {
                ...item,
                name: updated.name,
                hoursPerWeek: updated.hoursPerWeek,
                grade: updated.grade,
                startDate: updated.startDate,
                finishDate: updated.finishDate,
                billingType: updated.billingType,
                lessonRate: updated.lessonRate,
              }
            : item,
        ),
      );
      toast.success("Class updated");
      if (updated.billingWarning) {
        toast.warning(updated.billingWarning);
      }
      closeEditClassDialog();
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to update class"),
      );
    } finally {
      setIsSavingClass(false);
    }
  };

  const handleArchiveClass = async (classId: string) => {
    try {
      const result = await archiveClassAction(classId);
      setClasses((prev) =>
        prev.map((item) =>
          item.id === classId
            ? { ...item, archivedAt: result.archivedAt }
            : item,
        ),
      );
      setSchedule((prev) => {
        const next = { ...prev };
        for (const [slotId, value] of Object.entries(next)) {
          if (value?.classId === classId) {
            next[slotId] = null;
          }
        }
        return next;
      });
      toast.success("Class archived and removed from the schedule");
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to archive class"),
      );
    }
  };

  const handleRestoreClass = async (classId: string) => {
    try {
      await restoreClassAction(classId);
      setClasses((prev) =>
        prev.map((item) =>
          item.id === classId ? { ...item, archivedAt: null } : item,
        ),
      );
      toast.success("Class restored");
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to restore class"),
      );
    }
  };

  const handleDeleteClass = async (classId: string) => {
    if (
      !window.confirm(
        "Delete this class? Attendance history is kept, but the class itself, its schedule, and any quiz assignments are gone for good.",
      )
    ) {
      return;
    }
    try {
      await deleteClassAction(classId);
      setClasses((prev) => prev.filter((item) => item.id !== classId));
      setSchedule((prev) => {
        const next = { ...prev };
        for (const [slotId, value] of Object.entries(next)) {
          if (value?.classId === classId) {
            next[slotId] = null;
          }
        }
        return next;
      });
      if (selectedClassId === classId) {
        setSelectedClassId(null);
      }
      toast.success("Class deleted");
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to delete class"),
      );
    }
  };

  const handleEnrollStudent = async (studentId: string, classId: string) => {
    setIsMutatingEnrollment(true);
    try {
      const { billingWarning } = await enrollStudentInClassAction(
        studentId,
        classId,
      );
      setStudents((prev) =>
        prev.map((student) =>
          student.id === studentId
            ? {
                ...student,
                assignedClassIds: student.assignedClassIds.includes(classId)
                  ? student.assignedClassIds
                  : [...student.assignedClassIds, classId],
              }
            : student,
        ),
      );
      if (billingWarning) {
        toast.warning(billingWarning);
      }
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to enroll student"),
      );
    } finally {
      setIsMutatingEnrollment(false);
    }
  };

  const handleUnenrollStudent = async (studentId: string, classId: string) => {
    setIsMutatingEnrollment(true);
    try {
      await unenrollStudentFromClassAction(studentId, classId);
      setStudents((prev) =>
        prev.map((student) =>
          student.id === studentId
            ? {
                ...student,
                assignedClassIds: student.assignedClassIds.filter(
                  (id) => id !== classId,
                ),
              }
            : student,
        ),
      );
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to remove student"),
      );
    } finally {
      setIsMutatingEnrollment(false);
    }
  };

  const handleClearSlot = async (slotId: string) => {
    const { day, time } = parseSlotId(slotId);
    await setScheduleSlotAction({ day, time, classId: null });
    setSchedule((prev) => ({ ...prev, [slotId]: null }));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) {
      return;
    }
    const overId = String(over.id);
    if (!overId.startsWith("slot:")) {
      return;
    }
    const slotId = overId.replace("slot:", "");
    const activeId = String(active.id);
    const activeData = active.data.current as {
      sourceSlotId?: string;
      classId?: string;
      isTwoHour?: boolean;
      studentIds?: string[] | null;
    };
    const sourceSlotId = activeData?.sourceSlotId;
    // A student's own hour from the dock ("student:<classId>:<studentId>"),
    // or a moved card's list, travels with the slot.
    const { classId, studentIds } = dragSource(activeId, activeData);
    const classItem = classes.find((item) => item.id === classId);

    if (!classItem) {
      return;
    }

    if (!sourceSlotId) {
      const remaining = remainingForHour(classItem.id, studentIds);
      if (remaining <= 0) {
        return;
      }
    } else if (sourceSlotId === slotId) {
      return;
    }

    // A fresh drag from the dock always lands as a 1-hour class - 2-hour is
    // only ever set afterward via the "Extend to 2h" toggle. Moving an
    // already-placed card carries its isTwoHour flag along with it.
    const isTwoHour = sourceSlotId ? (activeData?.isTwoHour ?? false) : false;
    const { day, time } = parseSlotId(slotId);

    if (isTwoHour) {
      const targetNextSlotId = nextSlotId(day, time);
      if (!targetNextSlotId) {
        toast.error("Can't drop a 2-hour class on the day's last slot");
        return;
      }
      if (schedule[targetNextSlotId]) {
        toast.error("The next slot is already taken");
        return;
      }
    }

    // Optimistic update first - the drag should feel instant. Awaiting the
    // server round trip before moving the card in state meant it visually
    // snapped back to its old slot for a beat, then jumped to the new one,
    // once the request(s) finally resolved. Roll back on failure instead.
    const previousSchedule = schedule;
    setSchedule((prev) => {
      const next = { ...prev };
      if (sourceSlotId) {
        next[sourceSlotId] = null;
      }
      // A moved/newly-placed slot always starts at its default window - see
      // setScheduleSlotAction's upsert, which resets end_time server-side
      // for the same reason.
      next[slotId] = { classId: classItem.id, isTwoHour, endTime: null, studentIds };
      return next;
    });

    try {
      if (sourceSlotId) {
        const source = parseSlotId(sourceSlotId);
        await Promise.all([
          setScheduleSlotAction({
            day: source.day,
            time: source.time,
            classId: null,
          }),
          setScheduleSlotAction({ day, time, classId: classItem.id, isTwoHour, studentIds }),
        ]);
      } else {
        await setScheduleSlotAction({ day, time, classId: classItem.id, studentIds });
      }
    } catch (error: unknown) {
      setSchedule(previousSchedule);
      toast.error(
        getErrorMessage(error, "Failed to update the schedule"),
      );
    }
  };

  const handleToggleTwoHour = async (slotId: string) => {
    const current = schedule[slotId];
    if (!current) {
      return;
    }
    const { day, time } = parseSlotId(slotId);
    const wantsTwoHour = !current.isTwoHour;

    if (wantsTwoHour) {
      const targetNextSlotId = nextSlotId(day, time);
      if (!targetNextSlotId) {
        toast.error("Can't extend the day's last slot to 2 hours");
        return;
      }
      if (schedule[targetNextSlotId]) {
        toast.error("The next slot is already taken");
        return;
      }
      const remaining = remainingForHour(current.classId, current.studentIds);
      if (remaining < 1) {
        toast.error("Not enough weekly hours left for this class");
        return;
      }
    }

    try {
      const saved = await setScheduleSlotAction({
        day,
        time,
        classId: current.classId,
        isTwoHour: wantsTwoHour,
        studentIds: current.studentIds,
      });
      setSchedule((prev) => ({
        ...prev,
        [slotId]: {
          classId: current.classId,
          isTwoHour: wantsTwoHour,
          // The server resets a custom time on any re-placement.
          endTime: "endTime" in saved ? saved.endTime : null,
          studentIds: current.studentIds,
        },
      }));
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to update the slot"),
      );
    }
  };

  const handleOpenEditTime = (slotId: string) => {
    setEditingTimeSlotId(slotId);
    setEditEndTimeInput(schedule[slotId]?.endTime ?? "");
  };

  const handleSaveEndTime = async (endTime: string | null) => {
    if (!editingTimeSlotId) return;
    const { day, time } = parseSlotId(editingTimeSlotId);
    setIsSavingEndTime(true);
    try {
      await setScheduleSlotTimesAction({ day, time, endTime });
      setSchedule((prev) => {
        const current = prev[editingTimeSlotId];
        if (!current) return prev;
        return { ...prev, [editingTimeSlotId]: { ...current, endTime } };
      });
      setEditingTimeSlotId(null);
      toast.success(endTime ? "Custom time saved" : "Reset to the default time");
    } catch (error: unknown) {
      // Overlap/bounds rejections surface here as a plain notification, not
      // a blocking dialog - the edit dialog itself stays open so the teacher
      // can just pick a different time.
      toast.error(
        getErrorMessage(error, "Failed to update the time"),
      );
    } finally {
      setIsSavingEndTime(false);
    }
  };

  const handleStudentChange = (
    key: keyof typeof studentForm,
    value: string | string[],
  ) => {
    setStudentForm((prev) => ({ ...prev, [key]: value }));
    setStudentFormErrors((prev) => ({ ...prev, [key]: false }));
  };

  const handleToggleStudentClass = (classId: string) => {
    setStudentForm((prev) => ({
      ...prev,
      assignedClassIds: prev.assignedClassIds.includes(classId)
        ? prev.assignedClassIds.filter((id) => id !== classId)
        : [...prev.assignedClassIds, classId],
    }));
  };

  const handleAddStudent = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const missingFields: string[] = [];
    const errors: Record<string, boolean> = {};

    if (!studentForm.firstName.trim()) {
      missingFields.push("First name");
      errors.firstName = true;
    }
    if (!studentForm.lastName.trim()) {
      missingFields.push("Last name");
      errors.lastName = true;
    }
    if (!studentForm.gradeLevel.trim()) {
      missingFields.push("Grade");
      errors.gradeLevel = true;
    }
    if (!studentForm.email.trim()) {
      missingFields.push("Email");
      errors.email = true;
    }

    if (studentForm.familyMode === "existing") {
      if (!studentForm.familyId) {
        missingFields.push("Family");
        errors.familyId = true;
      }
    } else {
      if (!studentForm.parentFirstName.trim()) {
        missingFields.push("Parent first name");
        errors.parentFirstName = true;
      }
      if (!studentForm.parentLastName.trim()) {
        missingFields.push("Parent last name");
        errors.parentLastName = true;
      }
      if (
        Boolean(studentForm.parentTwoFirstName.trim()) !==
        Boolean(studentForm.parentTwoLastName.trim())
      ) {
        missingFields.push("Second parent's full name");
        errors.parentTwoFirstName = !studentForm.parentTwoFirstName.trim();
        errors.parentTwoLastName = !studentForm.parentTwoLastName.trim();
      }
      if (!studentForm.parentEmail.trim()) {
        missingFields.push("Parent email");
        errors.parentEmail = true;
      }
      if (!studentForm.parentPhone.trim()) {
        missingFields.push("Parent phone");
        errors.parentPhone = true;
      }
    }

    if (missingFields.length > 0) {
      setStudentFormErrors(errors);
      toast.error("Please fill in all required fields", {
        description: `Missing: ${missingFields.join(", ")}`,
      });
      return;
    }

    let created;
    try {
      created = await createStudentAction(
        studentForm.familyMode === "existing"
          ? {
              familyMode: "existing",
              familyId: studentForm.familyId,
              firstName: studentForm.firstName.trim(),
              lastName: studentForm.lastName.trim(),
              gradeLevel: studentForm.gradeLevel.trim(),
              email: studentForm.email.trim(),
              phone: studentForm.phone.trim(),
              tuitionAmount: studentForm.tuitionAmount.trim(),
              assignedClassIds: studentForm.assignedClassIds,
            }
          : {
              familyMode: "new",
              firstName: studentForm.firstName.trim(),
              lastName: studentForm.lastName.trim(),
              gradeLevel: studentForm.gradeLevel.trim(),
              email: studentForm.email.trim(),
              phone: studentForm.phone.trim(),
              parentFirstName: studentForm.parentFirstName.trim(),
              parentLastName: studentForm.parentLastName.trim(),
              parentEmail: studentForm.parentEmail.trim(),
              parentPhone: studentForm.parentPhone.trim(),
              parentTwoFirstName: studentForm.parentTwoFirstName.trim(),
              parentTwoLastName: studentForm.parentTwoLastName.trim(),
              parentTwoEmail: studentForm.parentTwoEmail.trim(),
              parentTwoPhone: studentForm.parentTwoPhone.trim(),
              familyAddress: newFamilyAddress,
              tuitionAmount: studentForm.tuitionAmount.trim(),
              assignedClassIds: studentForm.assignedClassIds,
            },
      );
    } catch (error) {
      toast.error(
        getErrorMessage(error, "Failed to create student"),
      );
      return;
    }

    const { billingWarning, ...createdStudent } = created;
    setStudents((prev) => [createdStudent, ...prev]);
    if (billingWarning) {
      toast.warning(billingWarning);
    }
    setFamilies((prev) => {
      if (studentForm.familyMode === "existing") {
        return prev.map((family) =>
          family.id === created.familyId
            ? {
                ...family,
                studentNames: [
                  ...family.studentNames,
                  `${created.firstName} ${created.lastName}`,
                ],
              }
            : family,
        );
      }
      return [
        ...prev,
        {
          id: created.familyId,
          parentNames: [created.parentName, created.parentTwoName].filter(
            (name): name is string => Boolean(name),
          ),
          parentEmails: [created.parentEmail, created.parentTwoEmail].filter(
            (email): email is string => Boolean(email),
          ),
          studentNames: [`${created.firstName} ${created.lastName}`],
          address: created.familyAddress || null,
          structuredAddress: created.familyStructuredAddress,
          addressLegacy: null,
        },
      ];
    });
    setStudentForm({
      firstName: "",
      lastName: "",
      gradeLevel: "",
      email: "",
      phone: "",
      familyMode: "new",
      familyId: "",
      parentFirstName: "",
      parentLastName: "",
      parentEmail: "",
      parentPhone: "",
      parentTwoFirstName: "",
      parentTwoLastName: "",
      parentTwoEmail: "",
      parentTwoPhone: "",
      tuitionAmount: "",
      assignedClassIds: [],
    });
    setNewFamilyAddress(EMPTY_ADDRESS_FORM);
    setStudentFormErrors({});
    setShowSecondParent(false);
    setIsAddStudentOpen(false);
  };

  const handleWithdrawStudent = async (studentId: string) => {
    const result = await withdrawStudentAction(studentId);
    setStudents((prev) =>
      prev.map((student) =>
        student.id === studentId
          ? { ...student, withdrawnAt: result.withdrawnAt }
          : student,
      ),
    );
  };

  const handleRestoreStudent = async (studentId: string) => {
    const result = await restoreStudentAction(studentId);
    setStudents((prev) =>
      prev.map((student) =>
        student.id === studentId
          ? { ...student, withdrawnAt: result.withdrawnAt }
          : student,
      ),
    );
  };

  const handleResetStudentAccount = async (studentId: string) => {
    if (
      !window.confirm(
        "Reset this student's account? They'll be signed out and able to register again with the same email. Nothing else - grades, attendance, tuition - is affected.",
      )
    ) {
      return;
    }

    try {
      await resetStudentAccountAction(studentId);
    } catch (error) {
      toast.error(
        getErrorMessage(error, "Failed to reset account"),
      );
      return;
    }

    setStudents((prev) =>
      prev.map((student) =>
        student.id === studentId
          ? { ...student, hasAccount: false }
          : student,
      ),
    );
    toast.success("Account reset. They can register again.");
  };

  const handleResetParentAccount = async (
    studentId: string,
    slot: "primary" | "secondary",
  ) => {
    if (
      !window.confirm(
        "Reset this parent's account? They'll be signed out and able to register again with the same email. Nothing else - grades, attendance, tuition - is affected. If they share this login across siblings, all of those children are affected too.",
      )
    ) {
      return;
    }

    let result;
    try {
      result = await resetParentAccountAction({
        studentId,
        parentSlot: slot,
      });
    } catch (error) {
      toast.error(
        getErrorMessage(error, "Failed to reset account"),
      );
      return;
    }

    const flag = slot === "primary" ? "parentHasAccount" : "parentTwoHasAccount";
    setStudents((prev) =>
      prev.map((student) =>
        student.familyId === result.familyId
          ? { ...student, [flag]: false }
          : student,
      ),
    );
    toast.success("Account reset. They can register again.");
  };

  const handleEditStudentChange = (
    key: keyof typeof editStudentForm,
    value: string,
  ) => {
    setEditStudentForm((prev) => ({ ...prev, [key]: value }));
    setEditStudentFormErrors((prev) => ({ ...prev, [key]: false }));
  };

  const openEditStudentDialog = (studentId: string) => {
    const student = students.find((item) => item.id === studentId);
    if (!student) return;
    setEditStudentForm({
      firstName: student.firstName,
      lastName: student.lastName,
      gradeLevel: student.gradeLevel,
      email: student.email,
      phone: student.phone ?? "",
      parentFirstName: student.parentFirstName ?? "",
      parentLastName: student.parentLastName ?? "",
      parentEmail: student.parentEmail,
      parentPhone: student.parentPhone,
      parentTwoFirstName: student.parentTwoFirstName ?? "",
      parentTwoLastName: student.parentTwoLastName ?? "",
      parentTwoEmail: student.parentTwoEmail ?? "",
      parentTwoPhone: student.parentTwoPhone ?? "",
      tuitionAmount: student.tuitionAmount,
    });
    const family = families.find((item) => item.id === student.familyId);
    const initialAddress = addressFormFrom(
      family?.structuredAddress ?? student.familyStructuredAddress,
      family?.addressLegacy,
    );
    setEditFamilyAddress({
      value: initialAddress.value,
      legacy: initialAddress.fromLegacy ? (family?.addressLegacy ?? null) : null,
      dirty: false,
    });
    setShowEditSecondParent(
      Boolean(
        student.parentTwoName || student.parentTwoEmail || student.parentTwoPhone,
      ),
    );
    setEditStudentFormErrors({});
    setEditStudentId(studentId);
  };

  const closeEditStudentDialog = () => {
    setEditStudentId(null);
    setShowEditSecondParent(false);
    setEditStudentFormErrors({});
  };

  const handleSaveEditStudent = async () => {
    if (!editStudentId) return;

    const missingFields: string[] = [];
    const errors: Record<string, boolean> = {};

    if (!editStudentForm.firstName.trim()) {
      missingFields.push("First name");
      errors.firstName = true;
    }
    if (!editStudentForm.lastName.trim()) {
      missingFields.push("Last name");
      errors.lastName = true;
    }
    if (!editStudentForm.gradeLevel.trim()) {
      missingFields.push("Grade");
      errors.gradeLevel = true;
    }
    if (!editStudentForm.email.trim()) {
      missingFields.push("Email");
      errors.email = true;
    }
    // Both parts for a new name; parents saved before the first/last split
    // may still miss one, which mustn't block editing the student.
    if (
      !editStudentForm.parentFirstName.trim() &&
      !editStudentForm.parentLastName.trim()
    ) {
      missingFields.push("Parent name");
      errors.parentFirstName = true;
      errors.parentLastName = true;
    }
    if (
      Boolean(editStudentForm.parentTwoFirstName.trim()) !==
      Boolean(editStudentForm.parentTwoLastName.trim())
    ) {
      missingFields.push("Second parent's full name");
      errors.parentTwoFirstName = !editStudentForm.parentTwoFirstName.trim();
      errors.parentTwoLastName = !editStudentForm.parentTwoLastName.trim();
    }
    if (!editStudentForm.parentEmail.trim()) {
      missingFields.push("Parent email");
      errors.parentEmail = true;
    }
    if (!editStudentForm.parentPhone.trim()) {
      missingFields.push("Parent phone");
      errors.parentPhone = true;
    }

    if (missingFields.length > 0) {
      setEditStudentFormErrors(errors);
      toast.error("Please fill in all required fields", {
        description: `Missing: ${missingFields.join(", ")}`,
      });
      return;
    }

    setIsSavingStudent(true);
    let updated;
    try {
      updated = await updateStudentAction({
        studentId: editStudentId,
        firstName: editStudentForm.firstName.trim(),
        lastName: editStudentForm.lastName.trim(),
        gradeLevel: editStudentForm.gradeLevel.trim(),
        email: editStudentForm.email.trim(),
        phone: editStudentForm.phone.trim(),
        tuitionAmount: editStudentForm.tuitionAmount.trim(),
        parentFirstName: editStudentForm.parentFirstName.trim(),
        parentLastName: editStudentForm.parentLastName.trim(),
        parentEmail: editStudentForm.parentEmail.trim(),
        parentPhone: editStudentForm.parentPhone.trim(),
        parentTwoFirstName: editStudentForm.parentTwoFirstName.trim(),
        parentTwoLastName: editStudentForm.parentTwoLastName.trim(),
        parentTwoEmail: editStudentForm.parentTwoEmail.trim(),
        parentTwoPhone: editStudentForm.parentTwoPhone.trim(),
        familyAddress: editFamilyAddress.dirty ? editFamilyAddress.value : undefined,
      });
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Failed to update student"),
      );
      setIsSavingStudent(false);
      return;
    }

    setStudents((prev) =>
      prev.map((student) => {
        if (student.id === updated.id) {
          return {
            ...student,
            firstName: updated.firstName,
            lastName: updated.lastName,
            gradeLevel: updated.gradeLevel,
            email: updated.email,
            phone: updated.phone,
            parentFirstName: updated.parentFirstName,
            parentLastName: updated.parentLastName,
            parentName: updated.parentName,
            parentEmail: updated.parentEmail,
            parentPhone: updated.parentPhone,
            parentTwoFirstName: updated.parentTwoFirstName,
            parentTwoLastName: updated.parentTwoLastName,
            parentTwoName: updated.parentTwoName,
            parentTwoEmail: updated.parentTwoEmail,
            parentTwoPhone: updated.parentTwoPhone,
            ...(updated.familyAddress !== undefined
              ? {
                  familyAddress: updated.familyAddress,
                  familyStructuredAddress: updated.familyStructuredAddress,
                }
              : {}),
            tuitionAmount: updated.tuitionAmount,
          };
        }
        // A sibling in the same family shares the same parent contact
        // record - keep their cached copy of it in sync too, or it goes
        // stale until a full page reload.
        if (student.familyId === updated.familyId) {
          return {
            ...student,
            parentFirstName: updated.parentFirstName,
            parentLastName: updated.parentLastName,
            parentName: updated.parentName,
            parentEmail: updated.parentEmail,
            parentPhone: updated.parentPhone,
            parentTwoFirstName: updated.parentTwoFirstName,
            parentTwoLastName: updated.parentTwoLastName,
            parentTwoName: updated.parentTwoName,
            parentTwoEmail: updated.parentTwoEmail,
            parentTwoPhone: updated.parentTwoPhone,
            ...(updated.familyAddress !== undefined
              ? {
                  familyAddress: updated.familyAddress,
                  familyStructuredAddress: updated.familyStructuredAddress,
                }
              : {}),
          };
        }
        return student;
      }),
    );
    setFamilies((prev) =>
      prev.map((family) =>
        family.id === updated.familyId
          ? {
              ...family,
              parentNames: [updated.parentName, updated.parentTwoName].filter(
                (name): name is string => Boolean(name),
              ),
              parentEmails: [
                updated.parentEmail,
                updated.parentTwoEmail,
              ].filter((email): email is string => Boolean(email)),
              ...(updated.familyAddress !== undefined
                ? {
                    address: updated.familyAddress || null,
                    structuredAddress: updated.familyStructuredAddress ?? null,
                    addressLegacy: null,
                  }
                : {}),
            }
          : family,
      ),
    );

    toast.success("Student updated");
    if (updated.billingWarning) {
      toast.warning(updated.billingWarning);
    }
    setIsSavingStudent(false);
    closeEditStudentDialog();
  };

  const attendanceClassName = React.useMemo(
    () => classes.find((item) => item.id === attendanceClassId)?.name ?? "",
    [attendanceClassId, classes],
  );

  const attendanceClassLessonRate = React.useMemo(() => {
    const classItem = classes.find((item) => item.id === attendanceClassId);
    return classItem?.billingType === "per_lesson"
      ? classItem.lessonRate
      : null;
  }, [attendanceClassId, classes]);

  const lessonRateByClassId = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of classes) {
      if (item.billingType === "per_lesson" && item.lessonRate !== null) {
        map[item.id] = item.lessonRate;
      }
    }
    return map;
  }, [classes]);

  const attendanceRoster = React.useMemo(() => {
    if (!attendanceClassId) {
      return [];
    }
    const enrolled = students.filter(
      (student) =>
        !student.withdrawnAt &&
        student.assignedClassIds.includes(attendanceClassId),
    );
    // On a day of split hours, only the students of that day's hours
    // (lib/class-hours.ts): a weekday's slots for the class, or everyone
    // when an extra session is on that date.
    const weekday = format(attendanceDate, "EEE");
    const dateKey = format(attendanceDate, "yyyy-MM-dd");
    const hourLists: (string[] | null)[] = Object.entries(schedule)
      .filter(([slotId, value]) => value?.classId === attendanceClassId && parseSlotId(slotId).day === weekday)
      .map(([, value]) => value!.studentIds);
    const hasExtraSession = calendarEvents.some(
      (event) =>
        event.event_type === "extra_session" &&
        event.class_id === attendanceClassId &&
        event.event_date === dateKey,
    );
    if (hasExtraSession) hourLists.push(null);
    const dayIds = new Set(dayRoster(enrolled.map((student) => student.id), hourLists));
    return enrolled.filter((student) => dayIds.has(student.id));
  }, [attendanceClassId, attendanceDate, students, schedule, calendarEvents]);

  // Flattened once, shared by the attendance date-gating logic below and by
  // the Calendar tab's month projection.
  const scheduleSlotList = React.useMemo(
    () =>
      Object.entries(schedule)
        .filter(
          (entry): entry is [string, ScheduleSlotValue] => entry[1] !== null,
        )
        .map(([slotId, value]) => ({
          ...parseSlotId(slotId),
          classId: value.classId,
          isTwoHour: value.isTwoHour,
          endTime: value.endTime,
          studentIds: value.studentIds,
        })),
    [schedule],
  );

  const attendanceDateSets = React.useMemo(
    () =>
      buildAttendanceDateSets({
        classId: attendanceClassId,
        slots: scheduleSlotList,
        events: calendarEvents.map((event) => ({
          event_type: event.event_type,
          class_id: event.class_id,
          event_date: event.event_date,
          start_time: event.start_time,
        })),
        attendance: attendanceRecords.map((record) => ({
          classId: record.classId,
          attendanceDate: record.attendanceDate,
        })),
      }),
    [attendanceClassId, scheduleSlotList, calendarEvents, attendanceRecords],
  );

  const attendanceDateKey = React.useMemo(() => {
    return format(attendanceDate, "yyyy-MM-dd");
  }, [attendanceDate]);

  // Gates the "1+1" attendance option - only offered when the selected
  // class's template meets that weekday as a two-hour lesson. See
  // AttendanceDateSets.twoHourWeekdays for the (accepted) same-weekday
  // mixed-duration limitation.
  const isTwoHourAttendanceDate = attendanceDateSets.twoHourWeekdays.has(
    weekdayLabelFromDate(attendanceDate),
  );

  const updateAttendanceRecords = React.useCallback(
    (studentId: string, status: "present" | "late" | "absent" | "split" | "") => {
      setAttendanceRecords((prev) =>
        upsertAttendanceRecord(prev, {
          classId: attendanceClassId,
          className: attendanceClassName,
          studentId,
          attendanceDate: attendanceDateKey,
          status,
        }),
      );
    },
    [attendanceClassId, attendanceClassName, attendanceDateKey],
  );

  React.useEffect(() => {
    let isActive = true;

    const loadAttendance = async () => {
      if (!attendanceClassId) {
        setAttendanceStatusByStudent({});
        setAttendanceChargeByStudent({});
        return;
      }
      try {
        const rows = await getAttendanceAction({
          classId: attendanceClassId,
          attendanceDate: attendanceDateKey,
        });
        if (!isActive) {
          return;
        }
        const nextStatus: Record<string, "present" | "late" | "absent" | "split" | ""> = {};
        const nextCharge: Record<string, number | null> = {};
        rows.forEach((row) => {
          nextStatus[row.student_id] = row.status;
          nextCharge[row.student_id] = row.chargedAmount;
        });
        setAttendanceStatusByStudent(nextStatus);
        setAttendanceChargeByStudent(nextCharge);
      } catch {
        if (isActive) {
          setAttendanceStatusByStudent({});
          setAttendanceChargeByStudent({});
        }
      }
    };

    void loadAttendance();

    return () => {
      isActive = false;
    };
  }, [attendanceClassId, attendanceDateKey]);

  const handleAttendanceDateChange = (value?: Date) => {
    if (!value) {
      return;
    }
    if (!attendanceClassId) {
      setAttendanceDate(value);
      setAttendanceDateError("");
      setAttendanceStatusByStudent({});
      return;
    }

    if (
      attendanceDateSets.scheduleWeekdays.size === 0 &&
      attendanceDateSets.extraSessionDates.size === 0 &&
      attendanceDateSets.datesWithAttendance.size === 0
    ) {
      setAttendanceDateError("This class has no scheduled days yet.");
      return;
    }

    if (!isDateEnabledForAttendance(value, attendanceDateSets)) {
      setAttendanceDateError(
        attendanceDateSets.cancelledDates.has(format(value, "yyyy-MM-dd"))
          ? "That class is cancelled on this date."
          : "Pick a scheduled class date, or add an extra session in the Calendar tab.",
      );
      return;
    }

    setAttendanceDate(value);
    setAttendanceDateError("");
    setAttendanceStatusByStudent({});
  };

  const activeSection =
    SECTIONS.find((item) => item.value === section) ?? SECTIONS[0];

  const visibleStudents = React.useMemo(() => {
    const query = studentQuery.trim().toLowerCase();
    return students.filter((student) => {
      if (!showWithdrawn && student.withdrawnAt) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        student.firstName,
        student.lastName,
        student.email,
        student.parentName,
        student.parentTwoName ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [students, showWithdrawn, studentQuery]);

  return (
    <div className="theme-console flex min-h-svh w-full bg-background text-foreground">
      <Tabs
        value={section}
        onValueChange={setSection}
        orientation="vertical"
        className="flex w-full flex-row items-stretch gap-0"
      >
        <aside className="sticky top-0 z-30 flex h-svh w-14 shrink-0 flex-col border-r border-border bg-card lg:w-60">
          <div className="flex h-14 shrink-0 items-center justify-center gap-2.5 border-b border-border px-0 lg:justify-start lg:px-4">
            <div className="grid size-7 shrink-0 place-items-center rounded-md bg-primary text-[13px] font-bold text-primary-foreground">
              M
            </div>
            <div className="hidden leading-tight lg:block">
              <div className="text-sm font-semibold tracking-tight">Modus</div>
              <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Console
              </div>
            </div>
          </div>

          <TabsList
            variant="line"
            className="flex h-auto w-full flex-col items-stretch gap-1 rounded-none bg-transparent p-2"
          >
            {SECTIONS.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                title={item.label}
                className="h-9 w-full flex-none justify-center gap-2.5 rounded-md border-0 px-0 text-[13px] font-medium text-muted-foreground after:hidden hover:bg-accent hover:text-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground data-[state=active]:shadow-none lg:justify-start lg:px-2.5"
              >
                <item.icon className="size-4 shrink-0" />
                <span className="hidden lg:inline">{item.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>

          <div className="mt-auto hidden shrink-0 border-t border-border px-4 py-3 lg:block">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className="size-1.5 rounded-full bg-brand"
                aria-hidden="true"
              />
              Signed in as Vagios
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-background/90 px-4 backdrop-blur lg:px-6">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold tracking-tight">
                {activeSection.label}
              </h1>
              <p className="hidden truncate text-xs text-muted-foreground sm:block">
                {activeSection.description}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {/* Back to the phone companion; a plain anchor because the
                  switch route sets the view cookie and redirects. */}
              <Button asChild variant="outline" size="sm" className="lg:hidden">
                <a href="/teacher-app/switch?to=companion">Phone view</a>
              </Button>
              <ThemeSwitcher />
              <LogoutButton />
            </div>
          </header>

          <main className="flex-1 space-y-4 p-4 lg:p-6">
            {loadErrors.length > 0 ? (
              <Alert>
                <AlertTitle>Supabase load error</AlertTitle>
                <AlertDescription>
                  <div className="space-y-2">
                    <p className="text-sm">
                      We could not fetch your data. Check the schema and RLS
                      policies, then reload.
                    </p>
                    <ul className="list-disc space-y-1 pl-4 text-xs">
                      {loadErrors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}

        <TabsContent value="schedule" className="mt-0 space-y-4">
          <DndContext
            id="teacher-schedule"
            sensors={sensors}
            onDragEnd={handleDragEnd}
          >
            <div className="rounded-lg border border-border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Class dock
                </span>
                <span className="text-xs text-muted-foreground">
                  Remaining slots follow each class based on hours per week.
                </span>
              </div>
              <div className="flex flex-wrap gap-2 p-3">
                {activeClasses.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No classes yet. Add one in the Classes section.
                  </p>
                ) : (
                  activeClasses.map((item) => (
                    <React.Fragment key={item.id}>
                      <DraggableClassChip
                        classItem={item}
                        remaining={remainingById.get(item.id) ?? 0}
                      />
                      {/* Students a split hour left short: their own hour to place. */}
                      {(hoursToPlaceById.get(item.id)?.students ?? []).map(({ studentId, hours }) => {
                        const student = students.find((s) => s.id === studentId);
                        return (
                          <DraggableStudentHourChip
                            key={`${item.id}:${studentId}`}
                            classItem={item}
                            studentId={studentId}
                            studentName={student ? student.firstName : "Student"}
                            remaining={hours}
                          />
                        );
                      })}
                    </React.Fragment>
                  ))
                )}
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <div className="min-w-[1080px]">
                <div className="grid grid-cols-[72px_repeat(6,minmax(0,1fr))_72px] border-b bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <div className="px-3 py-2">Time</div>
                  {DAYS.map((day) => (
                    <div
                      key={day}
                      className={
                        "px-3 py-2" + (day === "Sat" ? " bg-accent/30" : "")
                      }
                    >
                      {day}
                    </div>
                  ))}
                  <div
                    className="border-l border-dashed border-border/70 bg-accent/30 px-3 py-2"
                    title="Real clock time for the Saturday column — no school Saturday, so cram classes can start in the morning"
                  >
                    Sat time
                  </div>
                </div>

                <div className="grid grid-cols-[72px_repeat(6,minmax(0,1fr))_72px]">
                  {SCHEDULE_ROWS.map((row, rowIndex) => {
                    const gridRow = rowIndex + 1;
                    const isLastRow = rowIndex === SCHEDULE_ROWS.length - 1;
                    const borderBottom = isLastRow ? "" : "border-b ";

                    return (
                      <React.Fragment key={row.time}>
                        <div
                          style={{ gridColumn: 1, gridRow }}
                          className={
                            borderBottom +
                            "px-3 py-4 text-xs font-medium text-muted-foreground"
                          }
                        >
                          {row.time}
                        </div>
                        {DAYS.map((day, dayIndex) => {
                          const cellTime = day === "Sat" ? row.satTime : row.time;
                          const slotId = createSlotId(day, cellTime);

                          const prevRow = SCHEDULE_ROWS[rowIndex - 1];
                          const coveredByPrev = prevRow
                            ? (schedule[
                                createSlotId(
                                  day,
                                  day === "Sat" ? prevRow.satTime : prevRow.time,
                                )
                              ]?.isTwoHour ?? false)
                            : false;

                          if (coveredByPrev) {
                            // No element here at all - the two-hour
                            // ScheduleCell above already spans into this
                            // grid row via `gridRow: "N / span 2"`. Rendering
                            // even an empty filler div in this same cell
                            // would paint over that card's bottom half,
                            // since it comes later in the DOM.
                            return null;
                          }

                          const value = schedule[slotId];
                          const classItem = value
                            ? classes.find((item) => item.id === value.classId)
                            : undefined;
                          // A customized slot's real start is deduced from
                          // its end_time (see slotWindow()) - the anchor
                          // itself is never what should be labeled once a
                          // custom window is set.
                          const customWindow = value?.endTime
                            ? slotWindow(day, cellTime, { endTime: value.endTime })
                            : null;
                          // No day prefix - the card already lives in that
                          // day's column, so repeating it in every single
                          // label just eats width the actual time needs.
                          const label = lessonTimeLabel(
                            customWindow ? customWindow.start : cellTime,
                            value?.isTwoHour ?? false,
                            value?.endTime,
                          );
                          const targetNextSlotId = nextSlotId(day, cellTime);
                          const canExtend =
                            !!targetNextSlotId && !schedule[targetNextSlotId];
                          // A spanning cell's bottom border belongs at its
                          // true bottom edge (the end row), not the start row.
                          const cellEndRowIsLast =
                            rowIndex + (value?.isTwoHour ? 1 : 0) ===
                            SCHEDULE_ROWS.length - 1;

                          return (
                            <ScheduleCell
                              key={slotId}
                              slotId={slotId}
                              classItem={classItem}
                              label={label}
                              isTwoHour={value?.isTwoHour ?? false}
                              canExtend={canExtend}
                              onClear={handleClearSlot}
                              onToggleTwoHour={handleToggleTwoHour}
                              onEditTime={handleOpenEditTime}
                              onEditStudents={setWhoSlotId}
                              studentIds={value?.studentIds ?? null}
                              whoLabel={hourWhoLabel(
                                value?.studentIds ?? null,
                                value ? enrolledByClass.get(value.classId) ?? [] : [],
                              )}
                              tinted={day === "Sat"}
                              showBottomBorder={!cellEndRowIsLast}
                              style={{
                                gridColumn: dayIndex + 2,
                                gridRow: value?.isTwoHour
                                  ? `${gridRow} / span 2`
                                  : gridRow,
                              }}
                            />
                          );
                        })}
                        <div
                          style={{ gridColumn: DAYS.length + 2, gridRow }}
                          className={
                            borderBottom +
                            "border-l border-dashed border-border/70 bg-accent/30 px-3 py-4 text-xs font-medium text-muted-foreground"
                          }
                        >
                          {row.satTime}
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </div>
          </DndContext>

          {whoSlotId && schedule[whoSlotId] ? (
            <HourStudentsDialog
              key={whoSlotId}
              slotId={whoSlotId}
              value={schedule[whoSlotId]!}
              classItem={classes.find((item) => item.id === schedule[whoSlotId]!.classId)}
              enrolled={enrolledByClass.get(schedule[whoSlotId]!.classId) ?? []}
              schedule={schedule}
              onClose={() => setWhoSlotId(null)}
              onSaved={(changes) => {
                setSchedule((prev) => ({ ...prev, ...changes }));
                setWhoSlotId(null);
              }}
            />
          ) : null}

          <Dialog
            open={editingTimeSlotId !== null}
            onOpenChange={(open) => {
              if (!open) setEditingTimeSlotId(null);
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Custom lesson time</DialogTitle>
              </DialogHeader>
              {editingTimeSlotId &&
                (() => {
                  const { day, time } = parseSlotId(editingTimeSlotId);
                  const current = schedule[editingTimeSlotId];
                  const classItem = current
                    ? classes.find((item) => item.id === current.classId)
                    : undefined;
                  const preview = editEndTimeInput
                    ? slotWindow(day, time, { endTime: editEndTimeInput })
                    : null;
                  return (
                    <div className="space-y-4">
                      <div className="text-sm text-muted-foreground">
                        {classItem?.name} · {day} · {time} slot
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-end-time">End time</Label>
                        <Input
                          id="edit-end-time"
                          type="time"
                          step={900}
                          value={editEndTimeInput}
                          onChange={(event) =>
                            setEditEndTimeInput(event.target.value)
                          }
                        />
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {preview
                          ? `${preview.start}–${preview.end} (45 min)`
                          : "Default time (derived from the grid)"}
                      </div>
                      <DialogFooter className="gap-2 sm:justify-between">
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={isSavingEndTime}
                          onClick={() => void handleSaveEndTime(null)}
                        >
                          Use default time
                        </Button>
                        <Button
                          type="button"
                          disabled={isSavingEndTime || !editEndTimeInput}
                          onClick={() => void handleSaveEndTime(editEndTimeInput)}
                        >
                          {isSavingEndTime ? "Saving..." : "Save"}
                        </Button>
                      </DialogFooter>
                    </div>
                  );
                })()}
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="calendar" className="mt-0">
          <TagOpenerProvider value={taskTagOpener}>
          <TeacherCalendar
            events={calendarEvents}
            onEventsChange={setCalendarEvents}
            classes={classes}
            students={students}
            slots={scheduleSlotList}
            attendanceRecords={attendanceRecords}
            onAttendanceRecordsChange={setAttendanceRecords}
            examSittings={examSittingsForCalendar}
            onViewAssessment={(assessmentId) => {
              setSection("assessments");
              setSelectedAssessmentId(assessmentId);
            }}
            lessonRateByClassId={lessonRateByClassId}
          />
          </TagOpenerProvider>
        </TabsContent>

        <TabsContent value="classes" className="mt-0">
          {selectedClassId ? (
            (() => {
              const classItem = classes.find(
                (item) => item.id === selectedClassId,
              );
              if (!classItem) {
                return null;
              }
              const scheduledSlots = Object.entries(schedule)
                .filter(
                  (entry): entry is [string, ScheduleSlotValue] =>
                    entry[1]?.classId === selectedClassId,
                )
                .map(([slotId, value]) => ({
                  ...parseSlotId(slotId),
                  isTwoHour: value.isTwoHour,
                  endTime: value.endTime,
                }));
              const enrolledStudents = students.filter(
                (student) =>
                  !student.withdrawnAt &&
                  student.assignedClassIds.includes(selectedClassId),
              );
              const assignedQuizzes = initialQuizzes.filter((quiz) =>
                quiz.assignedClasses.some((c) => c.id === selectedClassId),
              );
              const assignedAssessments = assessments.filter(
                (assessment) => assessment.class_id === selectedClassId,
              );
              const assignedHomework = homework.filter(
                (item) => item.class_id === selectedClassId,
              );
              return (
                <TeacherClassDetail
                  classItem={classItem}
                  scheduledSlots={scheduledSlots}
                  enrolledStudents={enrolledStudents}
                  allStudents={students.filter(
                    (student) => !student.withdrawnAt,
                  )}
                  assignedQuizzes={assignedQuizzes}
                  assignedAssessments={assignedAssessments}
                  assignedHomework={assignedHomework}
                  onHomeworkChange={setHomework}
                  isSavingClass={isSavingClass}
                  isMutatingEnrollment={isMutatingEnrollment}
                  onBack={() => setSelectedClassId(null)}
                  onEdit={() => openEditClassDialog(classItem.id)}
                  onArchive={() => void handleArchiveClass(classItem.id)}
                  onRestore={() => void handleRestoreClass(classItem.id)}
                  onDelete={() => void handleDeleteClass(classItem.id)}
                  onViewStudent={(studentId) => {
                    setSection("students");
                    setSelectedStudentId(studentId);
                  }}
                  onGoToQuizzes={() => setSection("quizzes")}
                  onGoToAssessments={(assessmentId) => {
                    setSection("assessments");
                    setSelectedAssessmentId(assessmentId ?? null);
                  }}
                  onEnrollStudent={(studentId) =>
                    void handleEnrollStudent(studentId, classItem.id)
                  }
                  onUnenrollStudent={(studentId) =>
                    void handleUnenrollStudent(studentId, classItem.id)
                  }
                />
              );
            })()
          ) : (
            <>
          <div className="rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="text-sm font-semibold">
                Classes{" "}
                <span className="font-normal text-muted-foreground">
                  ·{" "}
                  {
                    classes.filter(
                      (item) => showArchivedClasses || !item.archivedAt,
                    ).length
                  }
                </span>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox
                    checked={showArchivedClasses}
                    onCheckedChange={(checked) =>
                      setShowArchivedClasses(checked === true)
                    }
                  />
                  Show archived
                </label>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setIsCreateClassOpen(true)}
                >
                  <PlusIcon className="mr-1 h-3.5 w-3.5" /> Add class
                </Button>
              </div>
            </div>
            {classes.filter(
              (item) => showArchivedClasses || !item.archivedAt,
            ).length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                No classes yet. Add one above.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Class</TableHead>
                    <TableHead>Hours / week</TableHead>
                    <TableHead>Scheduled</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classes
                    .filter((item) => showArchivedClasses || !item.archivedAt)
                    .map((item) => (
                      <TableRow
                        key={item.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedClassId(item.id)}
                      >
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span
                              className={
                                "inline-block size-2.5 shrink-0 rounded-full border " +
                                item.color
                              }
                              aria-hidden="true"
                            />
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium">{item.name}</span>
                                {item.billingType === "per_lesson" && (
                                  <Badge variant="outline" className="text-[10px]">
                                    Per lesson · {formatEuro(item.lessonRate ?? 0)}
                                  </Badge>
                                )}
                              </div>
                              {item.grade && (
                                <p className="text-xs text-muted-foreground">
                                  {CLASS_GRADE_LABELS[item.grade] ?? item.grade}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {item.hoursPerWeek}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {placedHours(item)} of{" "}
                          {item.hoursPerWeek} slots
                        </TableCell>
                        <TableCell>
                          {item.archivedAt ? (
                            <Badge variant="secondary">Archived</Badge>
                          ) : (
                            <Badge variant="outline">Active</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                openEditClassDialog(item.id);
                              }}
                            >
                              <PencilIcon className="mr-1 h-3.5 w-3.5" /> Edit
                            </Button>
                            {item.archivedAt ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleRestoreClass(item.id);
                                }}
                              >
                                <RotateCcwIcon className="mr-1 h-3.5 w-3.5" />{" "}
                                Restore
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleArchiveClass(item.id);
                                }}
                              >
                                <ArchiveIcon className="mr-1 h-3.5 w-3.5" />{" "}
                                Archive
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleDeleteClass(item.id);
                              }}
                            >
                              <Trash2Icon className="mr-1 h-3.5 w-3.5" />{" "}
                              Delete
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            )}
          </div>
            </>
          )}

          <Dialog
            open={isCreateClassOpen}
            onOpenChange={(open) => {
              setIsCreateClassOpen(open);
              if (!open) {
                resetClassForm();
              }
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add class</DialogTitle>
              </DialogHeader>
              <form className="space-y-3" onSubmit={handleCreateClass}>
                <div className="space-y-2">
                  <Label htmlFor="class-name">Class name</Label>
                  <Input
                    id="class-name"
                    value={classFormName}
                    onChange={(event) => setClassFormName(event.target.value)}
                    placeholder="e.g. Algebra II"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="hours-per-week">Hours per week</Label>
                  <Input
                    id="hours-per-week"
                    type="number"
                    min={1}
                    max={40}
                    value={classFormHours}
                    onChange={(event) => setClassFormHours(event.target.value)}
                    placeholder="e.g. 3"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="class-grade">Grade (optional)</Label>
                  <select
                    id="class-grade"
                    value={classFormGrade}
                    onChange={(event) => setClassFormGrade(event.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Not set</option>
                    {CLASS_GRADES.map((grade) => (
                      <option key={grade.code} value={grade.code}>
                        {grade.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="class-start-date">
                      Start date (optional)
                    </Label>
                    <Input
                      id="class-start-date"
                      type="date"
                      value={classFormStartDate}
                      onChange={(event) =>
                        setClassFormStartDate(event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="class-finish-date">
                      Finish date (optional)
                    </Label>
                    <Input
                      id="class-finish-date"
                      type="date"
                      value={classFormFinishDate}
                      onChange={(event) =>
                        setClassFormFinishDate(event.target.value)
                      }
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Billing</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        classFormBillingType === "monthly" ? "default" : "outline"
                      }
                      onClick={() => setClassFormBillingType("monthly")}
                    >
                      Monthly tuition
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        classFormBillingType === "per_lesson"
                          ? "default"
                          : "outline"
                      }
                      onClick={() => setClassFormBillingType("per_lesson")}
                    >
                      Per lesson
                    </Button>
                  </div>
                  {classFormBillingType === "per_lesson" && (
                    <>
                      <Input
                        id="class-lesson-rate"
                        type="number"
                        min={0.01}
                        step="0.01"
                        placeholder="Rate per lesson (€)"
                        value={classFormLessonRate}
                        onChange={(event) =>
                          setClassFormLessonRate(event.target.value)
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Charged automatically each time you mark this lesson
                        Present or Late. A no-show marked Absent isn&apos;t
                        charged, and a cancelled lesson never gets marked at
                        all. For a 2-hour lesson enter the whole lesson&apos;s
                        price — marking 1+1 charges half. Students billed only
                        per lesson should have their monthly tuition left
                        blank.
                      </p>
                    </>
                  )}
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSavingClass}
                >
                  {isSavingClass ? "Creating..." : "Create class"}
                </Button>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog
            open={editClassId !== null}
            onOpenChange={(open) => !open && closeEditClassDialog()}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Edit class</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="edit-class-name">Class name</Label>
                  <Input
                    id="edit-class-name"
                    value={classFormName}
                    onChange={(event) => setClassFormName(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-hours-per-week">Hours per week</Label>
                  <Input
                    id="edit-hours-per-week"
                    type="number"
                    min={1}
                    max={40}
                    value={classFormHours}
                    onChange={(event) => setClassFormHours(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-class-grade">Grade (optional)</Label>
                  <select
                    id="edit-class-grade"
                    value={classFormGrade}
                    onChange={(event) => setClassFormGrade(event.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Not set</option>
                    {CLASS_GRADES.map((grade) => (
                      <option key={grade.code} value={grade.code}>
                        {grade.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="edit-class-start-date">
                      Start date (optional)
                    </Label>
                    <Input
                      id="edit-class-start-date"
                      type="date"
                      value={classFormStartDate}
                      onChange={(event) =>
                        setClassFormStartDate(event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-class-finish-date">
                      Finish date (optional)
                    </Label>
                    <Input
                      id="edit-class-finish-date"
                      type="date"
                      value={classFormFinishDate}
                      onChange={(event) =>
                        setClassFormFinishDate(event.target.value)
                      }
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Billing</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        classFormBillingType === "monthly" ? "default" : "outline"
                      }
                      onClick={() => setClassFormBillingType("monthly")}
                    >
                      Monthly tuition
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        classFormBillingType === "per_lesson"
                          ? "default"
                          : "outline"
                      }
                      onClick={() => setClassFormBillingType("per_lesson")}
                    >
                      Per lesson
                    </Button>
                  </div>
                  {classFormBillingType === "per_lesson" && (
                    <>
                      <Input
                        id="edit-class-lesson-rate"
                        type="number"
                        min={0.01}
                        step="0.01"
                        placeholder="Rate per lesson (€)"
                        value={classFormLessonRate}
                        onChange={(event) =>
                          setClassFormLessonRate(event.target.value)
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Charged automatically each time you mark this lesson
                        Present or Late. A no-show marked Absent isn&apos;t
                        charged, and a cancelled lesson never gets marked at
                        all. For a 2-hour lesson enter the whole lesson&apos;s
                        price — marking 1+1 charges half. Changing this rate
                        only affects lessons marked from now on. Students
                        billed only per lesson should have their monthly
                        tuition left blank.
                      </p>
                    </>
                  )}
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  onClick={handleSaveEditClass}
                  disabled={isSavingClass}
                >
                  {isSavingClass ? "Saving..." : "Save"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="students" className="mt-0">
          {selectedStudentId ? (
            <div className="animate-in fade-in slide-in-from-right-8 duration-300">
              {(() => {
                const student = students.find(
                  (item) => item.id === selectedStudentId,
                );
                if (!student) {
                  return null;
                }
                return (
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between gap-4">
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          {student.firstName} {student.lastName}
                          {student.withdrawnAt ? (
                            <Badge variant="destructive">Withdrawn</Badge>
                          ) : null}
                        </CardTitle>
                        <div className="text-sm text-muted-foreground">
                          Grade {student.gradeLevel || "N/A"} •{" "}
                          {student.email || "No email"}
                          {student.phone ? ` • ${student.phone}` : ""}
                        </div>
                        <div
                          className="mt-1 flex cursor-help items-center gap-1 text-xs text-muted-foreground"
                          title="Updating an email: 1) Click Edit and change the email address (student or parent). 2) If they'd already registered with the old one, click Reset account below to sign them out and let them register again with the new address. Grades, attendance, and billing are never affected."
                        >
                          <InfoIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>How to update an email</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          onClick={() => openEditStudentDialog(student.id)}
                        >
                          <PencilIcon className="mr-1 h-3.5 w-3.5" /> Edit
                        </Button>
                        {student.withdrawnAt ? (
                          <Button
                            variant="outline"
                            onClick={() => handleRestoreStudent(student.id)}
                          >
                            Restore
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            onClick={() => handleWithdrawStudent(student.id)}
                          >
                            Withdraw
                          </Button>
                        )}
                        {student.hasAccount ? (
                          <Button
                            variant="outline"
                            aria-label={`Reset ${student.firstName} ${student.lastName}'s account`}
                            onClick={() =>
                              handleResetStudentAccount(student.id)
                            }
                          >
                            Reset account
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          onClick={() => setSelectedStudentId(null)}
                        >
                          Back to students
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
                      <div className="space-y-4">
                        <div className="rounded-lg border p-4">
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            Parents
                          </div>
                          <div className="mt-3 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm font-medium">
                                  {student.parentName || "Not set"}
                                  <ParentNameGap
                                    first={student.parentFirstName}
                                    last={student.parentLastName}
                                  />
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {student.parentEmail || "No email"} •{" "}
                                  {student.parentPhone || "No phone"}
                                </div>
                              </div>
                              {student.parentHasAccount ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Reset ${student.parentName || "parent"}'s account`}
                                  onClick={() =>
                                    handleResetParentAccount(
                                      student.id,
                                      "primary",
                                    )
                                  }
                                >
                                  Reset account
                                </Button>
                              ) : null}
                            </div>
                            {student.parentTwoName ||
                            student.parentTwoEmail ||
                            student.parentTwoPhone ? (
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="text-sm font-medium">
                                    {student.parentTwoName || "Second parent"}
                                  </div>
                                  <div className="text-xs text-muted-foreground">
                                    {student.parentTwoEmail || "No email"} •{" "}
                                    {student.parentTwoPhone || "No phone"}
                                  </div>
                                </div>
                                {student.parentTwoHasAccount ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    aria-label={`Reset ${student.parentTwoName || "second parent"}'s account`}
                                    onClick={() =>
                                      handleResetParentAccount(
                                        student.id,
                                        "secondary",
                                      )
                                    }
                                  >
                                    Reset account
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="rounded-lg border p-4">
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            Tuition
                          </div>
                          <div className="mt-3 text-sm font-medium">
                            {student.tuitionAmount
                              ? formatEuro(Number(student.tuitionAmount))
                              : "No amount"}
                          </div>
                          {studentTuitionStatus(student) && (
                            <div className="text-xs text-muted-foreground">
                              Status:{" "}
                              {TUITION_STATUS_LABELS_EN[studentTuitionStatus(student)!]}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="space-y-4">
                        <div className="rounded-lg border p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs uppercase tracking-wide text-muted-foreground">
                              Assigned classes
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setManageStudentClassesId(student.id)
                              }
                            >
                              Manage classes
                            </Button>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {(() => {
                              const activeAssignedIds =
                                student.assignedClassIds.filter(
                                  (classId) =>
                                    !classes.find(
                                      (item) => item.id === classId,
                                    )?.archivedAt,
                                );
                              const archivedAssignedIds =
                                student.assignedClassIds.filter(
                                  (classId) =>
                                    classes.find(
                                      (item) => item.id === classId,
                                    )?.archivedAt,
                                );
                              if (student.assignedClassIds.length === 0) {
                                return (
                                  <span className="text-xs text-muted-foreground">
                                    No assigned classes
                                  </span>
                                );
                              }
                              return (
                                <>
                                  {activeAssignedIds.length === 0 &&
                                  !showArchivedStudentClasses ? (
                                    <span className="text-xs text-muted-foreground">
                                      No active classes
                                    </span>
                                  ) : (
                                    activeAssignedIds.map((classId) => {
                                      const className =
                                        classes.find(
                                          (item) => item.id === classId,
                                        )?.name ?? "Unknown class";
                                      return (
                                        <Badge
                                          key={classId}
                                          variant="outline"
                                        >
                                          {className}
                                        </Badge>
                                      );
                                    })
                                  )}
                                  {archivedAssignedIds.length > 0 ? (
                                    showArchivedStudentClasses ? (
                                      archivedAssignedIds.map((classId) => {
                                        const className =
                                          classes.find(
                                            (item) => item.id === classId,
                                          )?.name ?? "Unknown class";
                                        return (
                                          <Badge
                                            key={classId}
                                            variant="secondary"
                                          >
                                            {className}
                                          </Badge>
                                        );
                                      })
                                    ) : (
                                      <button
                                        type="button"
                                        className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                                        onClick={() =>
                                          setShowArchivedStudentClasses(true)
                                        }
                                      >
                                        +{archivedAssignedIds.length} archived
                                      </button>
                                    )
                                  ) : null}
                                </>
                              );
                            })()}
                          </div>
                        </div>

                        <div className="rounded-lg border p-4">
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            Tuition status
                          </div>
                          <div className="mt-3">
                            {studentTuitionStatus(student) ? (
                              <Badge variant="secondary">
                                {TUITION_STATUS_LABELS_EN[studentTuitionStatus(student)!]}
                              </Badge>
                            ) : (
                              <span className="text-sm text-muted-foreground">
                                See the Billing tab
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="rounded-lg border p-4">
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            Attendance
                          </div>
                          <div className="mt-3 space-y-2 text-xs">
                            {attendanceRecords.filter(
                              (record) => record.studentId === student.id,
                            ).length === 0 ? (
                              <div className="text-muted-foreground">
                                No attendance records yet.
                              </div>
                            ) : (
                              <div className="divide-y rounded-md border">
                                {attendanceRecords
                                  .filter(
                                    (record) => record.studentId === student.id,
                                  )
                                  .slice(0, 10)
                                  .map((record) => {
                                    const className =
                                      classes.find(
                                        (item) => item.id === record.classId,
                                      )?.name ?? record.className;
                                    return (
                                      <div
                                        key={`${record.studentId}-${record.classId}-${record.attendanceDate}`}
                                        className="flex items-center justify-between px-3 py-2"
                                      >
                                        <div>
                                          <div className="font-medium">
                                            {className}
                                          </div>
                                          <div className="text-muted-foreground">
                                            {record.attendanceDate}
                                          </div>
                                        </div>
                                        <Badge variant="outline">
                                          {record.status}
                                        </Badge>
                                      </div>
                                    );
                                  })}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="rounded-lg border p-4">
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            Assessment history
                          </div>
                          <div className="mt-3 space-y-2 text-xs">
                            {(() => {
                              const studentAssessmentAssignments =
                                assessmentAssignments
                                  .filter(
                                    (assignment) =>
                                      assignment.student_id === student.id,
                                  )
                                  .sort((a, b) =>
                                    b.created_at.localeCompare(a.created_at),
                                  );
                              if (studentAssessmentAssignments.length === 0) {
                                return (
                                  <div className="text-muted-foreground">
                                    No assessments yet.
                                  </div>
                                );
                              }
                              return (
                                <div className="divide-y rounded-md border">
                                  {studentAssessmentAssignments
                                    .slice(0, 10)
                                    .map((assignment) => {
                                      const assessment = assessments.find(
                                        (a) => a.id === assignment.assessment_id,
                                      );
                                      return (
                                        <div
                                          key={assignment.id}
                                          className="flex items-center justify-between gap-2 px-3 py-2"
                                        >
                                          <div>
                                            <div className="font-medium">
                                              {assessment?.title ??
                                                "Deleted assessment"}
                                            </div>
                                            {assignment.status === "marked" ? (
                                              <div className="text-muted-foreground">
                                                {assignment.score}/
                                                {assessment?.max_score ?? "?"}
                                              </div>
                                            ) : null}
                                          </div>
                                          <AssessmentStatusBadge
                                            status={assignment.status}
                                            isLate={assignment.isLate}
                                          />
                                        </div>
                                      );
                                    })}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}
            </div>
          ) : (
            <div className="space-y-4">
              <Dialog open={isAddStudentOpen} onOpenChange={setIsAddStudentOpen}>
                <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>Add student</DialogTitle>
                  </DialogHeader>
                  <form className="space-y-4" onSubmit={handleAddStudent}>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="student-first-name">First name</Label>
                        <Input
                          id="student-first-name"
                          value={studentForm.firstName}
                          onChange={(event) =>
                            handleStudentChange("firstName", event.target.value)
                          }
                          placeholder="e.g. Maya"
                          className={
                            studentFormErrors.firstName
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="student-last-name">Last name</Label>
                        <Input
                          id="student-last-name"
                          value={studentForm.lastName}
                          onChange={(event) =>
                            handleStudentChange("lastName", event.target.value)
                          }
                          placeholder="e.g. Carter"
                          className={
                            studentFormErrors.lastName
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="student-grade">Grade</Label>
                        <select
                          id="student-grade"
                          value={studentForm.gradeLevel}
                          onChange={(event) =>
                            handleStudentChange(
                              "gradeLevel",
                              event.target.value,
                            )
                          }
                          className={`h-10 w-full rounded-md border bg-background px-3 text-sm ${
                            studentFormErrors.gradeLevel
                              ? "border-red-500 focus-visible:ring-red-500"
                              : "border-input"
                          }`}
                        >
                          <option value="">Select grade</option>
                          <option value="7">7th grade</option>
                          <option value="8">8th grade</option>
                          <option value="9">9th grade</option>
                          <option value="10">10th grade</option>
                          <option value="11">11th grade</option>
                          <option value="12">12th grade</option>
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="student-email">Email</Label>
                        <Input
                          id="student-email"
                          type="email"
                          value={studentForm.email}
                          onChange={(event) =>
                            handleStudentChange("email", event.target.value)
                          }
                          placeholder="student@email.com"
                          className={
                            studentFormErrors.email
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                        <p className="text-xs text-muted-foreground">
                          Doesn&apos;t need to be a real inbox — it&apos;s just their login. Update it anytime.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="student-phone">
                          Phone <span className="text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="student-phone"
                          type="tel"
                          value={studentForm.phone}
                          onChange={(event) =>
                            handleStudentChange("phone", event.target.value)
                          }
                          placeholder="(555) 123-4567"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border p-4 space-y-4">
                      <div className="text-sm font-medium">Family</div>
                      <RadioGroup
                        value={studentForm.familyMode}
                        onValueChange={(value) =>
                          handleStudentChange(
                            "familyMode",
                            value as "new" | "existing",
                          )
                        }
                        className="flex gap-4"
                      >
                        <label className="flex items-center gap-2 text-sm">
                          <RadioGroupItem id="family-mode-new" value="new" />
                          New family
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <RadioGroupItem
                            id="family-mode-existing"
                            value="existing"
                          />
                          Existing family
                        </label>
                      </RadioGroup>

                      {studentForm.familyMode === "existing" ? (
                        <div className="space-y-2">
                          <Label htmlFor="existing-family">
                            Select family
                          </Label>
                          <select
                            id="existing-family"
                            value={studentForm.familyId}
                            onChange={(event) =>
                              handleStudentChange(
                                "familyId",
                                event.target.value,
                              )
                            }
                            className={`h-10 w-full rounded-md border bg-background px-3 text-sm ${
                              studentFormErrors.familyId
                                ? "border-red-500 focus-visible:ring-red-500"
                                : "border-input"
                            }`}
                          >
                            <option value="">Select a family</option>
                            {families.map((family) => (
                              <option key={family.id} value={family.id}>
                                {family.parentNames.join(" & ") ||
                                  "Unnamed parent"}{" "}
                                — {family.studentNames.join(", ")}
                              </option>
                            ))}
                          </select>
                          {families.length === 0 ? (
                            <p className="text-xs text-muted-foreground">
                              No existing families yet - create a student with
                              &quot;New family&quot; first.
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div>
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="parent-first-name">Parent first name</Label>
                          <Input
                            id="parent-first-name"
                            value={studentForm.parentFirstName}
                            onChange={(event) =>
                              handleStudentChange(
                                "parentFirstName",
                                event.target.value,
                              )
                            }
                            placeholder="e.g. Jordan"
                            className={
                              studentFormErrors.parentFirstName
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="parent-last-name">Parent last name</Label>
                          <Input
                            id="parent-last-name"
                            value={studentForm.parentLastName}
                            onChange={(event) =>
                              handleStudentChange(
                                "parentLastName",
                                event.target.value,
                              )
                            }
                            placeholder="e.g. Carter"
                            className={
                              studentFormErrors.parentLastName
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="parent-email">Parent email</Label>
                          <Input
                            id="parent-email"
                            type="email"
                            value={studentForm.parentEmail}
                            onChange={(event) =>
                              handleStudentChange(
                                "parentEmail",
                                event.target.value,
                              )
                            }
                            placeholder="parent@email.com"
                            className={
                              studentFormErrors.parentEmail
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                          <p className="text-xs text-muted-foreground">
                            Doesn&apos;t need to be a real inbox — it&apos;s just their login. Update it anytime.
                          </p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="parent-phone">Parent phone</Label>
                          <Input
                            id="parent-phone"
                            value={studentForm.parentPhone}
                            onChange={(event) =>
                              handleStudentChange(
                                "parentPhone",
                                event.target.value,
                              )
                            }
                            placeholder="(555) 654-1234"
                            className={
                              studentFormErrors.parentPhone
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                      </div>
                      {showSecondParent ? (
                        <div className="mt-4 border-t pt-4">
                          <div className="text-sm font-medium">
                            Second parent
                          </div>
                          <div className="mt-3 grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <Label htmlFor="parent-two-first-name">First name</Label>
                              <Input
                                id="parent-two-first-name"
                                value={studentForm.parentTwoFirstName}
                                onChange={(event) =>
                                  handleStudentChange(
                                    "parentTwoFirstName",
                                    event.target.value,
                                  )
                                }
                                placeholder="e.g. Jamie"
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="parent-two-last-name">Last name</Label>
                              <Input
                                id="parent-two-last-name"
                                value={studentForm.parentTwoLastName}
                                onChange={(event) =>
                                  handleStudentChange(
                                    "parentTwoLastName",
                                    event.target.value,
                                  )
                                }
                                placeholder="e.g. Carter"
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="parent-two-email">Email</Label>
                              <Input
                                id="parent-two-email"
                                type="email"
                                value={studentForm.parentTwoEmail}
                                onChange={(event) =>
                                  handleStudentChange(
                                    "parentTwoEmail",
                                    event.target.value,
                                  )
                                }
                                placeholder="parent2@email.com"
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="parent-two-phone">Phone</Label>
                              <Input
                                id="parent-two-phone"
                                value={studentForm.parentTwoPhone}
                                onChange={(event) =>
                                  handleStudentChange(
                                    "parentTwoPhone",
                                    event.target.value,
                                  )
                                }
                                placeholder="(555) 777-1212"
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        className="mt-4"
                        onClick={() => setShowSecondParent((prev) => !prev)}
                      >
                        {showSecondParent ? "Remove" : "Add"} second parent
                      </Button>
                      <div className="mt-4 space-y-2">
                        <p className="text-sm font-medium">
                          Family address (for receipts)
                        </p>
                        <AddressFields
                          idPrefix="family-address"
                          value={newFamilyAddress}
                          onChange={setNewFamilyAddress}
                        />
                        <p className="text-xs text-muted-foreground">
                          Every receipt must show the customer&apos;s address.
                          Optional here - you&apos;ll be asked for it when issuing a
                          receipt.
                        </p>
                      </div>
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border p-4">
                      <div className="text-sm font-medium">Tuition</div>
                      <div className="mt-3 space-y-2">
                        <Label htmlFor="tuition-amount">
                          Monthly tuition (€)
                        </Label>
                        <Input
                          id="tuition-amount"
                          type="number"
                          min={0}
                          value={studentForm.tuitionAmount}
                          onChange={(event) =>
                            handleStudentChange(
                              "tuitionAmount",
                              event.target.value,
                            )
                          }
                          placeholder="e.g. 120"
                        />
                        <p className="text-xs text-muted-foreground">
                          Added to this family&apos;s monthly charge in the
                          Billing tab.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="text-sm font-medium">
                        Assigned classes
                      </div>
                      <div className="grid gap-3">
                        {activeClasses.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Create classes in the Classes tab first.
                          </p>
                        ) : (
                          activeClasses.map((classItem) => (
                            <label
                              key={classItem.id}
                              className="flex items-center gap-3 rounded-md border p-3 text-sm"
                            >
                              <Checkbox
                                checked={studentForm.assignedClassIds.includes(
                                  classItem.id,
                                )}
                                onCheckedChange={() =>
                                  handleToggleStudentClass(classItem.id)
                                }
                              />
                              <span className="flex-1">{classItem.name}</span>
                            </label>
                          ))
                        )}
                      </div>
                    </div>

                    <Button type="submit" className="w-full">
                      Create student
                    </Button>
                  </form>
                </DialogContent>
              </Dialog>

              <div className="rounded-lg border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="text-sm font-semibold">
                      Students{" "}
                      <span className="font-normal text-muted-foreground">
                        · {visibleStudents.length}
                      </span>
                    </div>
                    <div className="relative">
                      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={studentQuery}
                        onChange={(event) =>
                          setStudentQuery(event.target.value)
                        }
                        placeholder="Search students…"
                        className="h-8 w-48 pl-8 text-sm md:w-64"
                        aria-label="Search students"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Checkbox
                        checked={showWithdrawn}
                        onCheckedChange={(checked) =>
                          setShowWithdrawn(checked === true)
                        }
                      />
                      Show withdrawn
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setIsAddStudentOpen(true)}
                    >
                      <PlusIcon className="mr-1 h-3.5 w-3.5" /> Add student
                    </Button>
                  </div>
                </div>
                {visibleStudents.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {studentQuery.trim()
                      ? "No students match your search."
                      : "No students yet. Add one above."}
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Student</TableHead>
                        <TableHead>Grade</TableHead>
                        <TableHead>Parent</TableHead>
                        <TableHead>Classes</TableHead>
                        <TableHead>Tuition</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleStudents.map((student) => (
                        <TableRow
                          key={student.id}
                          className="cursor-pointer"
                          onClick={() => setSelectedStudentId(student.id)}
                        >
                          <TableCell>
                            <div className="flex items-center gap-2 font-medium">
                              {student.firstName} {student.lastName}
                              {student.withdrawnAt ? (
                                <Badge variant="destructive">Withdrawn</Badge>
                              ) : null}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {student.email || "No email"}
                              {student.phone ? ` • ${student.phone}` : ""}
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {student.gradeLevel || "N/A"}
                          </TableCell>
                          <TableCell>
                            <div>
                              {student.parentName || "Not set"}
                              <ParentNameGap
                                first={student.parentFirstName}
                                last={student.parentLastName}
                              />
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {student.parentPhone || "No phone"}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <div className="flex max-w-56 flex-wrap gap-1">
                              {student.assignedClassIds.length === 0 ? (
                                <span className="text-xs text-muted-foreground">
                                  None
                                </span>
                              ) : (
                                student.assignedClassIds.map((classId) => {
                                  const className =
                                    classes.find(
                                      (item) => item.id === classId,
                                    )?.name ?? "Unknown class";
                                  return (
                                    <Badge key={classId} variant="outline">
                                      {className}
                                    </Badge>
                                  );
                                })
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div>
                              {student.tuitionAmount
                                ? formatEuro(Number(student.tuitionAmount))
                                : "—"}
                            </div>
                            {studentTuitionStatus(student) && (
                              <div className="text-xs text-muted-foreground">
                                {TUITION_STATUS_LABELS_EN[studentTuitionStatus(student)!]}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {student.withdrawnAt ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleRestoreStudent(student.id);
                                }}
                              >
                                Restore
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleWithdrawStudent(student.id);
                                }}
                              >
                                Withdraw
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          )}

          <Dialog
                open={editStudentId !== null}
                onOpenChange={(open) => !open && closeEditStudentDialog()}
              >
                <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>Edit student</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="edit-student-first-name">
                          First name
                        </Label>
                        <Input
                          id="edit-student-first-name"
                          value={editStudentForm.firstName}
                          onChange={(event) =>
                            handleEditStudentChange(
                              "firstName",
                              event.target.value,
                            )
                          }
                          className={
                            editStudentFormErrors.firstName
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-student-last-name">
                          Last name
                        </Label>
                        <Input
                          id="edit-student-last-name"
                          value={editStudentForm.lastName}
                          onChange={(event) =>
                            handleEditStudentChange(
                              "lastName",
                              event.target.value,
                            )
                          }
                          className={
                            editStudentFormErrors.lastName
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-student-grade">Grade</Label>
                        <select
                          id="edit-student-grade"
                          value={editStudentForm.gradeLevel}
                          onChange={(event) =>
                            handleEditStudentChange(
                              "gradeLevel",
                              event.target.value,
                            )
                          }
                          className={`h-10 w-full rounded-md border bg-background px-3 text-sm ${
                            editStudentFormErrors.gradeLevel
                              ? "border-red-500 focus-visible:ring-red-500"
                              : "border-input"
                          }`}
                        >
                          <option value="">Select grade</option>
                          <option value="7">7th grade</option>
                          <option value="8">8th grade</option>
                          <option value="9">9th grade</option>
                          <option value="10">10th grade</option>
                          <option value="11">11th grade</option>
                          <option value="12">12th grade</option>
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-student-email">Email</Label>
                        <Input
                          id="edit-student-email"
                          type="email"
                          value={editStudentForm.email}
                          onChange={(event) =>
                            handleEditStudentChange(
                              "email",
                              event.target.value,
                            )
                          }
                          className={
                            editStudentFormErrors.email
                              ? "border-red-500 focus-visible:ring-red-500"
                              : ""
                          }
                        />
                        <p className="text-xs text-muted-foreground">
                          Doesn&apos;t need to be a real inbox — it&apos;s just their login. If they already have an account, reset it after changing this so they can register with the new address.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-student-phone">
                          Phone <span className="text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="edit-student-phone"
                          type="tel"
                          value={editStudentForm.phone}
                          onChange={(event) =>
                            handleEditStudentChange("phone", event.target.value)
                          }
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border p-4 space-y-4">
                      <div className="text-sm font-medium">Parent</div>
                      {(() => {
                        const editingStudent = students.find(
                          (item) => item.id === editStudentId,
                        );
                        const siblingCount = editingStudent
                          ? (
                              families.find(
                                (family) =>
                                  family.id === editingStudent.familyId,
                              )?.studentNames.length ?? 1
                            ) - 1
                          : 0;
                        return siblingCount > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Shared with {siblingCount} other{" "}
                            {siblingCount === 1 ? "sibling" : "siblings"} in
                            this family — editing here updates it for them
                            too.
                          </p>
                        ) : null;
                      })()}
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="edit-parent-first-name">Parent first name</Label>
                          <Input
                            id="edit-parent-first-name"
                            value={editStudentForm.parentFirstName}
                            onChange={(event) =>
                              handleEditStudentChange(
                                "parentFirstName",
                                event.target.value,
                              )
                            }
                            className={
                              editStudentFormErrors.parentFirstName
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-parent-last-name">Parent last name</Label>
                          <Input
                            id="edit-parent-last-name"
                            value={editStudentForm.parentLastName}
                            onChange={(event) =>
                              handleEditStudentChange(
                                "parentLastName",
                                event.target.value,
                              )
                            }
                            className={
                              editStudentFormErrors.parentLastName
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-parent-email">
                            Parent email
                          </Label>
                          <Input
                            id="edit-parent-email"
                            type="email"
                            value={editStudentForm.parentEmail}
                            onChange={(event) =>
                              handleEditStudentChange(
                                "parentEmail",
                                event.target.value,
                              )
                            }
                            className={
                              editStudentFormErrors.parentEmail
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                          <p className="text-xs text-muted-foreground">
                            Doesn&apos;t need to be a real inbox — it&apos;s just their login. If they already have an account, reset it after changing this so they can register with the new address.
                          </p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-parent-phone">
                            Parent phone
                          </Label>
                          <Input
                            id="edit-parent-phone"
                            value={editStudentForm.parentPhone}
                            onChange={(event) =>
                              handleEditStudentChange(
                                "parentPhone",
                                event.target.value,
                              )
                            }
                            className={
                              editStudentFormErrors.parentPhone
                                ? "border-red-500 focus-visible:ring-red-500"
                                : ""
                            }
                          />
                        </div>
                      </div>
                      {showEditSecondParent ? (
                        <div className="mt-4 border-t pt-4">
                          <div className="text-sm font-medium">
                            Second parent
                          </div>
                          <div className="mt-3 grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <Label htmlFor="edit-parent-two-first-name">First name</Label>
                              <Input
                                id="edit-parent-two-first-name"
                                value={editStudentForm.parentTwoFirstName}
                                onChange={(event) =>
                                  handleEditStudentChange(
                                    "parentTwoFirstName",
                                    event.target.value,
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="edit-parent-two-last-name">Last name</Label>
                              <Input
                                id="edit-parent-two-last-name"
                                value={editStudentForm.parentTwoLastName}
                                onChange={(event) =>
                                  handleEditStudentChange(
                                    "parentTwoLastName",
                                    event.target.value,
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="edit-parent-two-email">
                                Email
                              </Label>
                              <Input
                                id="edit-parent-two-email"
                                type="email"
                                value={editStudentForm.parentTwoEmail}
                                onChange={(event) =>
                                  handleEditStudentChange(
                                    "parentTwoEmail",
                                    event.target.value,
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="edit-parent-two-phone">
                                Phone
                              </Label>
                              <Input
                                id="edit-parent-two-phone"
                                value={editStudentForm.parentTwoPhone}
                                onChange={(event) =>
                                  handleEditStudentChange(
                                    "parentTwoPhone",
                                    event.target.value,
                                  )
                                }
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        className="mt-4"
                        onClick={() =>
                          setShowEditSecondParent((prev) => !prev)
                        }
                      >
                        {showEditSecondParent ? "Remove" : "Add"} second
                        parent
                      </Button>
                      <div className="mt-4 space-y-2">
                        <p className="text-sm font-medium">
                          Family address (for receipts)
                        </p>
                        <AddressFields
                          idPrefix="edit-family-address"
                          value={editFamilyAddress.value}
                          onChange={(value) =>
                            setEditFamilyAddress({ value, legacy: editFamilyAddress.legacy, dirty: true })
                          }
                          legacyText={editFamilyAddress.dirty ? null : editFamilyAddress.legacy}
                          onConfirmLegacy={() =>
                            setEditFamilyAddress((prev) => ({ ...prev, dirty: true }))
                          }
                        />
                        <p className="text-xs text-muted-foreground">
                          Shared by every child in the family and printed on every
                          receipt. Optional here - you&apos;ll be asked for it when
                          issuing a receipt.
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border p-4">
                      <div className="text-sm font-medium">Tuition</div>
                      <div className="mt-3 space-y-2">
                        <Label htmlFor="edit-tuition-amount">
                          Monthly tuition (€)
                        </Label>
                        <Input
                          id="edit-tuition-amount"
                          type="number"
                          min={0}
                          value={editStudentForm.tuitionAmount}
                          onChange={(event) =>
                            handleEditStudentChange(
                              "tuitionAmount",
                              event.target.value,
                            )
                          }
                          placeholder="e.g. 120"
                        />
                        <p className="text-xs text-muted-foreground">
                          Added to this family&apos;s monthly charge in the
                          Billing tab.
                        </p>
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      onClick={handleSaveEditStudent}
                      disabled={isSavingStudent}
                    >
                      {isSavingStudent ? "Saving..." : "Save"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <Dialog
                open={manageStudentClassesId !== null}
                onOpenChange={(open) => !open && setManageStudentClassesId(null)}
              >
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Manage classes</DialogTitle>
                  </DialogHeader>
                  <div className="grid gap-2">
                    {(() => {
                      const managedStudent = students.find(
                        (item) => item.id === manageStudentClassesId,
                      );
                      if (!managedStudent) {
                        return null;
                      }
                      return activeClasses.map((classItem) => {
                        const isEnrolled =
                          managedStudent.assignedClassIds.includes(
                            classItem.id,
                          );
                        return (
                          <label
                            key={classItem.id}
                            className="flex items-center gap-3 rounded-md border p-3 text-sm"
                          >
                            <Checkbox
                              checked={isEnrolled}
                              disabled={isMutatingEnrollment}
                              onCheckedChange={() =>
                                isEnrolled
                                  ? void handleUnenrollStudent(
                                      managedStudent.id,
                                      classItem.id,
                                    )
                                  : void handleEnrollStudent(
                                      managedStudent.id,
                                      classItem.id,
                                    )
                              }
                            />
                            <span className="flex-1">{classItem.name}</span>
                          </label>
                        );
                      });
                    })()}
                  </div>
                  <DialogFooter showCloseButton />
                </DialogContent>
              </Dialog>
        </TabsContent>

        <TabsContent value="attendance" className="mt-0 space-y-4">
          <div className="rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-4 py-3">
                <div className="w-full space-y-2 sm:w-64">
                  <Label htmlFor="attendance-date">Date</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        id="attendance-date"
                        variant="outline"
                        className="w-full justify-start text-left"
                      >
                        {attendanceDate
                          ? format(attendanceDate, "PPP")
                          : "Pick a date"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={attendanceDate}
                        onSelect={handleAttendanceDateChange}
                        disabled={(date) => {
                          if (!attendanceClassId) {
                            return true;
                          }
                          return !isDateEnabledForAttendance(
                            date,
                            attendanceDateSets,
                          );
                        }}
                        initialFocus
                      />
                    </PopoverContent>
                  </Popover>
                  {attendanceDateError ? (
                    <p className="text-xs text-destructive">
                      {attendanceDateError}
                    </p>
                  ) : null}
                </div>
                <div className="w-full space-y-2 sm:w-64">
                  <Label htmlFor="attendance-class">Class</Label>
                  <select
                    id="attendance-class"
                    value={attendanceClassId}
                    onChange={(event) => {
                      const nextClassId = event.target.value;
                      setAttendanceClassId(nextClassId);
                      setAttendanceStatusByStudent({});
                      if (!nextClassId) {
                        setAttendanceDateError("");
                        return;
                      }
                      const nextSets = buildAttendanceDateSets({
                        classId: nextClassId,
                        slots: scheduleSlotList,
                        events: calendarEvents.map((calendarEvent) => ({
                          event_type: calendarEvent.event_type,
                          class_id: calendarEvent.class_id,
                          event_date: calendarEvent.event_date,
                          start_time: calendarEvent.start_time,
                        })),
                        attendance: attendanceRecords.map((record) => ({
                          classId: record.classId,
                          attendanceDate: record.attendanceDate,
                        })),
                      });
                      if (
                        nextSets.scheduleWeekdays.size === 0 &&
                        nextSets.extraSessionDates.size === 0 &&
                        nextSets.datesWithAttendance.size === 0
                      ) {
                        setAttendanceDateError(
                          "This class has no scheduled days yet.",
                        );
                        return;
                      }
                      if (!isDateEnabledForAttendance(attendanceDate, nextSets)) {
                        const nextDate = findNextEnabledDate(
                          attendanceDate,
                          nextSets,
                        );
                        setAttendanceDate(nextDate);
                        setAttendanceDateError("");
                      }
                    }}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">All students</option>
                    {activeClasses.map((classItem) => (
                      <option key={classItem.id} value={classItem.id}>
                        {classItem.name}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="pb-2 text-xs text-muted-foreground">
                  Pick a class to filter the roster. Attendance is saved
                  automatically for the selected class and date.
                </p>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="text-sm font-semibold">
                Roster{" "}
                <span className="font-normal text-muted-foreground">
                  · {attendanceRoster.length}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {format(attendanceDate, "PPP")}
              </div>
            </div>
                {!attendanceClassId ? (
                  <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                    Select a class to view its assigned students.
                  </p>
                ) : (
                  <AttendanceRosterTable
                    roster={attendanceRoster}
                    classId={attendanceClassId}
                    className={attendanceClassName}
                    dateKey={attendanceDateKey}
                    isTwoHour={isTwoHourAttendanceDate}
                    isPerLesson={attendanceClassLessonRate !== null}
                    getStatus={(studentId) =>
                      attendanceStatusByStudent[studentId] ?? ""
                    }
                    getChargedAmount={(studentId) =>
                      attendanceChargeByStudent[studentId] ?? null
                    }
                    onOptimisticChange={(studentId, status) => {
                      setAttendanceStatusByStudent((prev) => ({
                        ...prev,
                        [studentId]: status,
                      }));
                      // Cleared rather than guessed - the confirmed amount
                      // (or "Not charged") lands a moment later via
                      // onCommitted, once the server round-trips the real
                      // posted amount.
                      setAttendanceChargeByStudent((prev) => ({
                        ...prev,
                        [studentId]: null,
                      }));
                    }}
                    onCommitted={(studentId, status, chargedAmount) => {
                      updateAttendanceRecords(studentId, status);
                      setAttendanceChargeByStudent((prev) => ({
                        ...prev,
                        [studentId]: chargedAmount,
                      }));
                    }}
                  />
                )}
          </div>
        </TabsContent>

        <TabsContent value="quizzes" className="mt-0">
          <TeacherQuizBuilder
            classes={activeClasses.map(({ id, name }) => ({ id, name }))}
            initialQuizzes={initialQuizzes}
          />
        </TabsContent>

        <TabsContent value="practice" className="mt-0">
          <TeacherPractice />
        </TabsContent>

        <TabsContent value="library" className="mt-0">
          <TeacherLibrary
            classesWithoutGrade={activeClasses.filter((c) => !c.grade).map((c) => c.name)}
          />
        </TabsContent>

        <TabsContent value="assessments" className="mt-0">
          <TeacherAssessments
            classes={activeClasses.map(({ id, name, grade }) => ({
              id,
              name,
              grade,
            }))}
            students={students
              .filter((student) => !student.withdrawnAt)
              .map(({ id, firstName, lastName, assignedClassIds }) => ({
                id,
                firstName,
                lastName,
                assignedClassIds,
              }))}
            assessments={assessments}
            assessmentAssignments={assessmentAssignments}
            onAssessmentsChange={setAssessments}
            onAssessmentAssignmentsChange={setAssessmentAssignments}
            selectedAssessmentId={selectedAssessmentId}
            onSelectedAssessmentIdChange={setSelectedAssessmentId}
          />
        </TabsContent>

        <TabsContent value="billing" className="mt-0">
          <TeacherBilling
            initialFamilyBalances={initialFamilyBalances}
            initialChargeRuns={initialChargeRuns}
            onIssueReceipt={(prefill) => {
              setReceiptPrefill(prefill);
              setSection("receipts");
            }}
          />
        </TabsContent>

        <TabsContent value="receipts" className="mt-0">
          <TeacherReceipts
            initialReceipts={initialReceipts}
            families={families}
            business={businessProfile}
            prefill={receiptPrefill}
            onPrefillConsumed={() => setReceiptPrefill(null)}
            onFamilyAddressSaved={(savedFamilyId, structuredAddress) => {
              const address = formatAddress(structuredAddress);
              setFamilies((prev) =>
                prev.map((family) =>
                  family.id === savedFamilyId
                    ? { ...family, address, structuredAddress, addressLegacy: null }
                    : family,
                ),
              );
              setStudents((prev) =>
                prev.map((student) =>
                  student.familyId === savedFamilyId
                    ? {
                        ...student,
                        familyAddress: address,
                        familyStructuredAddress: structuredAddress,
                      }
                    : student,
                ),
              );
            }}
          />
        </TabsContent>

        <TabsContent value="expenses" className="mt-0">
          <div className="space-y-6">
            <MyDataRecurringExpenses initialData={initialExpenseMonths} />
            <TeacherExpenses initialExpenses={initialExpenses} />
          </div>
        </TabsContent>

        <TabsContent value="business" className="mt-0">
          <div className="space-y-6">
            <TeacherContacts />
            <TeacherBusinessSettings
              initialProfile={businessProfile}
              initialIntegrations={integrationSettings}
              initialCredentialStatuses={credentialStatuses}
            />
          </div>
        </TabsContent>

        <TabsContent value="app" className="mt-0">
          <div className="space-y-4">
            <TeacherSiteSettings />
            <TeacherAppSettings initialData={appSettings} />
          </div>
        </TabsContent>
          </main>
        </div>
      </Tabs>
    </div>
  );
}
