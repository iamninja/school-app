import type {
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";

/**
 * Turns documents found in myDATA (RequestTransmittedDocs: the ones the
 * owner entered by hand in myAADE's Ειδική Φόρμα) into rows for
 * mydata_expense_documents. Pure, so the matching rules are testable.
 *
 * A document's month comes from its AA (YYYYMM, or YYYYMMNN for a second
 * payment in the month), not its issue date: a month is often paid a few
 * days into the next one. Only when the AA isn't in that form does the
 * issue date decide.
 *
 * A found document fills the first unsent row of its month (a draft, a
 * skipped or a failed one, keeping its proof details) or else becomes a
 * new row (seq NN from the AA when free, else the next free seq). A MARK
 * already on file isn't imported again, but a document on file under a
 * different month than its AA gives is moved there.
 */

export interface FoundExpenseDocument {
  mark: string;
  uid: string | null;
  invoiceType: string | null;
  /** yyyy-MM-dd */
  issueDate: string | null;
  totalGrossValue: number | null;
  series: string | null;
  aa: string | null;
  cancelledByMark: string | null;
  rawXml: string;
}

export type ImportChange =
  | { kind: "update"; id: string; values: Record<string, unknown> }
  | { kind: "insert"; values: Record<string, unknown> }
  /** A document already on file, filed under the wrong month. */
  | { kind: "move"; id: string; values: { period: string; seq: number } };

export interface ImportPlan {
  changes: ImportChange[];
  /** Found documents that aren't one of the recurring expense types. */
  ignored: number;
  /** Found documents whose MARK is already on file (moved ones included). */
  alreadyOnFile: number;
}

/**
 * The month (and seq, for YYYYMMNN) an AA names, or null when the AA isn't
 * in that form.
 */
export function periodFromAa(aa: string | null): { period: string; seq: number | null } | null {
  const match = (aa ?? "").trim().match(/^(20\d{2})(0[1-9]|1[0-2])(\d{2})?$/);
  if (!match) return null;
  const seq = match[3] ? Number(match[3]) : null;
  return { period: `${match[1]}-${match[2]}-01`, seq: seq && seq <= 99 ? seq : null };
}

function documentMonth(doc: { aa: string | null; issueDate: string }) {
  return periodFromAa(doc.aa) ?? { period: `${doc.issueDate.slice(0, 7)}-01`, seq: null };
}

function pickSeq(taken: number[], wanted: number | null): number {
  if (wanted && !taken.includes(wanted)) return wanted;
  let seq = 1;
  while (taken.includes(seq)) seq += 1;
  return seq;
}

export function planExpenseImport(
  found: FoundExpenseDocument[],
  recurring: RecurringExpense[],
  existing: MyDataExpenseDocument[],
): ImportPlan {
  const byType = new Map(recurring.map((expense) => [expense.invoice_type, expense]));
  // Working copy, so several found documents in one month take distinct rows/seqs.
  const rows = existing.map((doc) => ({ ...doc }));
  const changes: ImportChange[] = [];
  let ignored = 0;
  let alreadyOnFile = 0;

  // Documents on file first, so their moves free up seqs before new ones
  // are placed; then by AA and issue date.
  const sorted = [...found].sort((a, b) => {
    const onFile = Number(Boolean(b.mark && existing.some((d) => d.mark === b.mark))) -
      Number(Boolean(a.mark && existing.some((d) => d.mark === a.mark)));
    return onFile || `${a.aa}${a.issueDate}${a.mark}`.localeCompare(`${b.aa}${b.issueDate}${b.mark}`);
  });

  const byMark = new Map(rows.filter((row) => row.mark).map((row) => [row.mark as string, row]));
  const seqsTaken = (expenseId: string, period: string, except?: string) =>
    rows
      .filter((row) => row.recurring_expense_id === expenseId && row.period === period && row.id !== except)
      .map((row) => row.seq);

  for (const doc of sorted) {
    const expense = doc.invoiceType ? byType.get(doc.invoiceType) : undefined;
    if (!expense || !doc.issueDate || !doc.mark) {
      ignored += 1;
      continue;
    }
    const month = documentMonth({ aa: doc.aa, issueDate: doc.issueDate });
    const onFile = byMark.get(doc.mark);
    if (onFile) {
      alreadyOnFile += 1;
      if (onFile.recurring_expense_id === expense.id && onFile.period !== month.period) {
        const seq = pickSeq(seqsTaken(expense.id, month.period, onFile.id), month.seq);
        changes.push({ kind: "move", id: onFile.id, values: { period: month.period, seq } });
        Object.assign(onFile, { period: month.period, seq });
      }
      continue;
    }

    const period = month.period;
    const values = {
      status: doc.cancelledByMark ? "cancelled" : "sent",
      amount: doc.totalGrossValue,
      payment_date: doc.issueDate,
      series: doc.series,
      aa: doc.aa,
      mark: doc.mark,
      uid: doc.uid,
      environment: "production",
      error: null,
      raw_response: doc.rawXml.slice(0, 20000),
      cancellation_mark: doc.cancelledByMark,
      imported: true,
    };

    const monthRows = rows
      .filter((row) => row.recurring_expense_id === expense.id && row.period === period)
      .sort((a, b) => a.seq - b.seq);
    const open = monthRows.find(
      (row) => !row.mark && ["draft", "skipped", "failed"].includes(row.status),
    );

    if (open) {
      changes.push({ kind: "update", id: open.id, values });
      Object.assign(open, values);
      byMark.set(doc.mark, open);
    } else {
      const seq = pickSeq(seqsTaken(expense.id, period), month.seq);
      const insertValues = { ...values, recurring_expense_id: expense.id, period, seq };
      changes.push({ kind: "insert", values: insertValues });
      const row = { ...(insertValues as unknown as MyDataExpenseDocument), id: `new-${changes.length}` };
      rows.push(row);
      byMark.set(doc.mark, row);
    }
  }

  return { changes, ignored, alreadyOnFile };
}
