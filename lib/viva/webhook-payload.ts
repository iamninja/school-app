/**
 * Parsing and trimming of Viva webhook bodies for /api/viva/webhook. That
 * URL is public, so the body is capped before it is read and only an
 * allow-list of fields is ever logged (Viva's events also carry the payer's
 * name, email, phone and masked card, none of which we need).
 */

export function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Viva's webhook bodies are about 2 KB; anything near this is not Viva. */
export const MAX_BODY_BYTES = 64 * 1024;

/** Reads the body, or returns null as soon as it passes MAX_BODY_BYTES. */
export async function readCappedBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Top-level and EventData fields worth keeping for troubleshooting. */
const LOGGED_FIELDS = ["EventTypeId", "Created", "MessageId", "CorrelationId"] as const;
const LOGGED_EVENT_FIELDS = [
  "TransactionId",
  "StatusId",
  "Amount",
  "TransactionTypeId",
  "MerchantTrns",
  "ResponseCode",
  "ResponseEventId",
  "ElectronicCommerceIndicator",
  "InsDate",
] as const;

/** Keeps a short scalar; drops objects, arrays and long strings. */
function scalar(value: unknown): string | number | boolean | null | undefined {
  if (typeof value === "string") return value.slice(0, 200);
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  return undefined;
}

function pick(
  source: Record<string, unknown> | null,
  fields: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = scalar(source?.[field]);
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/** What gets stored in viva_api_log.request_body for a webhook. */
export function webhookLogBody(
  payload: Record<string, unknown>,
  orderCode: string | null,
): Record<string, unknown> {
  const eventData = asObject(payload.EventData);
  return {
    ...pick(payload, LOGGED_FIELDS),
    EventData: {
      ...pick(eventData, LOGGED_EVENT_FIELDS),
      // As text: a 16-digit order code loses precision as a JSON number.
      ...(orderCode ? { OrderCode: orderCode } : {}),
    },
  };
}

