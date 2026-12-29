import "server-only";

import { ExpectedError } from "@/lib/expected-error";
import { getDecryptedCredentialForEnvironment } from "@/lib/integrations/credentials";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Transport for AADE myDATA SendInvoices.
 *
 * We self-issue, so we use the ERP channel. Note the paths have NO
 * /myDATAProvider/ prefix - that's the separate Provider channel, and
 * sending there would fail. Endpoints are from AADE's own test-URL sheet
 * (docs/mydata-integration.md), not from web search, which had this wrong.
 *
 * Production sits under a /myDATA path prefix (confirmed against the
 * official §4.2.1 doc screenshot, 2026-09-01, after a receipt got a real
 * HTTP 404 in production without it); sandbox has no such prefix. Every
 * ERP call must go through baseUrl() below rather than ENDPOINTS directly,
 * or it'll silently 404 in production the same way.
 */

const ENDPOINTS = {
  sandbox: "https://mydataapidev.aade.gr",
  production: "https://mydatapi.aade.gr",
} as const;

/**
 * Sandbox-only rule for every environment except the real production
 * deployment. This is a hard rule in code, not a setting: even when
 * integration_settings.active_environment says "production", a local dev
 * server, a Vercel preview or a test run must never file a real document
 * with AADE. Only a build that is BOTH a production Node build AND
 * deployed by Vercel as the production environment may reach
 * mydatapi.aade.gr.
 */
export function isMyDataProductionAllowed(): boolean {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.NODE_ENV === "production"
  );
}

export const MYDATA_PRODUCTION_DISABLED_MESSAGE =
  "myDATA production is disabled in this environment - only the myDATA sandbox can be used outside the live site.";

/** Throws unless this deployment may reach myDATA production. */
export function assertMyDataProductionAllowed(): void {
  if (!isMyDataProductionAllowed()) {
    throw new ExpectedError(MYDATA_PRODUCTION_DISABLED_MESSAGE);
  }
}

/**
 * The stricter check for receipts created by an online (Viva) payment:
 * on top of assertMyDataProductionAllowed, Viva itself must be live. A
 * demo-mode payment is not real money, so its receipt must never be filed
 * as a real document, even from the production deployment.
 */
export function assertOnlinePaymentMyDataProductionAllowed(): void {
  assertMyDataProductionAllowed();
  if (process.env.VIVA_ENVIRONMENT !== "live") {
    throw new ExpectedError(
      "myDATA production is disabled for online payments while Viva Wallet is not in live mode.",
    );
  }
}

/**
 * The ONLY way to build a myDATA URL. Every request that would reach the
 * production host goes through assertMyDataProductionAllowed() here, so
 * no call site can forget it.
 */
function baseUrl(environment: "sandbox" | "production"): string {
  if (environment === "production") {
    assertMyDataProductionAllowed();
    return `${ENDPOINTS.production}/myDATA`;
  }
  return ENDPOINTS.sandbox;
}

const PROVIDER = "aade_mydata";

export interface MyDataSuccess {
  ok: true;
  mark: string;
  uid: string | null;
  qrUrl: string | null;
  /** Raw response body, for the audit trail - see mydata_submission_log. */
  raw: string;
  /**
   * A non-empty <code>/<message> segment found alongside a MARK, even
   * though the top-level status read as accepted - AADE returning a MARK
   * is not proof the whole response was clean (2026-09-01: a receipt got
   * a real MARK/UID that never surfaced in RequestTransmittedDocs or the
   * myDATA portal). Null when the response carried no such segment.
   */
  warning: string | null;
}

export interface MyDataFailure {
  ok: false;
  /** Safe to persist and show - never contains credentials. */
  error: string;
  /** Raw response body, empty when the request never got a response at all. */
  raw: string;
}

export type MyDataResult = MyDataSuccess | MyDataFailure;

/** Pulls a single tagged value out of AADE's ResponseDoc, namespace-agnostic. */
function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(
    new RegExp(`<(?:[a-zA-Z0-9]+:)?${tag}>([^<]*)</(?:[a-zA-Z0-9]+:)?${tag}>`),
  );
  return match ? match[1].trim() : null;
}

function extractAllTags(xml: string, tag: string): string[] {
  const matches = xml.matchAll(
    new RegExp(
      `<(?:[a-zA-Z0-9]+:)?${tag}>([^<]*)</(?:[a-zA-Z0-9]+:)?${tag}>`,
      "g",
    ),
  );
  return [...matches].map((match) => match[1].trim());
}

