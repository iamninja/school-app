import type { AddressInput } from "@/lib/address";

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
  /**
   * The receipt needs the customer's address and the family has none on
   * file: the dialog asks for it. The address itself is never sent here,
   * so a forwarded pay link doesn't reveal where a family lives.
   */
  needsAddress: boolean;
  /**
   * The payer's first / last name is missing on file: the dialog asks for
   * the missing part (the receipt needs the full name). As with the
   * address, the name itself is never sent here.
   */
  needsFirstName: boolean;
  needsLastName: boolean;
}

/** What the dialog collected because the family's file lacked it. */
export interface PayerDetails {
  firstName?: string;
  lastName?: string;
  address?: AddressInput;
}

/**
 * Server actions are public endpoints: keep only string fields of a sane
 * length from whatever the client sent.
 */
export function sanitizeDetails(details: unknown): PayerDetails | undefined {
  if (!details || typeof details !== "object") return undefined;
  const { firstName, lastName, address } = details as Record<string, unknown>;
  const clean = (value: unknown) =>
    typeof value === "string" ? value.slice(0, 500) : undefined;
  const parts =
    address && typeof address === "object" ? (address as Record<string, unknown>) : null;
  return {
    firstName: clean(firstName),
    lastName: clean(lastName),
    address: parts
      ? {
          street: clean(parts.street),
          number: clean(parts.number),
          postalCode: clean(parts.postalCode),
          city: clean(parts.city),
        }
      : undefined,
  };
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
