import "server-only";
import { logVivaCall, type VivaLogContext, type VivaLogKind } from "./log";

/**
 * Viva Wallet Smart Checkout transport. Server-only: it holds the OAuth
 * client secret and the merchant API key.
 *
 * Hosts and paths checked against developer.viva.com on 2026-11-30:
 * - OAuth token (client credentials, Basic client_id:client_secret):
 *     demo https://demo-accounts.vivapayments.com/connect/token
 *     live https://accounts.vivapayments.com/connect/token
 * - Create payment order:   POST {api}/checkout/v2/orders
 * - Retrieve transaction:   GET  {api}/checkout/v2/transactions/{id}
 * - Retrieve webhook key:   GET  {api}/acquiring/v1/webhooks/token (Bearer)
 *     The older Basic-auth endpoint ({checkout}/api/messages/config/token,
 *     merchantId:apiKey) is marked DEPRECATED in Viva's API reference, so
 *     it is not used here.
 *     api: demo https://demo-api.vivapayments.com, live https://api.vivapayments.com
 * - Smart Checkout redirect: {checkout}/web/checkout?ref={orderCode}
 *     checkout: demo https://demo.vivapayments.com, live https://www.vivapayments.com
 *
 * Order codes are 16-digit numbers, larger than Number.MAX_SAFE_INTEGER.
 * Viva's own docs warn to keep them as strings, so every order code here is
 * read straight from the raw response text and never goes through
 * JSON.parse as a number.
 */

export type VivaEnvironment = "demo" | "live";

interface VivaConfig {
  environment: VivaEnvironment;
  merchantId: string;
  apiKey: string;
  clientId: string;
  clientSecret: string;
  sourceCode: string;
}

const HOSTS = {
  demo: {
    accounts: "https://demo-accounts.vivapayments.com",
    api: "https://demo-api.vivapayments.com",
    checkout: "https://demo.vivapayments.com",
  },
  live: {
    accounts: "https://accounts.vivapayments.com",
    api: "https://api.vivapayments.com",
    checkout: "https://www.vivapayments.com",
  },
} as const;

/** How long a payment order stays payable on Smart Checkout (Viva default: 1800). */
export const PAYMENT_TIMEOUT_SECONDS = 3600;

/** Refresh the token this long before Viva says it expires. */
const TOKEN_REFRESH_MARGIN_MS = 60_000;

/** Viva's documented limit for customerTrns / merchantTrns. */
const MAX_TRNS_LENGTH = 2048;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_CODE_PATTERN = /^\d{1,20}$/;

/**
 * A failed call to Viva. The message is safe to log: it never contains the
 * client secret, the API key or the access token.
 */
export class VivaError extends Error {
  status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "VivaError";
    this.status = status;
  }
}

function readConfig(): VivaConfig | null {
  const environment = process.env.VIVA_ENVIRONMENT;
  const merchantId = process.env.VIVA_MERCHANT_ID;
  const apiKey = process.env.VIVA_API_KEY;
  const clientId = process.env.VIVA_CLIENT_ID;
  const clientSecret = process.env.VIVA_CLIENT_SECRET;
  const sourceCode = process.env.VIVA_SOURCE_CODE;

  if (environment !== "demo" && environment !== "live") return null;
  if (!merchantId || !apiKey || !clientId || !clientSecret || !sourceCode) {
    return null;
  }

  return { environment, merchantId, apiKey, clientId, clientSecret, sourceCode };
}

/**
 * True only when every VIVA_* variable is set and VIVA_ENVIRONMENT is
 * exactly "demo" or "live". The payment UI is hidden otherwise.
 */
export function isVivaConfigured(): boolean {
  return readConfig() !== null;
}

const VIVA_ENV_VARS = [
  "VIVA_ENVIRONMENT",
  "VIVA_MERCHANT_ID",
  "VIVA_API_KEY",
  "VIVA_CLIENT_ID",
  "VIVA_CLIENT_SECRET",
  "VIVA_SOURCE_CODE",
] as const;