/**
 * Pulls every <tag>...</tag> INNER XML (not just leaf text) out of a
 * string, for scoping a nested extraction - e.g. RequestedDoc's
 * <issuer><vatNumber> and <counterpart><vatNumber> share a tag name, so
 * extractTag alone can't tell them apart. Extract the block first, then
 * extractTag *within* that substring. The opening tag may carry attributes
 * (an xmlns, say); a self-closing <tag /> is not a block.
 */
function extractBlocks(xml: string, tag: string): string[] {
  const matches = xml.matchAll(
    new RegExp(
      `<(?:[a-zA-Z0-9]+:)?${tag}(?:\\s[^>]*)?(?<!/)>([\\s\\S]*?)</(?:[a-zA-Z0-9]+:)?${tag}>`,
      "g",
    ),
  );
  return [...matches].map((match) => match[1]);
}

/**
 * Like extractBlocks, but returns each OUTER match - the <tag>...</tag>
 * element itself, verbatim, opening and closing tags included.
 */
function extractOuterBlocks(xml: string, tag: string): string[] {
  const matches = xml.matchAll(
    new RegExp(
      `<(?:[a-zA-Z0-9]+:)?${tag}>[\\s\\S]*?</(?:[a-zA-Z0-9]+:)?${tag}>`,
      "g",
    ),
  );
  return [...matches].map((match) => match[0]);
}

function toNumberOrNull(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses a ResponseDoc. AADE returns HTTP 200 even for rejected invoices -
 * the real outcome is in statusCode, so a naive `response.ok` check would
 * record a failed filing as a success.
 */
export function parseMyDataResponse(xml: string): MyDataResult {
  const statusCode = extractTag(xml, "statusCode");

  if (statusCode && statusCode.toLowerCase() !== "success") {
    const codes = extractAllTags(xml, "code");
    const messages = extractAllTags(xml, "message");
    const details = messages.length > 0 ? messages : codes;
    return {
      ok: false,
      error: details.length > 0
        ? `myDATA rejected the receipt: ${details.join("; ")}`
        : `myDATA rejected the receipt (status ${statusCode})`,
      raw: xml,
    };
  }

  const mark = extractTag(xml, "invoiceMark");
  if (!mark) {
    // Without a MARK nothing was actually registered, whatever the status
    // said - treating this as success would be a silent filing gap.
    return {
      ok: false,
      error: "myDATA accepted the request but returned no MARK",
      raw: xml,
    };
  }

  // A MARK being present is not proof the rest of the response was clean -
  // check for an embedded error/warning segment regardless of statusCode,
  // and surface it rather than silently discard it.
  const codes = extractAllTags(xml, "code");
  const messages = extractAllTags(xml, "message");
  const details = messages.length > 0 ? messages : codes;

  return {
    ok: true,
    mark,
    uid: extractTag(xml, "invoiceUid"),
    qrUrl: extractTag(xml, "qrUrl"),
    raw: xml,
    warning:
      details.length > 0
        ? `myDATA returned a MARK but also flagged: ${details.join("; ")}`
        : null,
  };
}

export async function getActiveMyDataEnvironment(): Promise<
  "sandbox" | "production"
> {
  const { data, error } = await createServiceRoleClient()
    .from("integration_settings")
    .select("active_environment, enabled")
    .eq("provider", PROVIDER)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("myDATA integration is not configured");
  if (!data.enabled) {
    throw new Error(
      "myDATA integration is disabled - enable it in the Business tab first",
    );
  }

  return data.active_environment as "sandbox" | "production";
}

/**
 * POSTs one InvoicesDoc. Never logs or returns the credentials, and never
 * interpolates them into an error - lib/secrets.ts also registers
 * decrypted values with the Sentry scrubber as a backstop.
 *
 * `environment` is resolved ONCE and threaded into both the URL and the
 * credential lookup via getDecryptedCredentialForEnvironment. Using the
 * environment-inferring getDecryptedCredential here instead would do a
 * SECOND, independent read of active_environment - if the Business tab's
 * sandbox/production toggle changes between that read and the one above,
 * the URL and the credentials actually sent can disagree (2026-09-02: a
 * receipt built its URL for production but very likely shipped with
 * sandbox credentials from exactly this race, filing it under sandbox
 * with no error, invisible in the production ledger).
 *
 * Callers that already read the environment (submitReceiptToMyData, which
 * also records it on the receipt and the log) pass it in, so the same
 * value is used for the URL, the credentials AND what gets recorded. Only
 * when it is omitted is active_environment read here, once.
 *
 * Throws ExpectedError (before decrypting anything) when the environment
 * is production and this deployment may not reach myDATA production.
 */
export async function sendInvoiceXml(
  xml: string,
  environment?: "sandbox" | "production",
): Promise<MyDataResult> {
  const resolvedEnvironment =
    environment ?? (await getActiveMyDataEnvironment());
  return sendInvoiceXmlTo(xml, resolvedEnvironment);
}

async function sendInvoiceXmlTo(
  xml: string,
  environment: "sandbox" | "production",
): Promise<MyDataResult> {
  // Before the credentials are even decrypted: the production guard.
  const url = `${baseUrl(environment)}/SendInvoices`;

  const [userId, subscriptionKey] = await Promise.all([
    getDecryptedCredentialForEnvironment(PROVIDER, "user_id", environment),
    getDecryptedCredentialForEnvironment(
      PROVIDER,
      "subscription_key",
      environment,
    ),
  ]);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "aade-user-id": userId,
        "ocp-apim-subscription-key": subscriptionKey,
        "Content-Type": "application/xml",
      },
      body: xml,
    });
  } catch (error: unknown) {
    // Network-level failure. Deliberately does not echo the error object,
    // which can carry request headers.
    return {
      ok: false,
      error: `Could not reach myDATA (${environment}): ${
        error instanceof Error ? error.message : "network error"
      }`,
      raw: "",
    };
  }

  const body = await response.text();

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: `myDATA rejected the credentials (HTTP ${response.status}) - check the ${environment} user ID and subscription key.`,
      raw: body,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: `myDATA returned HTTP ${response.status}: ${body.slice(0, 500)}`,
      raw: body,
    };
  }

  return parseMyDataResponse(body);
}

