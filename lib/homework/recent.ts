import { athensToday } from "@/lib/push/athens-time";

/**
 * Homework more than this many days past its date leaves the main list
 * for the history list, unless it is pinned. Nothing is stored for it:
 * every view works it out on read, so changing the rule changes it
 * everywhere at once.
 */
export const OLD_HOMEWORK_DAYS = 14;

export interface HomeworkDates {
  dueDate: string | null;
  createdAt: string;
  pinned?: boolean;
}

/** The date an item's age counts from: its due date, else the Athens day it was given. */
export function homeworkAgeDate(item: Pick<HomeworkDates, "dueDate" | "createdAt">): string {
  return item.dueDate ?? athensToday(new Date(item.createdAt));
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** More than OLD_HOMEWORK_DAYS days before today (pins are not considered here). */
export function isOldHomework(
  item: Pick<HomeworkDates, "dueDate" | "createdAt">,
  today: string = athensToday(),
): boolean {
  return homeworkAgeDate(item) < addDays(today, -OLD_HOMEWORK_DAYS);
}

/**
 * Splits a list into the main list and the history list. The main list
 * is pinned items first, then the rest, each in the order given. The
 * history list is the old unpinned items, newest first.
 */
export function splitHomework<T>(
  items: T[],
  dates: (item: T) => HomeworkDates,
  today: string = athensToday(),
): { current: T[]; older: T[] } {
  const pinned: T[] = [];
  const recent: T[] = [];
  const older: T[] = [];
  for (const item of items) {
    const d = dates(item);
    if (d.pinned) pinned.push(item);
    else if (isOldHomework(d, today)) older.push(item);
    else recent.push(item);
  }
  older.sort((a, b) => homeworkAgeDate(dates(b)).localeCompare(homeworkAgeDate(dates(a))));
  return { current: [...pinned, ...recent], older };
}
