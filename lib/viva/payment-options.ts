/**
 * What a family may pay online, shared by the server (which computes and
 * re-validates it) and the payment dialog (which only displays it). The
 * client never sends an amount for "balance" or "prepay" - only which
 * option it picked - so the server always recomputes what is owed.
 */

/** "Any amount" limits, in euros. */
export const CUSTOM_AMOUNT_MIN = 1;
export const CUSTOM_AMOUNT_MAX = 2000;

export interface PrepayChoice {
  months: number;
  /** First and last covered month, as YYYY-MM-01. */
  firstPeriod: string;
  lastPeriod: string;
  /** Outstanding balance (if any) plus the months' tuition. */
  total: number;
}

export interface PaymentOptions {
  /** What the family owes now; 0 when paid up or in credit. */
  balanceDue: number;
  monthlyAmount: number;
  /** Empty when nothing can be prepaid (no tuition, or end of school year). */
  prepay: PrepayChoice[];
  customMin: number;
  customMax: number;
}

export type PaymentChoice =
  | { kind: "balance" }
  | { kind: "prepay"; months: number }
  | { kind: "custom"; amount: number };

/** Rounds to whole cents, avoiding binary float drift (0.1 + 0.2). */
export function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** "2027-10-01" -> "10/2027". */
export function formatPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${month}/${year}`;
}

export function buildPrepayChoices(
  balanceDue: number,
  monthlyAmount: number,
  periods: string[],
): PrepayChoice[] {
  if (monthlyAmount <= 0) return [];
  return periods.map((_, index) => ({
    months: index + 1,
    firstPeriod: periods[0],
    lastPeriod: periods[index],
    total: roundCents(balanceDue + monthlyAmount * (index + 1)),
  }));
}
