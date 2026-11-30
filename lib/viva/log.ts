import "server-only";
import * as Sentry from "@sentry/nextjs";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * The Viva troubleshooting log (public.viva_api_log). Every call to Viva,
 * every webhook and every settle result goes through logVivaCall.
 *
 * Callers must never pass secrets: no Authorization header, access token,
 * client secret, API key or webhook verification key. Calls whose response
 * carries a secret (token, webhook key) are logged with no body at all.
 *
 * Logging never breaks a payment: a failed insert is sent to Sentry and
 * swallowed.
 */

export type VivaLogKind =
  | "token"
  | "create_order"
  | "retrieve_transaction"
  | "webhook_key"
  | "webhook_received"
  | "settle";

export interface VivaLogContext {
  orderId?: string | null;
  orderCode?: string | null;
  transactionId?: string | null;
}

export interface VivaLogEntry extends VivaLogContext {
  kind: VivaLogKind;
  environment?: "demo" | "live" | null;
  httpStatus?: number | null;
  durationMs?: number | null;
  success: boolean;
  error?: string | null;
  requestBody?: unknown;
  /** A parsed object, or raw text (stored as JSON when it parses). */
  response?: unknown;
}

/** Keep one log row from growing without bound if Viva returns a huge page. */
const MAX_TEXT_LENGTH = 20_000;

function splitResponse(response: unknown): {
  response_body: unknown;
  response_text: string | null;
} {
  if (response === undefined || response === null) {
    return { response_body: null, response_text: null };
  }
  if (typeof response !== "string") {
    return { response_body: response, response_text: null };
  }
  if (response === "") {
    return { response_body: null, response_text: null };
  }
  try {
    const parsed: unknown = JSON.parse(response);
    if (parsed !== null && typeof parsed === "object") {
      return { response_body: parsed, response_text: null };
    }
  } catch {
    // not JSON - keep the text
  }
  return {
    response_body: null,
    response_text: response.slice(0, MAX_TEXT_LENGTH),
  };
}

export async function logVivaCall(entry: VivaLogEntry): Promise<void> {
  try {
    const { response_body, response_text } = splitResponse(entry.response);
    const { error } = await createServiceRoleClient()
      .from("viva_api_log")
      .insert({
        order_id: entry.orderId ?? null,
        order_code: entry.orderCode ?? null,
        transaction_id: entry.transactionId ?? null,
        kind: entry.kind,
        environment: entry.environment ?? null,
        http_status: entry.httpStatus ?? null,
        duration_ms:
          entry.durationMs === null || entry.durationMs === undefined
            ? null
            : Math.round(entry.durationMs),
        success: entry.success,
        error: entry.error ? entry.error.slice(0, MAX_TEXT_LENGTH) : null,
        request_body: entry.requestBody ?? null,
        response_body,
        response_text,
      });
    if (error) {
      throw new Error(`viva_api_log insert failed: ${error.message}`);
    }
  } catch (error: unknown) {
    Sentry.captureException(error, {
      tags: { area: "viva-log", kind: entry.kind },
    });
  }
}