export interface RequestedInvoice {
  uid: string;
  mark: string;
  issuerVatNumber: string | null;
  counterpartVatNumber: string | null;
  /** As returned by AADE - yyyy-MM-dd. */
  issueDate: string | null;
  series: string | null;
  aa: string | null;
  invoiceType: string | null;
  currency: string | null;
  totalNetValue: number | null;
  totalVatAmount: number | null;
  totalGrossValue: number | null;
  paymentMethods: { type: number; amount: number }[];
  qrCodeUrl: string | null;
  downloadingInvoiceUrl: string | null;
  /** MARK of the cancellation, when this document was cancelled. */
  cancelledByMark: string | null;
}

/**
 * One χαρακτηρισμός εξόδων submitted separately from its document
 * (InvoiceExpensesClassificationType, §4.2.3).
 */
export interface ExpenseClassification {
  invoiceMark: string;
  classificationMark: string | null;
  /** 1 = rejected, 2 = amounts differ; null when it carries E3 lines. */
  transactionMode: number | null;
}

export type RequestDocsResult =
  | {
      ok: true;
      invoices: RequestedInvoice[];
      classifications: ExpenseClassification[];
    }
  | { ok: false; status?: number; error: string };

/**
 * Parses RequestedDoc's <invoicesDoc><invoice>...</invoice></invoicesDoc>
 * list. Verified against a real production response (2026-08-24): every
 * field here was present in that document, but several are declared
 * optional in the schema (§6.2), so each lookup tolerates being absent
 * rather than throwing.
 */
export function parseRequestedDocs(xml: string): RequestedInvoice[] {
  return extractBlocks(xml, "invoicesDoc").flatMap((invoicesDocXml) =>
    extractBlocks(invoicesDocXml, "invoice").map(parseRequestedInvoice),
  );
}

