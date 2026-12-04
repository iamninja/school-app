import type {
  ExpenseDocumentLine,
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
 * different month than its AA gives is moved there, and one stored
 * without its lines gets them.
 *
 * Each document's lines (amount, E3 code, label) are read from its XML, so
 * the next draft can start from them (rent is two lines: the rent and its
 * χαρτόσημο). The other party's ΑΦΜ (landlord, e-ΕΦΚΑ) is the document's
 * issuer, and fills an expense's empty counterpart_afm.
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
  /** The other party (landlord, e-ΕΦΚΑ); absent for κοινόχρηστα. */
  issuerVatNumber?: string | null;
  rawXml: string;
}

export type ImportChange =
  | { kind: "update"; id: string; values: Record<string, unknown> }
  | { kind: "insert"; values: Record<string, unknown> }
  /** A document already on file, filed under the wrong month. */
  | { kind: "move"; id: string; values: { period: string; seq: number } }
  /** A document already on file, stored before lines were kept. */
  | { kind: "fill"; id: string; values: { lines: ExpenseDocumentLine[] } };

export interface ImportPlan {
  changes: ImportChange[];
  /** Found documents that aren't one of the recurring expense types. */
  ignored: number;
  /** Found documents whose MARK is already on file (moved ones included). */
  alreadyOnFile: number;
  /** Expenses with no counterpart ΑΦΜ yet, and the issuer ΑΦΜ found for them. */
  issuers: { id: string; counterpartAfm: string }[];
}

const MONTHS_GENITIVE =
  "Ιανουαρίου|Φεβρουαρίου|Μαρτίου|Απριλίου|Μαΐου|Ιουνίου|Ιουλίου|Αυγούστου|Σεπτεμβρίου|Οκτωβρίου|Νοεμβρίου|Δεκεμβρίου";

function xmlText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function tagValue(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}>([^<]*)</(?:[A-Za-z0-9]+:)?${tag}>`));
  return match ? xmlText(match[1]) : null;
}

/**
 * The label a line's comment gives ("Ενοίκιο Οκτωβρίου - REF…" →
 * "Ενοίκιο"), or null when the comment is only a bank reference.
 */
function labelFromComment(comment: string | null): string | null {
  if (!comment) return null;
  const [head] = comment.split(" - ");
  if (!comment.includes(" - ") && !/\s/.test(head)) return null;
  const label = head
    .replace(new RegExp(`\\s*(${MONTHS_GENITIVE})(\\s+\\d{4})?\\s*$`), "")
    .trim();
  return label || null;
}

/** The invoiceDetails lines of one document's XML (RequestTransmittedDocs). */
export function parseExpenseLines(
  rawXml: string,
  expense: Pick<RecurringExpense, "label" | "e3_code">,
): ExpenseDocumentLine[] {
  const blocks = rawXml.match(/<invoiceDetails>[\s\S]*?<\/invoiceDetails>/g) ?? [];
  return blocks.flatMap((block) => {
    const amount = Number(tagValue(block, "netValue"));
    const e3Code = tagValue(block, "classificationType");
    if (!Number.isFinite(amount) || amount <= 0 || !e3Code) return [];
    const label =
      labelFromComment(tagValue(block, "lineComments")) ??
      (e3Code === expense.e3_code ? expense.label : "Λοιπά");
    return [{ label, e3_code: e3Code, amount: Math.round(amount * 100) / 100 }];
  });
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
  const issuers = new Map<string, string>();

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
    const lines = parseExpenseLines(doc.rawXml, expense);
    const issuer = (doc.issuerVatNumber ?? "").trim();
    if (!expense.counterpart_afm && /^\d{9}$/.test(issuer) && !issuers.has(expense.id)) {
      issuers.set(expense.id, issuer);
    }

    const onFile = byMark.get(doc.mark);
    if (onFile) {
      alreadyOnFile += 1;
      if (onFile.recurring_expense_id === expense.id && onFile.period !== month.period) {
        const seq = pickSeq(seqsTaken(expense.id, month.period, onFile.id), month.seq);
        changes.push({ kind: "move", id: onFile.id, values: { period: month.period, seq } });
        Object.assign(onFile, { period: month.period, seq });
      }
      if ((onFile.lines ?? []).length === 0 && lines.length > 0 && !onFile.id.startsWith("new-")) {
        changes.push({ kind: "fill", id: onFile.id, values: { lines } });
        onFile.lines = lines;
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
      lines,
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

  return {
    changes,
    ignored,
    alreadyOnFile,
    issuers: [...issuers].map(([id, counterpartAfm]) => ({ id, counterpartAfm })),
  };
}
