import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/viva/log", () => ({ logVivaCall: vi.fn(async () => {}) }));
vi.mock("@/lib/viva/orders", () => ({
  verifyAndSettle: vi.fn(async () => ({ outcome: "paid" })),
  markOrderFailed: vi.fn(async () => {}),
}));
vi.mock("@/lib/viva/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/viva/client")>("@/lib/viva/client");
  return {
    VivaError: actual.VivaError,
    extractNumericField: actual.extractNumericField,
    getVivaEnvironment: vi.fn(() => "demo"),
    getWebhookKey: vi.fn(async () => "WEBHOOK-KEY"),
    isVivaConfigured: vi.fn(() => true),
  };
});

import * as Sentry from "@sentry/nextjs";
import { GET, POST } from "@/app/api/viva/webhook/route";
import { VivaError, getWebhookKey, isVivaConfigured } from "@/lib/viva/client";
import { logVivaCall } from "@/lib/viva/log";
import { markOrderFailed, verifyAndSettle } from "@/lib/viva/orders";

const TXN = "2b4c6b5b-49ff-4e46-adc5-f53740212361";
// Bigger than Number.MAX_SAFE_INTEGER: JSON.parse would round it.
const ORDER_CODE = "9007199254740993";

function webhook(eventTypeId: number, extra = ""): Request {
  const body = `{"EventTypeId": ${eventTypeId}, "Created": "2026-11-30T20:00:00Z", "EventData": {"TransactionId": "${TXN}", "OrderCode": ${ORDER_CODE}, "StatusId": "F"${extra}}}`;
  return new Request("https://example.test/api/viva/webhook", {
    method: "POST",
    body,
  });
}

function loggedWebhook() {
  return vi.mocked(logVivaCall).mock.calls[0]?.[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isVivaConfigured).mockReturnValue(true);
});

describe("GET /api/viva/webhook", () => {
  it("answers Viva's verification with the key", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ Key: "WEBHOOK-KEY" });
  });

  it("answers 503 when Viva is not configured", async () => {
    vi.mocked(isVivaConfigured).mockReturnValue(false);
    const response = await GET();
    expect(response.status).toBe(503);
    expect(getWebhookKey).not.toHaveBeenCalled();
  });

  it("answers 500 when the key cannot be fetched", async () => {
    vi.mocked(getWebhookKey).mockRejectedValueOnce(new VivaError("down", 503));
    const response = await GET();
    expect(response.status).toBe(500);
  });
});

describe("POST /api/viva/webhook", () => {
  it("logs the raw payload and settles a payment through Viva's API", async () => {
    const response = await POST(webhook(1796));

    expect(response.status).toBe(200);
    expect(verifyAndSettle).toHaveBeenCalledWith(TXN);
    expect(loggedWebhook()).toMatchObject({
      kind: "webhook_received",
      success: true,
      transactionId: TXN,
      // Kept exact, not rounded by JSON.parse.
      orderCode: ORDER_CODE,
    });
    expect(loggedWebhook()?.requestBody).toMatchObject({ EventTypeId: 1796 });
  });

  it("checks a failed transaction through the same path", async () => {
    await POST(webhook(1798));
    expect(verifyAndSettle).toHaveBeenCalledWith(TXN);
  });

  it("marks a cancelled order failed", async () => {
    await POST(webhook(4865));
    expect(markOrderFailed).toHaveBeenCalledWith(ORDER_CODE, "Cancelled on Viva");
    expect(verifyAndSettle).not.toHaveBeenCalled();
  });

  it("logs but ignores other event types", async () => {
    const response = await POST(webhook(1799));
    expect(response.status).toBe(200);
    expect(verifyAndSettle).not.toHaveBeenCalled();
    expect(logVivaCall).toHaveBeenCalledTimes(1);
  });

  it("logs a body that is not JSON as text and answers 200", async () => {
    const response = await POST(
      new Request("https://example.test/api/viva/webhook", {
        method: "POST",
        body: "not json",
      }),
    );
    expect(response.status).toBe(200);
    expect(loggedWebhook()).toMatchObject({ success: false, response: "not json" });
    expect(verifyAndSettle).not.toHaveBeenCalled();
  });

  it("answers 500 on a transient failure so Viva retries", async () => {
    vi.mocked(verifyAndSettle).mockRejectedValueOnce(new VivaError("Viva down", 503));
    const response = await POST(webhook(1796));
    expect(response.status).toBe(500);
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it("answers 200 for a malformed transaction id that can never succeed", async () => {
    vi.mocked(verifyAndSettle).mockRejectedValueOnce(
      new VivaError("Invalid Viva transaction id"),
    );
    const response = await POST(webhook(1796));
    expect(response.status).toBe(200);
  });

  it("does nothing but log when Viva is not configured", async () => {
    vi.mocked(isVivaConfigured).mockReturnValue(false);
    const response = await POST(webhook(1796));
    expect(response.status).toBe(200);
    expect(verifyAndSettle).not.toHaveBeenCalled();
    expect(logVivaCall).toHaveBeenCalledTimes(1);
  });
});
