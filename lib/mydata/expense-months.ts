/**
 * Month grid for the recurring expenses (rent, κοινόχρηστα, e-ΕΦΚΑ) the
 * business transmits to myDATA itself. Pure, no DB, no server-only imports.
 *
 * All date math is done on "YYYY-MM-DD" strings so the machine's time zone
 * can never shift a month. Callers resolve "today" in Athens (see
 * athensToday() in lib/push/athens-time.ts) and pass it in.
 */
import { addMonthsToPeriod } from "@/lib/billing/school-year";
import type { MyDataExpenseDocument, RecurringExpense } from "@/lib/types/database";

export type ExpenseMonthStatus = "missing" | "draft" | "skipped" | "sent" | "failed";

export interface ExpenseMonthCell {
  recurringExpenseId: string;
  status: ExpenseMonthStatus;
  /** This month's documents for this expense, all statuses incl. cancelled, sorted by seq. */
  documents: MyDataExpenseDocument[];
  overdue: boolean;
}

export interface ExpenseMonthRow {
  period: string; // "YYYY-MM-01"
  quarter: string; // e.g. "Q3 2026"
  deadline: string; // "YYYY-MM-DD"
  /** Same order as the `expenses` argument; null when the month is before that expense's starts_on. */
  cells: (ExpenseMonthCell | null)[];
}

/** "2026-08-17" -> "2026-08-01". */
function toPeriod(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function yearMonth(period: string): [number, number] {
  const [year, month] = period.split("-").map(Number);
  return [year, month];
}

function quarterLabel(period: string): string {
  const [year, month] = yearMonth(period);
  return `Q${Math.ceil(month / 3)} ${year}`;
}

/** Last calendar day of a month (1-12), computed in UTC. */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Deadline for a month's expense documents. Non-VAT-registered business,
 * so it's the quarterly VAT-return date for single-entry books: the last
 * calendar day of the month after the quarter ends (no weekend shift).
 * Q1 -> 30 Apr, Q2 -> 31 Jul, Q3 -> 31 Oct, Q4 -> 31 Jan next year.
 */
export function quarterDeadline(period: string): string {
  const [year, month] = yearMonth(period);
  const quarterEndMonth = Math.ceil(month / 3) * 3;
  const due = addMonthsToPeriod(
    `${year}-${String(quarterEndMonth).padStart(2, "0")}-01`,
    1,
  );
  const [dueYear, dueMonth] = yearMonth(due);
  return `${due.slice(0, 7)}-${String(lastDayOfMonth(dueYear, dueMonth)).padStart(2, "0")}`;
}

/** Active expenses, plus inactive ones that already have documents. Input order kept. */
export function expensesShown(
  recurring: RecurringExpense[],
  documents: MyDataExpenseDocument[],
): RecurringExpense[] {
  const withDocuments = new Set(documents.map((doc) => doc.recurring_expense_id));
  return recurring.filter((expense) => expense.active || withDocuments.has(expense.id));
}

function cellStatus(documents: MyDataExpenseDocument[]): ExpenseMonthStatus {
  const live = documents.filter((doc) => doc.status !== "cancelled");
  if (live.length === 0) return "missing";
  if (live.some((doc) => doc.status === "failed")) return "failed";
  if (live.some((doc) => doc.status === "draft")) return "draft";
  if (live.some((doc) => doc.status === "sent")) return "sent";
  return "skipped";
}

const OVERDUE_STATUSES: ReadonlySet<ExpenseMonthStatus> = new Set(["missing", "draft", "failed"]);

/**
 * One row per month from the earliest starts_on up to and including the
 * month containing `today` (YYYY-MM-DD), newest first.
 */
export function buildMonthGrid(
  expenses: RecurringExpense[],
  documents: MyDataExpenseDocument[],
  today: string,
): ExpenseMonthRow[] {
  if (expenses.length === 0) return [];

  const startPeriods = expenses.map((expense) => toPeriod(expense.starts_on));
  const first = startPeriods.reduce((min, p) => (p < min ? p : min));
  const last = toPeriod(today);

  const byKey = new Map<string, MyDataExpenseDocument[]>();
  for (const doc of documents) {
    const key = `${doc.recurring_expense_id}|${toPeriod(doc.period)}`;
    const list = byKey.get(key);
    if (list) list.push(doc);
    else byKey.set(key, [doc]);
  }

  const rows: ExpenseMonthRow[] = [];
  for (let period = last; period >= first; period = addMonthsToPeriod(period, -1)) {
    const deadline = quarterDeadline(period);
    const cells = expenses.map((expense, i): ExpenseMonthCell | null => {
      if (period < startPeriods[i]) return null;
      const docs = [...(byKey.get(`${expense.id}|${period}`) ?? [])].sort(
        (a, b) => a.seq - b.seq,
      );
      const status = cellStatus(docs);
      return {
        recurringExpenseId: expense.id,
        status,
        documents: docs,
        overdue: deadline < today && OVERDUE_STATUSES.has(status),
      };
    });
    rows.push({ period, quarter: quarterLabel(period), deadline, cells });
  }
  return rows;
}

/** myDATA document number: "202608" for seq 1, "20260802" for seq 2+. */
export function documentAa(period: string, seq: number): string {
  const base = period.slice(0, 7).replace("-", "");
  return seq <= 1 ? base : `${base}${String(seq).padStart(2, "0")}`;
}

/**
 * E3 codes a recurring expense line may use: rent (E3_585_014), χαρτόσημο
 * and κοινόχρηστα (E3_585_016), e-ΕΦΚΑ contributions (E3_585_007), as in
 * the documents entered by hand in myAADE.
 */
export const EXPENSE_E3_CODES = ["E3_585_014", "E3_585_016", "E3_585_007"] as const;
