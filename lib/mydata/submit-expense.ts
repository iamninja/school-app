import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ExpectedError } from "@/lib/expected-error";
import { buildExpenseInvoiceXml } from "@/lib/mydata/expense-xml";
import { documentAa } from "@/lib/mydata/expense-months";
import {
  assertMyDataProductionAllowed,
  cancelInvoice,
  getActiveMyDataEnvironment,
  sendInvoiceXml,
} from "@/lib/mydata/client";
import type {
  ExpenseDocumentLine,
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";

/**
 * Sends a recurring expense (rent 16.1, κοινόχρηστα 13.3, e-ΕΦΚΑ 14.5) to
 * myDATA, or cancels one, and records the outcome. Same shape as
 * submitReceiptToMyData: the environment is read once and used for the
 * URL, the credentials, the log and the row; the production guard runs
 * before anything is written, so a dev or local server only ever reaches
 * the myDATA sandbox. The caller authorises access to the document.
 */

const DOCUMENT_COLUMNS =
  "id, recurring_expense_id, period, seq, status, amount, payment_date, proof_reference, mark, environment, lines";
const EXPENSE_COLUMNS = "id, label, invoice_type, expense_category, e3_code, counterpart_afm";

/** Types whose other party (landlord, e-ΕΦΚΑ) is the document's issuer. */
const NEEDS_ISSUER = new Set(["16.1", "14.5"]);

type ExpenseDoc = Pick<
  MyDataExpenseDocument,
  "id" | "recurring_expense_id" | "period" | "seq" | "status" | "amount" | "payment_date" | "proof_reference" | "mark" | "environment" | "lines"
>;

async function loadDocument(supabase: SupabaseClient, id: string) {
  const { data: row, error } = await supabase
    .from("mydata_expense_documents")
    .select(DOCUMENT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!row) throw new ExpectedError("That document no longer exists");

  const doc: ExpenseDoc = {
    ...(row as unknown as ExpenseDoc),
    amount: row.amount === null ? null : Number(row.amount),
    lines: Array.isArray(row.lines)
      ? (row.lines as ExpenseDocumentLine[]).map((line) => ({ ...line, amount: Number(line.amount) }))
      : [],
  };

  const { data: expense, error: expenseError } = await supabase
    .from("recurring_expenses")
    .select(EXPENSE_COLUMNS)
    .eq("id", doc.recurring_expense_id)
    .single();
  if (expenseError) throw expenseError;

  return { doc, expense: expense as RecurringExpense };
}

function cents(value: number): number {
  return Math.round(value * 100);
}

async function writeLog(
  supabase: SupabaseClient,
  values: Record<string, unknown>,
) {
  // The attempt history is what you need when reconciling with AADE, so a
  // failed log write is not allowed to hide the outcome: it's best effort.
  await supabase.from("mydata_submission_log").insert(values);
}

export async function submitExpenseDocument(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { doc, expense } = await loadDocument(supabase, id);

  if (doc.mark || !["draft", "failed"].includes(doc.status)) {
    throw new ExpectedError("Only a draft or a failed document can be sent");
  }
  if (!doc.payment_date) {
    throw new ExpectedError("Enter the date of the bank payment first");
  }
  if (doc.lines.length === 0) {
    throw new ExpectedError("Add at least one line before sending");
  }
  const linesTotal = doc.lines.reduce((sum, line) => sum + cents(line.amount), 0);
  if (doc.amount === null || linesTotal !== cents(doc.amount)) {
    throw new ExpectedError("The lines don't add up to the amount: save the draft again");
  }
  if (NEEDS_ISSUER.has(expense.invoice_type) && !expense.counterpart_afm) {
    throw new ExpectedError(
      `Add the ΑΦΜ of who you pay for ${expense.label} in Setup before sending`,
    );
  }

  const { data: profile } = await supabase
    .from("business_profile")
    .select("afm")
    .eq("id", 1)
    .maybeSingle();
  if (!profile?.afm) {
    throw new ExpectedError("Add your business ΑΦΜ in the Business tab before sending to myDATA");
  }

  const environment = await getActiveMyDataEnvironment();
  if (environment === "production") assertMyDataProductionAllowed();

  const xml = buildExpenseInvoiceXml({
    doc,
    expense,
    business: { afm: profile.afm },
  });
  const sent = await sendInvoiceXml(xml, environment);
  // parseMyDataResponse words its errors for receipts.
  const result = sent.ok ? sent : { ...sent, error: sent.error.replace("rejected the receipt", "rejected the document") };

  await writeLog(supabase, {
    expense_document_id: doc.id,
    kind: "submit",
    environment,
    success: result.ok,
    mark: result.ok ? result.mark : null,
    error: result.ok ? result.warning : result.error,
    request_xml: xml.slice(0, 20000),
    raw_response: result.raw.slice(0, 10000),
  });

  const { error } = await supabase
    .from("mydata_expense_documents")
    .update(
      result.ok
        ? {
            status: "sent",
            mark: result.mark,
            uid: result.uid,
            series: profile.afm,
            aa: documentAa(doc.period, doc.seq),
            environment,
            error: result.warning,
            request_xml: xml.slice(0, 20000),
            raw_response: result.raw.slice(0, 20000),
            submitted_at: new Date().toISOString(),
            imported: false,
            updated_at: new Date().toISOString(),
          }
        : {
            status: "failed",
            environment,
            error: result.error,
            request_xml: xml.slice(0, 20000),
            raw_response: result.raw.slice(0, 20000),
            updated_at: new Date().toISOString(),
          },
    )
    .eq("id", doc.id);
  if (error) throw error;

  if (!result.ok) throw new ExpectedError(result.error);
}

/**
 * Cancels a sent document in myDATA (CancelInvoice). Irreversible: the
 * document stays in myDATA as cancelled, with its own cancellation MARK.
 * Works for documents entered by hand in myAADE too, as they were filed
 * under the same ΑΦΜ.
 */
export async function cancelExpenseDocument(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { doc } = await loadDocument(supabase, id);

  if (doc.status !== "sent" || !doc.mark) {
    throw new ExpectedError("Only a document sent to myDATA can be cancelled");
  }

  const environment = await getActiveMyDataEnvironment();
  if (doc.environment && doc.environment !== environment) {
    throw new ExpectedError(
      `This document is in the myDATA ${doc.environment} environment, but ${environment} is active`,
    );
  }
  if (environment === "production") assertMyDataProductionAllowed();

  const result = await cancelInvoice(doc.mark, environment);

  await writeLog(supabase, {
    expense_document_id: doc.id,
    kind: "cancel",
    environment,
    success: result.ok,
    mark: result.ok ? result.cancellationMark : null,
    error: result.ok ? null : result.error,
    raw_response: result.raw.slice(0, 10000),
  });

  if (!result.ok) throw new ExpectedError(result.error);

  const { error } = await supabase
    .from("mydata_expense_documents")
    .update({
      status: "cancelled",
      cancellation_mark: result.cancellationMark,
      updated_at: new Date().toISOString(),
    })
    .eq("id", doc.id);
  if (error) throw error;
}