/** What the teacher's status card may see: never a secret. */
export interface VivaPublicStatus {
  configured: boolean;
  environment: VivaEnvironment | null;
  /** The Merchant ID with all but its last 4 characters hidden. */
  merchantIdMasked: string | null;
  sourceCode: string | null;
  /** Names (not values) of VIVA_* variables that are missing or invalid. */
  missing: string[];
}

export function getVivaPublicStatus(): VivaPublicStatus {
  const missing: string[] = VIVA_ENV_VARS.filter((name) => !process.env[name]);
  const environment = process.env.VIVA_ENVIRONMENT;
  if (environment && environment !== "demo" && environment !== "live") {
    missing.unshift("VIVA_ENVIRONMENT (must be demo or live)");
  }
  const config = readConfig();
  const merchantId = process.env.VIVA_MERCHANT_ID ?? "";
  return {
    configured: config !== null,
    environment: environment === "demo" || environment === "live" ? environment : null,
    merchantIdMasked: merchantId
      ? `${"•".repeat(Math.max(0, Math.min(merchantId.length - 4, 8)))}${merchantId.slice(-4)}`
      : null,
    sourceCode: process.env.VIVA_SOURCE_CODE || null,
    missing,
  };
}

function getConfig(): VivaConfig {
  const config = readConfig();
  if (!config) {
    throw new VivaError("Viva Wallet is not configured");
  }
  return config;
}

/** The Viva environment in use, or null when Viva is not configured. */
export function getVivaEnvironment(): VivaEnvironment | null {
  return readConfig()?.environment ?? null;
}

// ---------------------------------------------------------------------------
// OAuth token
// ---------------------------------------------------------------------------

interface CachedToken {
  /** Which credentials the token belongs to, so a config change never reuses it. */
  cacheKey: string;
  accessToken: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;
let inFlightToken: { cacheKey: string; promise: Promise<string> } | null = null;

/** Test hook: forget any cached or in-flight token. */
export function resetVivaTokenCache(): void {
  cachedToken = null;
  inFlightToken = null;
}

function tokenCacheKey(config: VivaConfig): string {
  return `${config.environment}:${config.clientId}`;
}

async function requestAccessToken(config: VivaConfig): Promise<string> {
  const basic = Buffer.from(
    `${config.clientId}:${config.clientSecret}`,
  ).toString("base64");

  // The token response is a secret: it is logged by status only, never its body.
  const startedAt = Date.now();
  const logToken = (success: boolean, httpStatus: number | null, error?: string) =>
    logVivaCall({
      kind: "token",
      environment: config.environment,
      httpStatus,
      durationMs: Date.now() - startedAt,
      success,
      error,
    });

  let response: Response;
  try {
    response = await fetch(`${HOSTS[config.environment].accounts}/connect/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
      cache: "no-store",
    });
  } catch (error: unknown) {
    // Never echo the error object: it can carry request headers.
    const message = `Could not reach Viva (${config.environment}) for a token: ${
      error instanceof Error ? error.message : "network error"
    }`;
    await logToken(false, null, message);
    throw new VivaError(message);
  }

  if (!response.ok) {
    const message = `Viva refused the token request (HTTP ${response.status}) - check VIVA_CLIENT_ID and VIVA_CLIENT_SECRET`;
    await logToken(false, response.status, message);
    throw new VivaError(message, response.status);
  }
  await logToken(true, response.status);

  let body: { access_token?: unknown; expires_in?: unknown };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new VivaError("Viva returned an unreadable token response", response.status);
  }

  if (typeof body.access_token !== "string" || body.access_token === "") {
    throw new VivaError("Viva returned no access token", response.status);
  }

  const expiresInSeconds =
    typeof body.expires_in === "number" && body.expires_in > 0
      ? body.expires_in
      : 3600;

  cachedToken = {
    cacheKey: tokenCacheKey(config),
    accessToken: body.access_token,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };

  return body.access_token;
}

/**
 * A client-credentials access token, cached in memory until shortly before
 * it expires. Concurrent callers share one request.
 */
export async function getAccessToken(): Promise<string> {
  const config = getConfig();
  const cacheKey = tokenCacheKey(config);

  if (
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    Date.now() < cachedToken.expiresAt - TOKEN_REFRESH_MARGIN_MS
  ) {
    return cachedToken.accessToken;
  }

  if (inFlightToken && inFlightToken.cacheKey === cacheKey) {
    return inFlightToken.promise;
  }

  const promise = requestAccessToken(config).finally(() => {
    if (inFlightToken?.promise === promise) inFlightToken = null;
  });
  inFlightToken = { cacheKey, promise };
  return promise;
}

/**
 * GET/POST to the Viva API host with the Bearer token. Returns the raw
 * body text so callers can read order codes without losing precision.
 */
async function apiRequest(
  path: string,
  init: { method: "GET" | "POST"; json?: unknown },
  description: string,
  log: {
    kind: VivaLogKind;
    context?: VivaLogContext;
    /** False when the response carries a secret (the webhook key). */
    logResponseBody?: boolean;
    /**
     * Context only known from the response (the order code of a looked-up
     * transaction), so the row links to its order in the Details view.
     */
    contextFromResponse?: (body: string) => VivaLogContext;
  },
): Promise<string> {
  const config = getConfig();
  const token = await getAccessToken();
  const startedAt = Date.now();
  const writeLog = (
    success: boolean,
    httpStatus: number | null,
    response: string | undefined,
    error?: string,
  ) =>
    logVivaCall({
      ...log.context,
      ...(response && log.contextFromResponse ? log.contextFromResponse(response) : {}),
      kind: log.kind,
      environment: config.environment,
      httpStatus,
      durationMs: Date.now() - startedAt,
      success,
      error,
      requestBody: init.json,
      response: log.logResponseBody === false ? undefined : response,
    });

  let response: Response;
  try {
    response = await fetch(`${HOSTS[config.environment].api}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      cache: "no-store",
    });
  } catch (error: unknown) {
    const message = `Could not reach Viva (${config.environment}) to ${description}: ${
      error instanceof Error ? error.message : "network error"
    }`;
    await writeLog(false, null, undefined, message);
    throw new VivaError(message);
  }

