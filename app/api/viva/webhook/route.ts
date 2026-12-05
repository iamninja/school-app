import * as Sentry from "@sentry/nextjs";

import {
  VivaError,
  extractNumericField,
  getVivaEnvironment,
  isVivaConfigured,
} from "@/lib/viva/client";
import { logVivaCall } from "@/lib/viva/log";
import { markOrderFailed, verifyAndSettle } from "@/lib/viva/orders";
import { getCachedWebhookKey } from "@/lib/viva/webhook-key-cache";
import { asObject, readCappedBody, webhookLogBody } from "@/lib/viva/webhook-payload";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Viva webhook event types (EventTypeId). */
const TRANSACTION_PAYMENT_CREATED = 1796;
const TRANSACTION_FAILED = 1798;
const ORDER_UPDATED = 4865;

/**
 * Viva Wallet webhooks.
 *
 * GET: Viva verifies the URL by expecting our webhook key back as
 * {"Key": "..."} (set up in Viva > Settings > API Access > Webhooks).
 *
 * POST: event notifications. The payload is NEVER trusted: payments are
 * decided only by verifyAndSettle, which asks Viva's API. The URL is
 * public, so bodies over 64 KB are refused unread (Viva's are ~2 KB) and
 * only an allow-list of fields is logged - not the payer's name, email,
 * phone or card details Viva includes.
 * Answering non-2xx makes Viva retry hourly (24 attempts in total), so we
 * answer 500 only for transient problems and 200 for anything retrying
 * can't fix (unknown orders, malformed payloads, other event types).
 *
 * No session: lib/supabase/proxy.ts exempts /api/viva from the login
 * redirect, the same way /api/cron is exempt.
 */

export async function GET(): Promise<Response> {
  if (!isVivaConfigured()) {
    return Response.json({ error: "Viva is not configured" }, { status: 503 });
  }
  try {
    const key = await getCachedWebhookKey();
    return Response.json({ Key: key });
  } catch (error: unknown) {
    Sentry.captureException(error, { tags: { area: "viva-webhook" } });
    return Response.json({ error: "Could not get the webhook key" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const raw = await readCappedBody(request);
  if (raw === null) {
    // Not logged: logging it is exactly what a flood would want.
    return Response.json({ error: "Body too large" }, { status: 413 });
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = asObject(JSON.parse(raw));
  } catch {
    payload = null;
  }

  const eventData = asObject(payload?.EventData);
  const eventTypeId = Number(payload?.EventTypeId);
  const transactionId =
    typeof eventData?.TransactionId === "string" ? eventData.TransactionId : null;
  // Read from the raw text: a 16-digit order code loses precision in JSON.parse.
  const orderCode = extractNumericField(raw, "OrderCode");

  await logVivaCall({
    kind: "webhook_received",
    environment: getVivaEnvironment(),
    orderCode,
    transactionId,
    success: payload !== null,
    error: payload === null ? "Webhook body is not a JSON object" : null,
    requestBody: payload ? webhookLogBody(payload, orderCode) : undefined,
    // A short sample is enough to see what was sent.
    response: payload === null ? raw.slice(0, 500) : undefined,
  });

  if (!isVivaConfigured() || payload === null) {
    return Response.json({ ok: true });
  }

  try {
    if (
      eventTypeId === TRANSACTION_PAYMENT_CREATED ||
      eventTypeId === TRANSACTION_FAILED
    ) {
      if (!transactionId) {
        return Response.json({ ok: true });
      }
      // Same path for both: Viva's API tells us whether it was paid
      // (settle) or declined (mark failed).
      await verifyAndSettle(transactionId);
    } else if (eventTypeId === ORDER_UPDATED && orderCode) {
      // Cancelled on Smart Checkout. Harmless if forged: a failed order is
      // still settled if a real payment for it turns up later.
      await markOrderFailed(orderCode, "Cancelled on Viva");
    }
    return Response.json({ ok: true });
  } catch (error: unknown) {
    // A malformed transaction id will never succeed on retry.
    if (error instanceof VivaError && error.message === "Invalid Viva transaction id") {
      return Response.json({ ok: true });
    }
    Sentry.captureException(error, {
      tags: { area: "viva-webhook" },
      extra: { eventTypeId, transactionId, orderCode },
    });
    return Response.json({ error: "Temporary failure" }, { status: 500 });
  }
}