/** One <invoice>'s INNER xml -> RequestedInvoice. Shared by both parsers. */
function parseRequestedInvoice(invoiceXml: string): RequestedInvoice {
  const issuerBlock = extractBlocks(invoiceXml, "issuer")[0] ?? "";
  const counterpartBlock = extractBlocks(invoiceXml, "counterpart")[0] ?? "";
  const headerBlock = extractBlocks(invoiceXml, "invoiceHeader")[0] ?? "";
  const summaryBlock = extractBlocks(invoiceXml, "invoiceSummary")[0] ?? "";
  const paymentMethods = extractBlocks(invoiceXml, "paymentMethodDetails").map(
    (block) => ({
      type: Number(extractTag(block, "type")),
      amount: Number(extractTag(block, "amount")),
    }),
  );

  return {
    uid: extractTag(invoiceXml, "uid") ?? "",
    mark: extractTag(invoiceXml, "mark") ?? "",
    issuerVatNumber: extractTag(issuerBlock, "vatNumber"),
    counterpartVatNumber: extractTag(counterpartBlock, "vatNumber"),
    issueDate: extractTag(headerBlock, "issueDate"),
    series: extractTag(headerBlock, "series"),
    aa: extractTag(headerBlock, "aa"),
    invoiceType: extractTag(headerBlock, "invoiceType"),
    currency: extractTag(headerBlock, "currency"),
    totalNetValue: toNumberOrNull(extractTag(summaryBlock, "totalNetValue")),
    totalVatAmount: toNumberOrNull(extractTag(summaryBlock, "totalVatAmount")),
    totalGrossValue: toNumberOrNull(
      extractTag(summaryBlock, "totalGrossValue"),
    ),
    paymentMethods,
    qrCodeUrl: extractTag(invoiceXml, "qrCodeUrl"),
    downloadingInvoiceUrl: extractTag(invoiceXml, "downloadingInvoiceUrl"),
    cancelledByMark: extractTag(invoiceXml, "cancelledByMark"),
  };
}

/** The expensesClassificationsDoc list of a RequestedDoc (§6.2). */
export function parseExpenseClassifications(
  xml: string,
): ExpenseClassification[] {
  return extractBlocks(xml, "expensesClassificationsDoc").flatMap((docXml) =>
    extractBlocks(docXml, "expensesInvoiceClassification").flatMap((block) => {
      const invoiceMark = extractTag(block, "invoiceMark");
      if (!invoiceMark) return [];
      return [
        {
          invoiceMark,
          classificationMark: extractTag(block, "classificationMark"),
          transactionMode: toNumberOrNull(extractTag(block, "transactionMode")),
        },
      ];
    }),
  );
}

/** Invoice MARKs in a RequestedDoc's cancelledInvoicesDoc list (§6.2). */
function parseCancelledMarks(xml: string): Map<string, string> {
  return new Map(
    extractBlocks(xml, "cancelledInvoicesDoc").flatMap((docXml) =>
      extractBlocks(docXml, "cancelledInvoice").flatMap((block) => {
        const mark = extractTag(block, "invoiceMark");
        const cancellation = extractTag(block, "cancellationMark");
        return mark && cancellation
          ? ([[mark, cancellation]] as [string, string][])
          : [];
      }),
    ),
  );
}

/**
 * MARKs that have an expense (category2_x) row in a RequestE3Info response
 * (§4.2.11), i.e. that already count as an expense in the E3.
 */
export function parseE3ExpenseMarks(xml: string): string[] {
  const marks = extractBlocks(xml, "E3Info").flatMap((block) => {
    const mark = extractTag(block, "V_Mark");
    const category = extractTag(block, "V_Class_Category");
    return mark && category?.startsWith("category2_") ? [mark] : [];
  });
  return [...new Set(marks)];
}

/** Safety cap on continuation-token pages for any one read. */
const MAX_PAGES = 20;

/**
 * GETs every page of one of AADE's read methods, following the
 * continuation token until none is returned. All or nothing: a failed
 * page, or a token still outstanding after MAX_PAGES, is ok:false, never a
 * partial success - a list that quietly stops short looks complete.
 *
 * The production guard (baseUrl) throws ExpectedError before any
 * credential is decrypted; network/HTTP failures are returned.
 */
async function getAllPages(
  method: "RequestDocs" | "RequestTransmittedDocs" | "RequestE3Info",
  params: Record<string, string | undefined>,
  environment: "sandbox" | "production",
): Promise<
  | { ok: true; pages: string[] }
  | { ok: false; status?: number; error: string; raw: string }
