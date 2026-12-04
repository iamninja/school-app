"use server";

import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import { getActiveMyDataEnvironment, requestTransmittedDocs } from "@/lib/mydata/client";
import { cancelExpenseDocument, submitExpenseDocument } from "@/lib/mydata/submit-expense";
import { planExpenseImport } from "@/lib/mydata/expense-import";
import {
  classifyProofLinkResponse,
  shouldFetchProofLink,
  type ProofLinkCheck,
} from "@/lib/mydata/proof-link";
import { EXPENSE_E3_CODES } from "@/lib/mydata/expense-months";
import { athensToday } from "@/lib/push/athens-time";
import type {
  ExpenseDocumentLine,
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";

/**
 * Recurring expenses the business sends to myDATA itself (rent,
 * κοινόχρηστα, e-ΕΦΚΑ). This file covers tracking: the setup, drafts,
 * skipped months, importing documents entered by hand in myAADE, and
 * sending, cancelling and correcting them from here (lib/mydata/submit-expense).
 */

const RECURRING_COLUMNS =
  "id, kind, label, invoice_type, expense_category, e3_code, counterpart_afm, counterpart_name, default_amount, starts_on, active";
const DOCUMENT_COLUMNS =
  "id, recurring_expense_id, period, seq, status, amount, payment_date, proof_reference, proof_url, notes, series, aa, mark, uid, environment, error, cancellation_mark, submitted_at, imported, lines";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function requireTeacherSession(): Promise<Supabase> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }

  await requireTeacher(supabase, user.id);
  return supabase;
}

function toNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function recurringFromRow(row: Record<string, unknown>): RecurringExpense {
  return { ...(row as unknown as RecurringExpense), default_amount: toNumber(row.default_amount) };
}

function linesFromRow(value: unknown): ExpenseDocumentLine[] {
  if (!Array.isArray(value)) return [];
  return value.map((line: Record<string, unknown>) => ({
    label: String(line.label ?? ""),
    e3_code: String(line.e3_code ?? ""),
    amount: Number(line.amount),
  }));
}

function documentFromRow(row: Record<string, unknown>): MyDataExpenseDocument {
  return {
    ...(row as unknown as MyDataExpenseDocument),
    amount: toNumber(row.amount),
    lines: linesFromRow(row.lines),
  };
}

function isMonthStart(value: string): boolean {
  return /^\d{4}-\d{2}-01$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** An optional https link (e.g. Google Drive) to the proof of payment. */
function normalizeProofUrl(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ExpectedError("The proof link isn't a valid web address");
  }
  if (url.protocol !== "https:") {
    throw new ExpectedError("The proof link must start with https://");
  }
  if (trimmed.length > 1000) {
    throw new ExpectedError("The proof link is too long");
  }
  return trimmed;
}

function optionalText(value: string | undefined, max: number, label: string): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new ExpectedError(`${label} is too long (up to ${max} characters)`);
  }
  return trimmed;
}

export interface ExpenseMonthsData {
  recurring: RecurringExpense[];
  documents: MyDataExpenseDocument[];
  /** Where "Send to myDATA" goes right now; null when myDATA is off. */
  environment?: "sandbox" | "production" | null;
}

export async function listExpenseMonthsAction(): Promise<ExpenseMonthsData> {
  const supabase = await requireTeacherSession();
  return loadExpenseMonths(supabase);
}

const KIND_ORDER = ["rent", "common_charges", "efka"];

function kindOrder(kind: string): number {
  const index = KIND_ORDER.indexOf(kind);
  return index === -1 ? KIND_ORDER.length : index;
}

