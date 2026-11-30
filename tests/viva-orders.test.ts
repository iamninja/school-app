import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({
  // Run after() work immediately so tests can assert on it.
  after: vi.fn((callback: () => unknown) => {
    void callback();
  }),
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock("@/lib/viva/log", () => ({ logVivaCall: vi.fn(async () => {}) }));
vi.mock("@/lib/viva/client", () => ({
  retrieveTransaction: vi.fn(),
  getVivaEnvironment: vi.fn(() => "demo"),
}));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: vi.fn() }));
vi.mock("@/lib/mydata/submit-receipt", () => ({
  submitReceiptToMyData: vi.fn(async () => ({})),
}));

import * as Sentry from "@sentry/nextjs";
import { ExpectedError } from "@/lib/expected-error";
import { submitReceiptToMyData } from "@/lib/mydata/submit-receipt";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { retrieveTransaction } from "@/lib/viva/client";
import { logVivaCall } from "@/lib/viva/log";
import { verifyAndSettle } from "@/lib/viva/orders";
import { createMockSupabaseClient } from "./support/mock-supabase";

const TXN = "2b4c6b5b-49ff-4e46-adc5-f53740212361";
const ORDER_CODE = "9007199254740993";

const ORDER = {
  id: "order-1",
  family_id: "family-1",
  amount: "50.00",
  status: "pending",
  receipt_id: null,
};

function transaction(
  statusId: string,
  amount = 50,
  method: { transactionTypeId: number | null; bankId: string | null } = {
    transactionTypeId: 5,
    bankId: "NET_VISA",
  },
) {
  return {
    transactionId: TXN,
    statusId,
    orderCode: ORDER_CODE,
    amount,
    amountCents: Math.round(amount * 100),
    ...method,
  };
}

function useDb(
  rpc: { data: unknown; error: unknown },
  order: unknown = ORDER,
) {
  const client = createMockSupabaseClient(
    {
      viva_payment_orders: { data: order, error: null },
      receipts: { data: { series: "Α", receipt_number: 42 }, error: null },
    },
    null,
    rpc,
  );
  vi.mocked(createServiceRoleClient).mockReturnValue(
    client as unknown as ReturnType<typeof createServiceRoleClient>,
  );
  return client;
}