> {
  const base = baseUrl(environment);

  const [userId, subscriptionKey] = await Promise.all([
    getDecryptedCredentialForEnvironment(PROVIDER, "user_id", environment),
    getDecryptedCredentialForEnvironment(
      PROVIDER,
      "subscription_key",
      environment,
    ),
  ]);

  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value) query.set(name, value);
  }

  const pages: string[] = [];
  while (pages.length < MAX_PAGES) {
    let response: Response;
    let body: string;
    try {
      response = await fetch(`${base}/${method}?${query.toString()}`, {
        method: "GET",
        headers: {
          "aade-user-id": userId,
          "ocp-apim-subscription-key": subscriptionKey,
        },
      });
      body = await response.text();
    } catch (error: unknown) {
      return {
        ok: false,
        error: `Could not reach myDATA (${environment}): ${
          error instanceof Error ? error.message : "network error"
        }`,
        raw: "",
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        error: `myDATA rejected the credentials (HTTP ${response.status}) for the ${environment} environment.`,
        raw: body,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `myDATA returned HTTP ${response.status}: ${body.slice(0, 500)}`,
        raw: body,
      };
    }

    pages.push(body);
    const { nextPartitionKey, nextRowKey } = parseContinuationToken(body);
    if (!nextPartitionKey || !nextRowKey) return { ok: true, pages };
    query.set("nextPartitionKey", nextPartitionKey);
    query.set("nextRowKey", nextRowKey);
  }

  return {
    ok: false,
    error: `myDATA ${method} still had more results after ${MAX_PAGES} pages - narrow the date range and try again.`,
    raw: "",
  };
}

function parseContinuationToken(xml: string): {
  nextPartitionKey: string | null;
  nextRowKey: string | null;
} {
  const tokenBlock = extractBlocks(xml, "continuationToken")[0] ?? "";
  return {
    nextPartitionKey: extractTag(tokenBlock, "nextPartitionKey") || null,
    nextRowKey: extractTag(tokenBlock, "nextRowKey") || null,
  };
}

/**
 * GET RequestDocs - documents OTHER parties (suppliers, customers) have
 * submitted to myDATA that reference this business's ΑΦΜ, i.e. what a
 * supplier's own invoice-to-us looks like from AADE's side with no manual
 * upload on our end. `mark` is an exclusive lower bound (same semantics
 * as verifyReceiptMark above) - pass "0" to fetch everything.
 *
 * Also returns any expense characterizations OTHER users submitted (an
 * accountant, say); the business's own come from
 * requestExpenseClassifications.
 *
 * Verified against production (2026-08-24) - see parseRequestedDocs.
 */
export async function requestDocs(params: {
  mark: string;
  dateFrom?: string; // dd/MM/yyyy
  dateTo?: string; // dd/MM/yyyy
  environment: "sandbox" | "production";
}): Promise<RequestDocsResult> {
  const { mark, dateFrom, dateTo, environment } = params;
  const result = await getAllPages(
    "RequestDocs",
    { mark, dateFrom, dateTo },
    environment,
  );
  if (!result.ok) {
    return { ok: false, status: result.status, error: result.error };
  }

  // A cancellation can sit on a different page from its document.
  const cancelled = new Map(
    result.pages.flatMap((page) => [...parseCancelledMarks(page)]),
  );
  return {
    ok: true,
    invoices: result.pages.flatMap(parseRequestedDocs).map((invoice) => ({
      ...invoice,
      cancelledByMark:
        invoice.cancelledByMark ?? cancelled.get(invoice.mark) ?? null,
    })),
    classifications: result.pages.flatMap(parseExpenseClassifications),
  };
}

/**
 * Expense characterizations THIS business submitted
 * (RequestTransmittedDocs, §4.2.7). `mark` is an exclusive lower bound:
 * pass one below the oldest document's MARK, since a characterization's own
 * MARK is always newer than its document's. No date filter: AADE's applies
 * to the issue date, and the spec doesn't say what that means for a
 * characterization.
 */
export async function requestExpenseClassifications(params: {
  mark: string;
  environment: "sandbox" | "production";
}): Promise<
  | { ok: true; classifications: ExpenseClassification[] }
  | { ok: false; error: string }
> {
  const result = await getAllPages(
    "RequestTransmittedDocs",
    { mark: params.mark },
    params.environment,
  );
  if (!result.ok) return { ok: false, error: result.error };
  return {
    ok: true,
    classifications: result.pages.flatMap(parseExpenseClassifications),
  };
}

/**
 * MARKs AADE counts as expenses in the E3 for documents issued in a period
 * (RequestE3Info, §4.2.11; both dates are required there).
 */
