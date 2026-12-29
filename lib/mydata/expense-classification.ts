import type { ExpenseClassification, RequestedInvoice } from "@/lib/mydata/client";

/**
 * Works out which supplier documents still need a χαρακτηρισμός εξόδου.
 * Pure, so the rules are testable.
 *
 * AADE's API (v2.0.2) has no "uncharacterized" flag. What decides is
 * whether the document counts as an expense in the E3 (RequestE3Info):
 * confirmed on real documents (2026-12-29), where the ones characterized on
 * the myDATA site were there and the uncharacterized ones weren't. The
 * submitted characterizations (expensesClassificationsDoc) did NOT include
 * those made on the site, so their absence means nothing; they are read for
 * rejections, differing amounts, and ones sent that aren't in the E3.
 */

export type ExpenseClassificationStatus =
  | "needed"
  | "check"
  | "characterized"
  | "rejected"
  | "cancelled"
  | "not_needed";

export interface SupplierDocument extends RequestedInvoice {
  status: ExpenseClassificationStatus;
  /** Why the status is "check". */
  statusNote: string | null;
}

/** Delivery and quantity notes (§8.1, 9.x and 10.x) carry no expense. */
const MOVEMENT_TYPE = /^(9|10)\./;

const REJECTED = 1;
const DEVIATION = 2;

/** "Needs characterization" in the list: to do, or not certain it is done. */
export function needsAttention(document: SupplierDocument): boolean {
  return document.status === "needed" || document.status === "check";
}

function isNewer(a: ExpenseClassification, b: ExpenseClassification): boolean {
  return BigInt(a.classificationMark || 0) >= BigInt(b.classificationMark || 0);
}

export function classifySupplierDocuments(
  invoices: RequestedInvoice[],
  classifications: ExpenseClassification[],
  e3Marks: string[],
): SupplierDocument[] {
  const latest = new Map<string, ExpenseClassification>();
  for (const item of classifications) {
    const current = latest.get(item.invoiceMark);
    if (!current || isNewer(item, current)) latest.set(item.invoiceMark, item);
  }
  const inE3 = new Set(e3Marks);

  const statusOf = (
    invoice: RequestedInvoice,
  ): Pick<SupplierDocument, "status" | "statusNote"> => {
    const submitted = latest.get(invoice.mark);
    const e3 = inE3.has(invoice.mark);
    const plain = (status: ExpenseClassificationStatus) => ({
      status,
      statusNote: null,
    });
    const check = (statusNote: string) => ({
      status: "check" as const,
      statusNote,
    });

    if (invoice.cancelledByMark) return plain("cancelled");
    if (submitted?.transactionMode === REJECTED) return plain("rejected");
    if (submitted?.transactionMode === DEVIATION) {
      return check("Marked as having different amounts");
    }
    if (e3) return plain("characterized");
    if (submitted) {
      return check("A characterization was sent, but it isn't in the E3 data");
    }
    if (MOVEMENT_TYPE.test(invoice.invoiceType ?? "")) return plain("not_needed");
    return plain("needed");
  };

  return invoices
    .map((invoice) => ({ ...invoice, ...statusOf(invoice) }))
    .sort((a, b) => (b.issueDate ?? "").localeCompare(a.issueDate ?? ""));
}

/** One below the oldest MARK: AADE's `mark` parameter is an exclusive bound. */
export function markBefore(invoices: { mark: string }[]): string {
  const marks = invoices
    .filter((invoice) => /^\d+$/.test(invoice.mark))
    .map((invoice) => BigInt(invoice.mark));
  if (marks.length === 0) return "0";
  const oldest = marks.reduce((min, mark) => (mark < min ? mark : min));
  return oldest > BigInt(0) ? (oldest - BigInt(1)).toString() : "0";
}
