import "server-only";

import { getVivaEnvironment, getWebhookKey } from "@/lib/viva/client";

/**
 * The webhook verification key, cached per server instance for the GET
 * handshake on /api/viva/webhook. Without it every GET to that public URL
 * makes two calls to Viva (token + key), so anyone could make us hammer
 * Viva's API. Viva returns the same key for a merchant until it is reset,
 * and it only asks for it when the webhook is saved in its dashboard.
 *
 * Keyed by environment so switching VIVA_ENVIRONMENT never serves the demo
 * key to live. Failures are not cached. The Business tab's connection test
 * calls getWebhookKey directly on purpose: it must hit Viva every time.
 */

const TTL_MS = 60 * 60 * 1000;

let cached: { environment: string | null; key: string; expiresAt: number } | null = null;

export async function getCachedWebhookKey(now: number = Date.now()): Promise<string> {
  const environment = getVivaEnvironment();
  if (cached && cached.environment === environment && cached.expiresAt > now) {
    return cached.key;
  }
  const key = await getWebhookKey();
  cached = { environment, key, expiresAt: now + TTL_MS };
  return key;
}

/** Tests only. */
export function clearWebhookKeyCache(): void {
  cached = null;
}