export async function requestE3ExpenseMarks(params: {
  dateFrom: string; // dd/MM/yyyy
  dateTo: string; // dd/MM/yyyy
  environment: "sandbox" | "production";
}): Promise<{ ok: true; marks: string[] } | { ok: false; error: string }> {
  const { dateFrom, dateTo, environment } = params;
  const result = await getAllPages(
    "RequestE3Info",
    { dateFrom, dateTo, GroupedPerDay: "false" },
    environment,
  );
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, marks: result.pages.flatMap(parseE3ExpenseMarks) };
}

export interface MyDataVerification {
  found: boolean;
  invoiceType: string | null;
  grossValue: string | null;
}

/**
 * Re-asks AADE whether it actually holds a given MARK, via
 * RequestTransmittedDocs ("documents I myself submitted"). This is what
 * keeps "our database says submitted" and "AADE actually has this
 * filing" from silently drifting apart - a MARK we stored is not proof
 * of anything until confirmed independently.
 *
 * Verifies against the SPECIFIC environment the receipt was filed to,
 * never the currently active one - the two can differ (e.g. after a
 * sandbox -> production cutover), and asking the wrong environment about
 * an old MARK would incorrectly report it missing.
 *
 * mark is an EXCLUSIVE lower bound in AADE's own semantics (spec §4.2.7:
 * "returns entries with MARK greater than the parameter"), so mark-1
 * combined with maxMark=mark bounds the query to exactly this one record.
 */
