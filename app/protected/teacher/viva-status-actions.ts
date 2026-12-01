"use server";

import { requireTeacher } from "@/lib/auth/require-teacher";
import { siteOrigin } from "@/lib/site-origin";
import { createClient } from "@/lib/supabase/server";
import {
  getVivaPublicStatus,
  getWebhookKey,
  VivaError,
  type VivaPublicStatus,
} from "@/lib/viva/client";

/**
 * The read-only "Online payments (Viva)" card in Business settings.
 *
 * The Viva credentials live only in the deployment's environment variables
 * (changing them needs Vercel access, not just a teacher login), so nothing
 * here can change them - and no exported function may ever return a
 * secret: every export is a publicly callable endpoint.
 */

async function requireTeacherSession() {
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

export interface VivaLogSummary {
  createdAt: string;
  kind: string;
  success: boolean;
  httpStatus: number | null;
  error: string | null;
}

export interface VivaStatusView extends VivaPublicStatus {
  /** Paste this into Viva → Settings → API Access → Webhooks. */
  webhookUrl: string;
  /** The latest webhook Viva delivered, if any. */
  lastWebhook: VivaLogSummary | null;
  /** The latest failed Viva call or webhook, if any. */
  lastFailure: VivaLogSummary | null;
}

type LogRow = {
  created_at: string;
  kind: string;
  success: boolean;
  http_status: number | null;
  error: string | null;
};

function toSummary(row: LogRow | null | undefined): VivaLogSummary | null {
  if (!row) return null;
  return {
    createdAt: row.created_at,
    kind: row.kind,
    success: row.success,
    httpStatus: row.http_status,
    error: row.error,
  };
}

export async function getVivaStatusAction(): Promise<VivaStatusView> {
  const supabase = await requireTeacherSession();
  const status = getVivaPublicStatus();

  const columns = "created_at, kind, success, http_status, error";
  const [webhook, failure] = await Promise.all([
    supabase
      .from("viva_api_log")
      .select(columns)
      .eq("kind", "webhook_received")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("viva_api_log")
      .select(columns)
      .eq("success", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (webhook.error) throw webhook.error;
  if (failure.error) throw failure.error;

  return {
    ...status,
    webhookUrl: `${await siteOrigin()}/api/viva/webhook`,
    lastWebhook: toSummary(webhook.data as LogRow | null),
    lastFailure: toSummary(failure.data as LogRow | null),
  };
}

export type VivaConnectionTest =
  | { ok: true; durationMs: number }
  | { ok: false; error: string };

/**
 * Proves the credentials end to end: an OAuth token (client ID + secret)
 * and one authenticated API call (the webhook key request). The key itself
 * is thrown away - it never leaves the server.
 */
export async function testVivaConnectionAction(): Promise<VivaConnectionTest> {
  await requireTeacherSession();
  if (!getVivaPublicStatus().configured) {
    return { ok: false, error: "Viva is not configured on this deployment." };
  }

  const startedAt = Date.now();
  try {
    await getWebhookKey();
    return { ok: true, durationMs: Date.now() - startedAt };
  } catch (error: unknown) {
    // VivaError messages are written to be safe to show (no secrets).
    return {
      ok: false,
      error:
        error instanceof VivaError ? error.message : "Unexpected error while contacting Viva.",
    };
  }
}