async function loadExpenseMonths(supabase: Supabase): Promise<ExpenseMonthsData> {
  const [recurring, documents] = await Promise.all([
    supabase.from("recurring_expenses").select(RECURRING_COLUMNS).order("created_at"),
    supabase
      .from("mydata_expense_documents")
      .select(DOCUMENT_COLUMNS)
      .order("period", { ascending: false })
      .order("seq"),
  ]);
  if (recurring.error) throw recurring.error;
  if (documents.error) throw documents.error;
  const environment = await getActiveMyDataEnvironment().catch(() => null);
  return {
    // A fixed column order: the three rows share one created_at (seeded
    // together), so the database order alone isn't stable.
    recurring: (recurring.data ?? [])
      .map(recurringFromRow)
      .sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind)),
    documents: (documents.data ?? []).map(documentFromRow),
    environment,
  };
}

export interface RecurringExpenseInput {
  counterpartAfm?: string;
  counterpartName?: string;
  defaultAmount?: number | null;
  startsOn?: string;
  active?: boolean;
}

export async function updateRecurringExpenseAction(
  id: string,
  input: RecurringExpenseInput,
): Promise<RecurringExpense> {
  const supabase = await requireTeacherSession();

  const afm = (input.counterpartAfm ?? "").trim();
  if (afm && !/^\d{9}$/.test(afm)) {
    throw new ExpectedError("The ΑΦΜ must be 9 digits");
  }
  const amount = input.defaultAmount ?? null;
  if (amount !== null && (!Number.isFinite(amount) || amount <= 0)) {
    throw new ExpectedError("The usual amount must be greater than zero");
  }
  if (input.startsOn !== undefined && !isMonthStart(input.startsOn)) {
    throw new ExpectedError("The first month must be the 1st of a month");
  }

  const values: Record<string, unknown> = {
    counterpart_afm: afm || null,
    counterpart_name: optionalText(input.counterpartName, 200, "The name"),
    default_amount: amount,
    updated_at: new Date().toISOString(),
  };
  if (input.startsOn !== undefined) values.starts_on = input.startsOn;
  if (input.active !== undefined) values.active = input.active;

  const { data, error } = await supabase
    .from("recurring_expenses")
    .update(values)
    .eq("id", id)
    .select(RECURRING_COLUMNS)
    .single();
  if (error) throw error;
  return recurringFromRow(data);
}

export interface ExpenseLineInput {
  label: string;
  e3Code: string;
  amount: number;
}

export interface ExpenseDraftInput {
  recurringExpenseId: string;
  period: string;
  seq?: number;
  /** One per invoiceDetails line; the document's amount is their total. */
  lines: ExpenseLineInput[];
  paymentDate: string;
  proofReference?: string;
  proofUrl?: string;
  notes?: string;
}

async function findDocument(
  supabase: Supabase,
  recurringExpenseId: string,
  period: string,
  seq: number,
): Promise<MyDataExpenseDocument | null> {
  const { data, error } = await supabase
    .from("mydata_expense_documents")
    .select(DOCUMENT_COLUMNS)
    .eq("recurring_expense_id", recurringExpenseId)
    .eq("period", period)
    .eq("seq", seq)
    .maybeSingle();
  if (error) throw error;
  return data ? documentFromRow(data) : null;
}

function cleanLines(input: ExpenseLineInput[] | undefined): ExpenseDocumentLine[] {
  const lines = input ?? [];
  if (lines.length === 0) {
    throw new ExpectedError("Add at least one line");
  }
  if (lines.length > 10) {
    throw new ExpectedError("Up to 10 lines");
  }
  return lines.map((line) => {
    const label = line.label.trim();
    if (!label || label.length > 60) {
      throw new ExpectedError("Each line needs a short description (up to 60 characters)");
    }
    if (!(EXPENSE_E3_CODES as readonly string[]).includes(line.e3Code)) {
      throw new ExpectedError("Pick an E3 code for each line");
    }
    if (!Number.isFinite(line.amount) || line.amount <= 0) {
      throw new ExpectedError("Each line's amount must be greater than zero");
    }
    return { label, e3_code: line.e3Code, amount: Math.round(line.amount * 100) / 100 };
  });
}

