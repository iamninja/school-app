import type {
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";

/**
 * Turns documents found in myDATA (RequestTransmittedDocs: the ones the
 * owner entered by hand in myAADE's Ειδική Φόρμα) into rows for
 * mydata_expense_documents. Pure, so the matching rules are testable.
 *
 * A found document fills the first unsent row of its month (a draft, a
 * skipped or a failed one, keeping its proof details) or else becomes a
 * new row with the next free seq. A MARK already on file is ignored, so
 * importing twice changes nothing.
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
  | { kind: "insert"; values: Record<string, unknown> };

export interface ImportPlan {
  changes: ImportChange[];
  /** Found documents that aren't one of the recurring expense types. */
  ignored: number;
  /** Found documents whose MARK is already on file. */
  alreadyOnFile: number;
}

export function planExpenseImport(
  found: FoundExpenseDocument[],
  recurring: RecurringExpense[],
  existing: MyDataExpenseDocument[],
): ImportPlan {
  const byType = new Map(recurring.map((expense) => [expense.invoice_type, expense]));
  const knownMarks = new Set(existing.map((doc) => doc.mark).filter(Boolean));
  // Working copy, so several found documents in one month take distinct rows/seqs.
  const rows = existing.map((doc) => ({ ...doc }));
  const changes: ImportChange[] = [];
  let ignored = 0;
  let alreadyOnFile = 0;

  const sorted = [...found].sort((a, b) =>
    `${a.issueDate}${a.mark}`.localeCompare(`${b.issueDate}${b.mark}`),
  );

  for (const doc of sorted) {
    const expense = doc.invoiceType ? byType.get(doc.invoiceType) : undefined;
    if (!expense || !doc.issueDate || !doc.mark) {
      ignored += 1;
      continue;
    }
    if (knownMarks.has(doc.mark)) {
      alreadyOnFile += 1;
      continue;
    }
    knownMarks.add(doc.mark);

    const period = `${doc.issueDate.slice(0, 7)}-01`;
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
    } else {
      const seq = monthRows.reduce((max, row) => Math.max(max, row.seq), 0) + 1;
      const insertValues = { ...values, recurring_expense_id: expense.id, period, seq };
      changes.push({ kind: "insert", values: insertValues });
      rows.push({ ...(insertValues as unknown as MyDataExpenseDocument), id: `new-${changes.length}` });
    }
  }

  return { changes, ignored, alreadyOnFile };
}