function settleLog() {
  return vi
    .mocked(logVivaCall)
    .mock.calls.map(([entry]) => entry)
    .find((entry) => entry.kind === "settle");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("verifyAndSettle", () => {
  it("settles a paid transaction, sends the new receipt to myDATA once, and logs it", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F"));
    const db = useDb({
      data: [{ status: "paid", receipt_id: "receipt-1", transaction_id: TXN, issued: true }],
      error: null,
    });

    const result = await verifyAndSettle(TXN);

    expect(result).toEqual({
      outcome: "paid",
      orderId: "order-1",
      familyId: "family-1",
      receiptLabel: "Α-42",
    });
    expect(db.rpc).toHaveBeenCalledWith("settle_viva_order", {
      p_order_code: ORDER_CODE,
      p_transaction_id: TXN,
      p_amount: 50,
      p_payment_method: 7,
    });
    expect(submitReceiptToMyData).toHaveBeenCalledTimes(1);
    expect(vi.mocked(submitReceiptToMyData).mock.calls[0][1]).toBe("receipt-1");
    expect(vi.mocked(submitReceiptToMyData).mock.calls[0][2]).toEqual({
      source: "online_payment",
    });
    expect(settleLog()).toMatchObject({
      success: true,
      orderId: "order-1",
      orderCode: ORDER_CODE,
      requestBody: { paidCents: 5000, expectedCents: 5000 },
    });
  });

  it("does not resubmit when another call already issued the receipt", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F"));
    useDb({
      data: [{ status: "paid", receipt_id: "receipt-1", transaction_id: TXN, issued: false }],
      error: null,
    });

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("paid");
    expect(submitReceiptToMyData).not.toHaveBeenCalled();
  });

  it("parks an amount mismatch, logs both amounts and warns Sentry", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F", 49.99));
    useDb({
      data: [{ status: "needs_review", receipt_id: null, transaction_id: TXN, issued: false }],
      error: null,
    });

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("needs_review");
    expect(submitReceiptToMyData).not.toHaveBeenCalled();
    expect(settleLog()).toMatchObject({
      success: false,
      requestBody: { paidCents: 4999, expectedCents: 5000 },
    });
    expect(settleLog()?.error).toMatch(/49\.99/);
    expect(Sentry.captureMessage).toHaveBeenCalled();
  });

  it("marks a declined transaction failed without settling", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("E"));
    const db = useDb({ data: null, error: null });

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("failed");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(settleLog()?.error).toMatch(/status is E/);
  });

  it("leaves a pending transaction alone", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("A"));
    const db = useDb({ data: null, error: null });

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("pending");
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("reports an unknown order code without settling", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F"));
    const db = useDb({ data: null, error: null }, null);

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("unknown_order");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(settleLog()).toMatchObject({ success: false, orderCode: ORDER_CODE });
  });

  it("throws when the settle call fails, after logging it", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F"));
    useDb({ data: null, error: { message: "connection reset" } });

    await expect(verifyAndSettle(TXN)).rejects.toMatchObject({
      message: "connection reset",
    });
    expect(settleLog()).toMatchObject({ success: false, error: "connection reset" });
  });

  it("does not report expected myDATA refusals to Sentry, but does report surprises", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(transaction("F"));
    const paid = {
      data: [{ status: "paid", receipt_id: "receipt-1", transaction_id: TXN, issued: true }],
      error: null,
    };

    useDb(paid);
    vi.mocked(submitReceiptToMyData).mockRejectedValueOnce(
      new ExpectedError("myDATA production is disabled in this environment"),
    );
    await verifyAndSettle(TXN);
    await Promise.resolve();
    expect(Sentry.captureException).not.toHaveBeenCalled();

    useDb(paid);
    vi.mocked(submitReceiptToMyData).mockRejectedValueOnce(new Error("boom"));
    await verifyAndSettle(TXN);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe("verifyAndSettle - payment method", () => {
  const PAID = {
    data: [{ status: "paid", receipt_id: "receipt-1", transaction_id: TXN, issued: true }],
    error: null,
  };

  it("files an IRIS payment as AADE 8", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(
      transaction("F", 50, { transactionTypeId: 60, bankId: "NET_IRIS" }),
    );
    const db = useDb(PAID);

    await verifyAndSettle(TXN);

    expect(db.rpc).toHaveBeenCalledWith(
      "settle_viva_order",
      expect.objectContaining({ p_payment_method: 8 }),
    );
    expect(settleLog()?.requestBody).toMatchObject({ transactionTypeId: 60, paymentMethod: 8 });
  });

  it("files an Apple Pay / Google Pay wallet charge as card (AADE 7)", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(
      transaction("F", 50, { transactionTypeId: 9, bankId: null }),
    );
    const db = useDb(PAID);

    await verifyAndSettle(TXN);

    expect(db.rpc).toHaveBeenCalledWith(
      "settle_viva_order",
      expect.objectContaining({ p_payment_method: 7 }),
    );
  });

  it("parks a method with no AADE code for review instead of issuing a receipt", async () => {
    vi.mocked(retrieveTransaction).mockResolvedValue(
      transaction("F", 50, { transactionTypeId: 48, bankId: "NET_PAYPAL" }),
    );
    const db = useDb(PAID);

    const result = await verifyAndSettle(TXN);

    expect(result.outcome).toBe("needs_review");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(submitReceiptToMyData).not.toHaveBeenCalled();
    expect(settleLog()?.error).toMatch(/type 48 \(NET_PAYPAL\)/);
    expect(Sentry.captureMessage).toHaveBeenCalled();
  });
});
