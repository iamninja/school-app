import { orthodoxEaster } from "@/lib/push/greek-holidays";
import { addDaysToDate } from "@/lib/push/athens-time";

/**
 * When a name is celebrated, as a short rule:
 *   "MM-DD"            a fixed date;
 *   "easter+N"/"-N"    N days from Orthodox Easter Sunday;
 *   "MM-DD>easter+N"   that date, unless it falls on or before Easter, then
 *                      Easter+N (Άγιος Γεώργιος, Άγιος Μάρκος).
 */
export type NameDayRule = string;

const FIXED = /^(\d{2})-(\d{2})$/;
const EASTER = /^easter([+-]\d{1,2})$/;
const AFTER_EASTER = /^(\d{2}-\d{2})>easter([+-]\d{1,2})$/;

export function isValidRule(rule: string): boolean {
  return FIXED.test(rule) || EASTER.test(rule) || AFTER_EASTER.test(rule);
}

/** A fixed "MM-DD" in a year; 29 February falls on the 28th in other years. */
function fixedDate(monthDay: string, year: number): string {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${monthDay === "02-29" && !leap ? "02-28" : monthDay}`;
}

/** The rule's date in a year, 'YYYY-MM-DD'; null for a malformed rule. */
export function ruleDate(rule: NameDayRule, year: number): string | null {
  if (FIXED.test(rule)) return fixedDate(rule, year);
  const easter = EASTER.exec(rule);
  if (easter) return addDaysToDate(orthodoxEaster(year), Number(easter[1]));
  const after = AFTER_EASTER.exec(rule);
  if (after) {
    const date = fixedDate(after[1], year);
    const easterSunday = orthodoxEaster(year);
    return date > easterSunday ? date : addDaysToDate(easterSunday, Number(after[2]));
  }
  return null;
}