export async function verifyReceiptMark(
  mark: string,
  environment: "sandbox" | "production",
): Promise<MyDataResult & { verification?: MyDataVerification }> {
  const base = baseUrl(environment);

  const [userId, subscriptionKey] = await Promise.all([
    getDecryptedCredentialForEnvironment(PROVIDER, "user_id", environment),
    getDecryptedCredentialForEnvironment(
      PROVIDER,
      "subscription_key",
      environment,
    ),
  ]);

  const from = (BigInt(mark) - BigInt(1)).toString();
  const url = `${base}/RequestTransmittedDocs?mark=${from}&maxMark=${mark}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        "aade-user-id": userId,
        "ocp-apim-subscription-key": subscriptionKey,
      },
    });
  } catch (error: unknown) {
    return {
      ok: false,
      error: `Could not reach myDATA (${environment}): ${
        error instanceof Error ? error.message : "network error"
      }`,
      raw: "",
    };
  }

  const body = await response.text();

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: `myDATA rejected the credentials (HTTP ${response.status}) for the ${environment} environment.`,
      raw: body,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      error: `myDATA returned HTTP ${response.status}: ${body.slice(0, 500)}`,
      raw: body,
    };
  }

  const found = body.includes(`<mark>${mark}</mark>`);

  return {
    ok: true,
    mark,
    uid: extractTag(body, "uid"),
    qrUrl: extractTag(body, "qrCodeUrl"),
    raw: body,
    // RequestTransmittedDocs' RequestedDoc shape has no error/code segment
    // analogous to SendInvoices' ResponseDoc - nothing to flag here.
    warning: null,
    verification: {
      found,
      invoiceType: found ? extractTag(body, "invoiceType") : null,
      grossValue: found ? extractTag(body, "totalGrossValue") : null,
    },
  };
}

export interface TransmittedInvoice extends RequestedInvoice {
  /** The document's own <invoice>...</invoice> XML, verbatim, for templates/audit. */
  rawXml: string;
}

/**
 * Parses one page of a RequestTransmittedDocs response: the same
 * RequestedDoc shape parseRequestedDocs reads, plus each invoice's
 * verbatim XML, and the continuation token (§4.2.7) when AADE
 * has more results than fit on this page.
 */
export function parseTransmittedDocs(xml: string): {
  documents: TransmittedInvoice[];
  nextPartitionKey: string | null;
  nextRowKey: string | null;
} {
  const documents = extractBlocks(xml, "invoicesDoc").flatMap(
    (invoicesDocXml) =>
      extractOuterBlocks(invoicesDocXml, "invoice").map((rawXml) => {
        const invoiceXml = extractBlocks(rawXml, "invoice")[0] ?? "";
        return { ...parseRequestedInvoice(invoiceXml), rawXml };
      }),
  );

  return { documents, ...parseContinuationToken(xml) };
}

/**
 * GET RequestTransmittedDocs - documents THIS business transmitted to
 * myDATA (§4.2.7), including ones entered by hand in myAADE (e.g. expense
 * documents 13.3 / 14.5 / 16.1), so we can record their MARK and reuse
 * their exact XML shape. Always starts from mark=0 and follows AADE's
 * continuation token (nextPartitionKey/nextRowKey) until none is returned,
 * capped at MAX_PAGES pages - hitting the cap with a token
 * still outstanding is reported as ok:false, never as a partial success.
 *
 * Same conventions as requestDocs: the production guard (baseUrl) throws
 * ExpectedError before any credential is decrypted; network/HTTP failures
 * are returned as ok:false rather than thrown.
 */
export async function requestTransmittedDocs(params: {
  dateFrom?: string; // dd/MM/yyyy
  dateTo?: string; // dd/MM/yyyy
  invType?: string; // e.g. "16.1"
  environment: "sandbox" | "production";
}): Promise<
  | { ok: true; documents: TransmittedInvoice[] }
  | { ok: false; error: string; raw: string }
> {
  const { dateFrom, dateTo, invType, environment } = params;
  const result = await getAllPages(
    "RequestTransmittedDocs",
    { mark: "0", dateFrom, dateTo, invType },
    environment,
  );
  if (!result.ok) return { ok: false, error: result.error, raw: result.raw };
  return {
    ok: true,
    documents: result.pages.flatMap(
      (page) => parseTransmittedDocs(page).documents,
    ),
  };
}

export type MyDataCancelResult =
  | { ok: true; cancellationMark: string; raw: string }
  | { ok: false; error: string; raw: string };

/**
 * POST CancelInvoice (§4.2.2) - cancels a document THIS business filed,
 * identified by its MARK. IRREVERSIBLE: a cancelled document cannot be
 * un-cancelled, only re-filed as a new document with a new MARK.
 *
 * The cancellation is itself a filing and gets its own MARK - the
 * cancellationMark returned here, which is what to record. The original
 * document is NOT deleted: it stays in myDATA, marked as cancelled (it
 * then carries cancelledByMark in RequestTransmittedDocs).
 *
 * Like SendInvoices, AADE answers HTTP 200 even when it refuses, so the
 * outcome is read from the ResponseDoc's statusCode. Same conventions as
 * the other ERP calls: the URL goes through baseUrl(), so the production
 * guard throws ExpectedError before any credential is decrypted; network
 * and HTTP failures are returned as ok:false rather than thrown.
 */
export async function cancelInvoice(
  mark: string,
  environment: "sandbox" | "production",
): Promise<MyDataCancelResult> {
  // Validated before anything else - a malformed MARK must never reach
  // AADE, and must not cost a credential decrypt either.
  if (!/^\d{1,20}$/.test(mark)) {
    throw new ExpectedError("Not a valid MARK");
  }

  // Before the credentials are even decrypted: the production guard.
  const url = `${baseUrl(environment)}/CancelInvoice?mark=${encodeURIComponent(mark)}`;

  const [userId, subscriptionKey] = await Promise.all([
    getDecryptedCredentialForEnvironment(PROVIDER, "user_id", environment),
    getDecryptedCredentialForEnvironment(
      PROVIDER,
      "subscription_key",
      environment,
    ),
  ]);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "aade-user-id": userId,
        "ocp-apim-subscription-key": subscriptionKey,
      },
    });
  } catch (error: unknown) {
    // Deliberately does not echo the error object, which can carry
    // request headers.
    return {
      ok: false,
      error: `Could not reach myDATA (${environment}): ${
        error instanceof Error ? error.message : "network error"
      }`,
      raw: "",
    };
  }

  const body = await response.text();

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: `myDATA rejected the credentials (HTTP ${response.status}) - check the ${environment} user ID and subscription key.`,
      raw: body,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: `myDATA returned HTTP ${response.status}: ${body.slice(0, 500)}`,
      raw: body,
    };
  }

  const statusCode = extractTag(body, "statusCode");
  if (!statusCode || statusCode.toLowerCase() !== "success") {
    const messages = extractAllTags(body, "message");
    const codes = extractAllTags(body, "code");
    const details = messages.length > 0 ? messages : codes;
    return {
      ok: false,
      error: details.length > 0
        ? `myDATA refused the cancellation: ${details.join("; ")}`
        : `myDATA refused the cancellation (status ${statusCode ?? "missing"})`,
      raw: body,
    };
  }

  const cancellationMark = extractTag(body, "cancellationMark");
  if (!cancellationMark) {
    return {
      ok: false,
      error: "myDATA accepted the cancellation but returned no cancellation MARK",
      raw: body,
    };
  }

  return { ok: true, cancellationMark, raw: body };
}
