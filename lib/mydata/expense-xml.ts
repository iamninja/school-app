import type {
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";
import { documentAa } from "@/lib/mydata/expense-months";
import { amount, escapeXml, NS_INVOICE } from "@/lib/mydata/invoice-xml";

/**
 * Builds the InvoicesDoc XML for a recurring expense document (13.3
 * κοινόχρηστα, 14.5 e-ΕΦΚΑ, 16.1 rent) that the business transmits itself
 * as the recipient, per A.1138 art. 4 par. 4 - the other party never
 * issues these to myDATA.
 *
 * The shape is copied from the owner's own hand-entered myAADE documents
 * (as returned by RequestTransmittedDocs), not derived from the XSD alone:
 *   - issuer is the OTHER party (landlord for 16.1, e-ΕΦΚΑ for 14.5), and
 *     is omitted entirely for κοινόχρηστα (13.3), which has no ΑΦΜ;
 *   - counterpart is the business itself, without an address;
 *   - series is the business's own ΑΦΜ, aa is YYYYMM (YYYYMMNN for the
 *     second+ document of the same month - see documentAa).
 * No paymentMethods and no vatPaymentSuspension, matching those documents.
 *
 * Element ORDER is significant - every complexType in the schema is an
 * xs:sequence - so keep the order below exactly.
 */

// https AND AADE's own misspelling of "Classificaton" - load-bearing, like
// the income one in invoice-xml.ts.
export const NS_EXPENSES_CLASSIFICATION =
  "https://www.aade.gr/myDATA/expensesClassificaton/v1.0";

/** No VAT on these documents (rent, κοινόχρηστα, contributions). */
const VAT_CATEGORY_NO_VAT = 8;

/** AADE's lineComments maximum length. */
const LINE_COMMENTS_MAX = 150;

const GREEK_MONTHS_GENITIVE = [
  "Ιανουαρίου",
  "Φεβρουαρίου",
  "Μαρτίου",
  "Απριλίου",
  "Μαΐου",
  "Ιουνίου",
  "Ιουλίου",
  "Αυγούστου",
  "Σεπτεμβρίου",
  "Οκτωβρίου",
  "Νοεμβρίου",
  "Δεκεμβρίου",
];

/** "Ενοίκιο Οκτωβρίου 2026 - REF123", truncated to AADE's 150 chars. */
export function expenseLineComment(
  label: string,
  period: string,
  proofReference: string | null,
): string {
  const year = period.slice(0, 4);
  const month = GREEK_MONTHS_GENITIVE[Number(period.slice(5, 7)) - 1] ?? "";
  let comment = [label.trim(), month, year].filter(Boolean).join(" ");
  const ref = proofReference?.trim();
  if (ref) comment += ` - ${ref}`;
  // Array.from so a truncation never splits a surrogate pair.
  return Array.from(comment).slice(0, LINE_COMMENTS_MAX).join("");
}

export interface BuildExpenseInvoiceXmlInput {
  doc: Pick<
    MyDataExpenseDocument,
    "period" | "seq" | "payment_date" | "proof_reference" | "lines" | "amount"
  >;
  expense: Pick<
    RecurringExpense,
    "invoice_type" | "expense_category" | "counterpart_afm"
  >;
  business: { afm: string | null };
}

function toCents(value: number): number {
  return Math.round(value * 100);
}

function centsAmount(cents: number): string {
  return amount(cents / 100);
}

export function buildExpenseInvoiceXml({
  doc,
  expense,
  business,
}: BuildExpenseInvoiceXmlInput): string {
  if (!business.afm) {
    throw new Error("Business ΑΦΜ is required to transmit to myDATA");
  }
  if (!doc.payment_date) {
    throw new Error("Payment date is required to transmit an expense");
  }
  if (doc.lines.length === 0) {
    throw new Error("An expense document needs at least one line");
  }
  for (const line of doc.lines) {
    if (!Number.isFinite(line.amount) || line.amount <= 0) {
      throw new Error(`Invalid amount for expense line "${line.label}"`);
    }
  }

  const lineCents = doc.lines.map((line) => toCents(line.amount));
  const totalCents = lineCents.reduce((sum, cents) => sum + cents, 0);
  if (doc.amount != null && toCents(Number(doc.amount)) !== totalCents) {
    throw new Error(
      "Expense lines do not add up to the document amount",
    );
  }

  const category = escapeXml(expense.expense_category);

  const details = doc.lines
    .map((line, index) => {
      const net = centsAmount(lineCents[index]);
      const comment = expenseLineComment(
        line.label,
        doc.period,
        doc.proof_reference,
      );
      return [
        `    <invoiceDetails>`,
        `      <lineNumber>${index + 1}</lineNumber>`,
        `      <netValue>${net}</netValue>`,
        `      <vatCategory>${VAT_CATEGORY_NO_VAT}</vatCategory>`,
        `      <vatAmount>0.00</vatAmount>`,
        ...(comment
          ? [`      <lineComments>${escapeXml(comment)}</lineComments>`]
          : []),
        `      <expensesClassification>`,
        `        <ecls:classificationType>${escapeXml(line.e3_code)}</ecls:classificationType>`,
        `        <ecls:classificationCategory>${category}</ecls:classificationCategory>`,
        `        <ecls:amount>${net}</ecls:amount>`,
        // Each line carries exactly one classification, so its id is 1.
        `        <ecls:id>1</ecls:id>`,
        `      </expensesClassification>`,
        `    </invoiceDetails>`,
      ].join("\n");
    })
    .join("\n");

  // Summary: one classification per distinct E3 code, first-seen order.
  const byCode = new Map<string, number>();
  doc.lines.forEach((line, index) => {
    byCode.set(line.e3_code, (byCode.get(line.e3_code) ?? 0) + lineCents[index]);
  });
  const summaryClassifications = [...byCode]
    .map(([code, cents]) =>
      [
        `      <expensesClassification>`,
        `        <ecls:classificationType>${escapeXml(code)}</ecls:classificationType>`,
        `        <ecls:classificationCategory>${category}</ecls:classificationCategory>`,
        `        <ecls:amount>${centsAmount(cents)}</ecls:amount>`,
        `      </expensesClassification>`,
      ].join("\n"),
    )
    .join("\n");

  const total = centsAmount(totalCents);
  const afm = escapeXml(business.afm);

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<InvoicesDoc xmlns="${NS_INVOICE}" xmlns:ecls="${NS_EXPENSES_CLASSIFICATION}">`,
    `  <invoice>`,
    ...(expense.counterpart_afm
      ? [
          `    <issuer>`,
          `      <vatNumber>${escapeXml(expense.counterpart_afm)}</vatNumber>`,
          `      <country>GR</country>`,
          `      <branch>0</branch>`,
          `    </issuer>`,
        ]
      : []),
    `    <counterpart>`,
    `      <vatNumber>${afm}</vatNumber>`,
    `      <country>GR</country>`,
    `      <branch>0</branch>`,
    `    </counterpart>`,
    `    <invoiceHeader>`,
    `      <series>${afm}</series>`,
    `      <aa>${escapeXml(documentAa(doc.period, doc.seq))}</aa>`,
    `      <issueDate>${escapeXml(doc.payment_date)}</issueDate>`,
    `      <invoiceType>${escapeXml(expense.invoice_type)}</invoiceType>`,
    `      <currency>EUR</currency>`,
    `    </invoiceHeader>`,
    details,
    `    <invoiceSummary>`,
    `      <totalNetValue>${total}</totalNetValue>`,
    `      <totalVatAmount>0.00</totalVatAmount>`,
    `      <totalWithheldAmount>0.00</totalWithheldAmount>`,
    `      <totalFeesAmount>0.00</totalFeesAmount>`,
    `      <totalStampDutyAmount>0.00</totalStampDutyAmount>`,
    `      <totalOtherTaxesAmount>0.00</totalOtherTaxesAmount>`,
    `      <totalDeductionsAmount>0.00</totalDeductionsAmount>`,
    `      <totalGrossValue>${total}</totalGrossValue>`,
    summaryClassifications,
    `    </invoiceSummary>`,
    `  </invoice>`,
    `</InvoicesDoc>`,
  ].join("\n");
}
