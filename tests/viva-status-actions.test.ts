import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ host: "modus.example", "x-forwarded-proto": "https" })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/require-teacher", () => ({ requireTeacher: vi.fn() }));
vi.mock("@/lib/viva/client", () => {
  class VivaError extends Error {}
  return {
    VivaError,
    getVivaPublicStatus: vi.fn(),
    getWebhookKey: vi.fn(),
  };
});

import {
  getVivaStatusAction,
  testVivaConnectionAction,
} from "@/app/protected/teacher/viva-status-actions";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { createClient } from "@/lib/supabase/server";
import { VivaError, getVivaPublicStatus, getWebhookKey } from "@/lib/viva/client";
import { createMockSupabaseClient, type TableResponse } from "./support/mock-supabase";

const CONFIGURED = {
  configured: true,
  environment: "live" as const,
  merchantIdMasked: "••••90ab",
  sourceCode: "1234",
  missing: [],
};

function asTeacher(log: TableResponse[] = []) {
  const client = createMockSupabaseClient({ viva_api_log: log });
  vi.mocked(createClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireTeacher).mockResolvedValue(undefined);
  vi.mocked(getVivaPublicStatus).mockReturnValue(CONFIGURED);
});

describe("getVivaStatusAction", () => {
  it("returns the public status, webhook URL and the latest webhook and failure", async () => {
    asTeacher([
      {
        data: {
          created_at: "2026-12-01T10:00:00Z",
          kind: "webhook_received",
          success: true,
          http_status: null,
          error: null,
        },
        error: null,
      },
      {
        data: {
          created_at: "2026-12-01T09:00:00Z",
          kind: "token",
          success: false,
          http_status: 401,
          error: "Viva refused the token request",
        },
        error: null,
      },
    ]);

    expect(await getVivaStatusAction()).toEqual({
      ...CONFIGURED,
      webhookUrl: "https://modus.example/api/viva/webhook",
      lastWebhook: {
        createdAt: "2026-12-01T10:00:00Z",
        kind: "webhook_received",
        success: true,
        httpStatus: null,
        error: null,
      },
      lastFailure: {
        createdAt: "2026-12-01T09:00:00Z",
        kind: "token",
        success: false,
        httpStatus: 401,
        error: "Viva refused the token request",
      },
    });
  });

  it("requires a teacher", async () => {
    asTeacher();
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Not authorized as a teacher"));
    await expect(getVivaStatusAction()).rejects.toThrow("Not authorized as a teacher");
  });
});

describe("testVivaConnectionAction", () => {
  it("reports success without returning the webhook key", async () => {
    asTeacher();
    vi.mocked(getWebhookKey).mockResolvedValue("SECRET-KEY");
    const result = await testVivaConnectionAction();
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain("SECRET-KEY");
  });

  it("returns Viva's safe error message on failure", async () => {
    asTeacher();
    vi.mocked(getWebhookKey).mockRejectedValue(new VivaError("Viva refused the token request (HTTP 401)"));
    expect(await testVivaConnectionAction()).toEqual({
      ok: false,
      error: "Viva refused the token request (HTTP 401)",
    });
  });

  it("hides unexpected error details", async () => {
    asTeacher();
    vi.mocked(getWebhookKey).mockRejectedValue(new Error("Authorization: Basic abc"));
    expect(await testVivaConnectionAction()).toEqual({
      ok: false,
      error: "Unexpected error while contacting Viva.",
    });
  });

  it("does not call Viva when it is not configured", async () => {
    asTeacher();
    vi.mocked(getVivaPublicStatus).mockReturnValue({
      ...CONFIGURED,
      configured: false,
      missing: ["VIVA_API_KEY"],
    });
    expect((await testVivaConnectionAction()).ok).toBe(false);
    expect(getWebhookKey).not.toHaveBeenCalled();
  });

  it("requires a teacher", async () => {
    asTeacher();
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Not authorized as a teacher"));
    await expect(testVivaConnectionAction()).rejects.toThrow("Not authorized as a teacher");
    expect(getWebhookKey).not.toHaveBeenCalled();
  });
});