  const body = await response.text();

  if (response.status === 401) {
    // The token may have been revoked early; the next call fetches a new one.
    cachedToken = null;
  }

  if (!response.ok) {
    const message = `Viva could not ${description} (HTTP ${response.status}): ${body.slice(0, 500)}`;
    await writeLog(false, response.status, body, message);
    throw new VivaError(message, response.status);
  }

  await writeLog(true, response.status, body);
  return body;
}

/**
 * Reads a numeric field such as orderCode from raw JSON text as a string,
 * so a 16-digit value never becomes a rounded JavaScript number. The key
 * match is case-insensitive because Viva answers with both "orderCode"
 * and "OrderCode". Quoted values are accepted too.
 */
export function extractNumericField(raw: string, field: string): string | null {
  const match = raw.match(
    new RegExp(`"${field}"\\s*:\\s*"?(\\d+)"?`, "i"),
  );
  return match ? match[1] : null;
}

function parseJsonObject(raw: string, description: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  throw new VivaError(`Viva returned an unreadable response to ${description}`);
}

// ---------------------------------------------------------------------------
// Payment orders
// ---------------------------------------------------------------------------

export interface CreatePaymentOrderInput {
  /** Whole cents, e.g. 10037 for €100.37. */
  amountCents: number;
  /** Shown to the customer on Smart Checkout. */
  customerTrns: string;
  /** Shown only to the merchant in the Viva dashboard (our reference). */
  merchantTrns: string;
  email?: string;
  fullName?: string;
}

function checkTrns(name: string, value: string): void {
  if (value.length === 0 || value.length > MAX_TRNS_LENGTH) {
    throw new VivaError(
      `${name} must be between 1 and ${MAX_TRNS_LENGTH} characters`,
    );
  }
}