/** A sent document is a filing: only myDATA cancellation can change it. */
function assertEditable(doc: MyDataExpenseDocument | null) {
  if (doc && (doc.status === "sent" || doc.mark)) {
    throw new ExpectedError("This month is already in myDATA and can't be edited here");
  }
}

export async function saveExpenseDraftAction(
  input: ExpenseDraftInput,
): Promise<MyDataExpenseDocument> {
  const supabase = await requireTeacherSession();
  const seq = input.seq ?? 1;

  if (!isMonthStart(input.period)) {
    throw new ExpectedError("Pick a month");
  }
  const lines = cleanLines(input.lines);
  if (!isDate(input.paymentDate)) {
    throw new ExpectedError("Enter the date of the bank payment");
  }
  if (input.paymentDate > athensToday()) {
    throw new ExpectedError("The payment date can't be in the future");
  }

  const existing = await findDocument(supabase, input.recurringExpenseId, input.period, seq);
  assertEditable(existing);

  const values = {
    recurring_expense_id: input.recurringExpenseId,
    period: input.period,
    seq,
    status: "draft",
    amount: lines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0) / 100,
    lines,
    payment_date: input.paymentDate,
    proof_reference: optionalText(input.proofReference, 200, "The bank reference"),
    proof_url: normalizeProofUrl(input.proofUrl),
    notes: optionalText(input.notes, 500, "The notes"),
    error: null,
    updated_at: new Date().toISOString(),
  };

  const query = existing
    ? supabase.from("mydata_expense_documents").update(values).eq("id", existing.id)
    : supabase.from("mydata_expense_documents").insert(values);
  const { data, error } = await query.select(DOCUMENT_COLUMNS).single();
  if (error) throw error;
  return documentFromRow(data);
}

/** Marks a month as having no payment (κοινόχρηστα aren't always monthly). */
export async function skipExpenseMonthAction(
  recurringExpenseId: string,
  period: string,
): Promise<MyDataExpenseDocument> {
  const supabase = await requireTeacherSession();
  if (!isMonthStart(period)) {
    throw new ExpectedError("Pick a month");
  }

  const existing = await findDocument(supabase, recurringExpenseId, period, 1);
  assertEditable(existing);

  const values = {
    recurring_expense_id: recurringExpenseId,
    period,
    seq: 1,
    status: "skipped",
    error: null,
    updated_at: new Date().toISOString(),
  };
  const query = existing
    ? supabase.from("mydata_expense_documents").update(values).eq("id", existing.id)
    : supabase.from("mydata_expense_documents").insert(values);
  const { data, error } = await query.select(DOCUMENT_COLUMNS).single();
  if (error) throw error;
  return documentFromRow(data);
}

/**
 * Removes a draft or skipped row (undo a skip, discard a draft). Sent and
 * cancelled documents stay: they are part of the myDATA record.
 */
export async function deleteExpenseDocumentAction(id: string): Promise<void> {
  const supabase = await requireTeacherSession();
  const { data, error } = await supabase
    .from("mydata_expense_documents")
    .select("id, status, mark")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  if (data.mark || !["draft", "skipped", "failed"].includes(data.status)) {
    throw new ExpectedError("Documents already in myDATA can't be removed");
  }
  const removed = await supabase.from("mydata_expense_documents").delete().eq("id", id);
  if (removed.error) throw removed.error;
}

function toAadeDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

export interface ExpenseImportResult {
  imported: number;
  /** Documents already on file, moved to the month their AA gives. */
  moved: number;
  alreadyOnFile: number;
  ignored: number;
  data: ExpenseMonthsData;
}

/**
 * Brings in rent / κοινόχρηστα / e-ΕΦΚΑ documents entered by hand in
 * myAADE (RequestTransmittedDocs). Read-only on AADE's side. Always
 * production, like listMyDataDocumentsAction: hand-entered documents only
 * exist there, and the production guard still refuses it outside the
 * live site.
 */