/** Creates a Smart Checkout payment order and returns its order code as a string. */
export async function createPaymentOrder(
  input: CreatePaymentOrderInput,
  logContext: VivaLogContext = {},
): Promise<{ orderCode: string }> {
  const config = getConfig();

  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new VivaError("The payment amount must be a positive whole number of cents");
  }
  checkTrns("customerTrns", input.customerTrns);
  checkTrns("merchantTrns", input.merchantTrns);

  const customer: Record<string, string> = { requestLang: "el-GR" };
  if (input.email) customer.email = input.email;
  if (input.fullName) customer.fullName = input.fullName;

  const raw = await apiRequest(
    "/checkout/v2/orders",
    {
      method: "POST",
      json: {
        amount: input.amountCents,
        customerTrns: input.customerTrns,
        customer,
        paymentTimeout: PAYMENT_TIMEOUT_SECONDS,
        sourceCode: config.sourceCode,
        merchantTrns: input.merchantTrns,
      },
    },
    "create the payment order",
    { kind: "create_order", context: logContext },
  );

  const orderCode = extractNumericField(raw, "orderCode");
  if (!orderCode) {
    throw new VivaError("Viva created no order code for the payment order");
  }

  return { orderCode };
}

/** Where to redirect the customer to pay (a full-page redirect, never an iframe). */
export function checkoutUrl(orderCode: string): string {
  if (!ORDER_CODE_PATTERN.test(orderCode)) {
    throw new VivaError("Invalid Viva order code");
  }
  const { environment } = getConfig();
  return `${HOSTS[environment].checkout}/web/checkout?ref=${orderCode}`;
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

export interface VivaTransaction {
  transactionId: string;
  /** "F" = finished (paid). Others: "A" pending, "E" error, "C" captured, ... */
  statusId: string;
  /** Kept as a string; see the note at the top of this file. */
  orderCode: string;
  /** In euros, as Viva returns it (e.g. 21.1). */
  amount: number;
  /** The same amount in whole cents, for exact comparisons. */
  amountCents: number;
  /**
   * How it was paid (Viva "TransactionTypeId": 5 card charge, 60 IRIS, ...),
   * or null if Viva left it out. See lib/viva/payment-method.ts.
   */
  transactionTypeId: number | null;
  /** e.g. "NET_VISA", "NET_IRIS"; null if Viva left it out. */
  bankId: string | null;
}

/**
 * Fetches a transaction from Viva. Callers must use this, never a webhook
 * payload or redirect query string, to decide whether a payment happened.
 */
export async function retrieveTransaction(
  transactionId: string,
  logContext: VivaLogContext = {},
): Promise<VivaTransaction> {
  if (!UUID_PATTERN.test(transactionId)) {
    throw new VivaError("Invalid Viva transaction id");
  }

  const raw = await apiRequest(
    `/checkout/v2/transactions/${transactionId}`,
    { method: "GET" },
    "retrieve the transaction",
    {
      kind: "retrieve_transaction",
      context: { transactionId, ...logContext },
      contextFromResponse: (body) => {
        const orderCode = extractNumericField(body, "orderCode");
        return orderCode ? { orderCode } : {};
      },
    },
  );

  const body = parseJsonObject(raw, "the transaction lookup");
  const orderCode = extractNumericField(raw, "orderCode");
  const statusId = body.statusId;
  const amount = body.amount;

  if (
    !orderCode ||
    typeof statusId !== "string" ||
    typeof amount !== "number" ||
    !Number.isFinite(amount)
  ) {
    throw new VivaError("Viva returned an incomplete transaction");
  }

  return {
    transactionId: transactionId.toLowerCase(),
    statusId,
    orderCode,
    amount,
    amountCents: Math.round(amount * 100),
    transactionTypeId:
      typeof body.transactionTypeId === "number" ? body.transactionTypeId : null,
    bankId: typeof body.bankId === "string" && body.bankId !== "" ? body.bankId : null,
  };
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/**
 * The verification key our webhook URL must echo back as {"Key": "..."}
 * when Viva checks it.
 */
export async function getWebhookKey(): Promise<string> {
  const raw = await apiRequest(
    "/acquiring/v1/webhooks/token",
    { method: "GET" },
    "generate the webhook key",
    // The key is what proves our endpoint to Viva: status only, no body.
    { kind: "webhook_key", logResponseBody: false },
  );

  const body = parseJsonObject(raw, "the webhook key request");
  // The API reference shows "key"; the setup guide shows "Key". Accept both.
  const key = body.key ?? body.Key;
  if (typeof key !== "string" || key === "") {
    throw new VivaError("Viva returned no webhook key");
  }
  return key;
}