export async function importExpensesFromMyDataAction(): Promise<ExpenseImportResult> {
  const supabase = await requireTeacherSession();
  const current = await loadExpenseMonths(supabase);
  if (current.recurring.length === 0) {
    throw new ExpectedError("No recurring expenses are set up");
  }

  const from = current.recurring.map((expense) => expense.starts_on).sort()[0];
  const today = athensToday();

  const result = await requestTransmittedDocs({
    dateFrom: toAadeDate(from),
    dateTo: toAadeDate(today),
    environment: "production",
  });
  if (!result.ok) {
    throw new ExpectedError(result.error || "Could not reach myDATA");
  }

  const plan = planExpenseImport(result.documents, current.recurring, current.documents);
  const now = new Date().toISOString();
  const moves = plan.changes.filter((change) => change.kind === "move");
  const fills = plan.changes.filter((change) => change.kind === "fill");
  // Park moved rows on spare seqs first, so moves that swap months (or
  // shift a chain of months by one) never trip the unique (expense,
  // period, seq) constraint halfway through.
  for (const [index, move] of moves.entries()) {
    const parked = await supabase
      .from("mydata_expense_documents")
      .update({ seq: 99 - index, updated_at: now })
      .eq("id", move.id);
    if (parked.error) throw parked.error;
  }
  for (const change of plan.changes) {
    const write =
      change.kind === "insert"
        ? await supabase.from("mydata_expense_documents").insert(change.values)
        : await supabase
            .from("mydata_expense_documents")
            .update({ ...change.values, updated_at: now })
            .eq("id", change.id);
    if (write.error) throw write.error;
  }
  for (const issuer of plan.issuers) {
    const write = await supabase
      .from("recurring_expenses")
      .update({ counterpart_afm: issuer.counterpartAfm, updated_at: now })
      .eq("id", issuer.id)
      .is("counterpart_afm", null);
    if (write.error) throw write.error;
  }

  const changed = plan.changes.length > 0 || plan.issuers.length > 0;
  return {
    imported: plan.changes.length - moves.length - fills.length,
    moved: moves.length,
    alreadyOnFile: plan.alreadyOnFile,
    ignored: plan.ignored,
    data: changed ? await loadExpenseMonths(supabase) : current,
  };
}

export interface ExpenseSendResult {
  data: ExpenseMonthsData;
  /** AADE's rejection, also saved on the document (now "failed"). */
  error: string | null;
}

/** Sends a draft (or a failed one again) to myDATA. */
export async function sendExpenseDocumentAction(id: string): Promise<ExpenseSendResult> {
  const supabase = await requireTeacherSession();
  let error: string | null = null;
  try {
    await submitExpenseDocument(supabase, id);
  } catch (caught) {
    if (!(caught instanceof ExpectedError)) throw caught;
    error = caught.message;
  }
  return { data: await loadExpenseMonths(supabase), error };
}

/** Cancels a sent document in myDATA (irreversible); returns the fresh data. */
export async function cancelExpenseDocumentAction(id: string): Promise<ExpenseMonthsData> {
  const supabase = await requireTeacherSession();
  await cancelExpenseDocument(supabase, id);
  return loadExpenseMonths(supabase);
}

/**
 * Checks a proof-of-payment link the way a stranger would see it (no
 * cookies): a private Drive file is what we want for a bank statement. See
 * lib/mydata/proof-link.ts. Only drive.google.com / docs.google.com are
 * fetched; anything else is reported as "not_drive" without a request.
 */
export async function checkProofLinkAction(url: string): Promise<ProofLinkCheck> {
  await requireTeacherSession();
  const trimmed = url.trim();
  if (!shouldFetchProofLink(trimmed)) return { status: "not_drive" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(trimmed, {
      method: "GET",
      redirect: "follow",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    // Only the final URL and status matter.
    response.body?.cancel().catch(() => {});
    return classifyProofLinkResponse(response.url, response.status);
  } catch {
    return { status: "unreachable" };
  } finally {
    clearTimeout(timeout);
  }
}
