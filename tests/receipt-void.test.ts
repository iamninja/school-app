import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExpectedError } from "@/lib/expected-error";
import {
  assertMyDataProductionAllowed,
  cancelInvoice,
} from "@/lib/mydata/client";
import { voidReceipt } from "@/lib/receipts-void";
import {
  createMockSupabaseClient,
  type TableResponse,
} from "./support/mock-supabase";

vi.mock("@/lib/mydata/client", () => ({
  assertMyDataProductionAllowed: vi.fn(),
  cancelInvoice: vi.fn(),
}));

const baseReceipt = {
  id: "receipt-1",
  series: "Α",
  receipt_number: 7,
  family_id: "family-1",
  covers_period_start: null,
  mydata_status: "not_submitted",
  mydata_mark: null,
  mydata_environment: null,
  voided_at: null,
};

const voidedRow = {
  ...baseReceipt,
  issue_date: "2026-12-01",
  recipient_name: "Μαρία Παπαδοπούλου",
  recipient_afm: null,
  recipient_address: "Ερμού 1, 10563 Αθήνα",
  total_amount: "120.00",
  vat_category: "exempt_article_27",
  payment_method: 3,
  notes: null,
  counts_toward_balance: true,
  voided_at: "2026-12-11T10:00:00Z",
  void_reason: "Λάθος ποσό",
  mydata_cancellation_mark: null,
};

/** All query chains opened on `table`, in call order. */
function chainsFor(
  client: ReturnType<typeof createMockSupabaseClient>,
  table: string,
) {
  return client.from.mock.calls
    .map(([t], index) => (t === table ? client.from.mock.results[index].value : null))
    .filter(Boolean);
}

function clientWith(tables: Record<string, TableResponse | TableResponse[]>) {
  return createMockSupabaseClient({
    receipt_line_items: { data: [], error: null },
    ...tables,
  });
}

describe("voidReceipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("voids a receipt never sent to myDATA locally, without calling AADE", async () => {
    const client = clientWith({
      receipts: [
        { data: baseReceipt, error: null },
        { data: voidedRow, error: null },
      ],
    });

    const result = await voidReceipt(client as never, "receipt-1", "  Λάθος ποσό ");

    expect(cancelInvoice).not.toHaveBeenCalled();
    const update = chainsFor(client, "receipts")[1];
    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({
        void_reason: "Λάθος ποσό",
        mydata_cancellation_mark: null,
        voided_at: expect.any(String),
      }),
    );
    // Only an un-voided row is updated, so a double click can't void twice.
    expect(update.is).toHaveBeenCalledWith("voided_at", null);
    expect(result.voided_at).toBe("2026-12-11T10:00:00Z");
  });

  it("cancels a sandbox-sent receipt in the sandbox, logs it and stores the cancellation MARK", async () => {
    vi.mocked(cancelInvoice).mockResolvedValue({
      ok: true,
      cancellationMark: "900000123",
      raw: "<ResponseDoc/>",
    });
    const client = clientWith({
      receipts: [
        {
          data: {
            ...baseReceipt,
            mydata_status: "submitted",
            mydata_mark: "400000777",
            mydata_environment: "sandbox",
          },
          error: null,
        },
        { data: { ...voidedRow, mydata_cancellation_mark: "900000123" }, error: null },
      ],
      mydata_submission_log: [
        { data: [], error: null },
        { data: null, error: null },
      ],
    });

    const result = await voidReceipt(client as never, "receipt-1", "Λάθος ποσό");

    expect(cancelInvoice).toHaveBeenCalledWith("400000777", "sandbox");
    expect(assertMyDataProductionAllowed).not.toHaveBeenCalled();
    const log = chainsFor(client, "mydata_submission_log")[1];
    expect(log.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        receipt_id: "receipt-1",
        kind: "cancel",
        environment: "sandbox",
        success: true,
        mark: "900000123",
      }),
    );
    const update = chainsFor(client, "receipts")[1];
    expect(update.update).toHaveBeenCalledWith(
      expect.objectContaining({ mydata_cancellation_mark: "900000123" }),
    );
    expect(result.mydata_cancellation_mark).toBe("900000123");
  });

  it("keeps the receipt un-voided when AADE refuses the cancellation, and logs the refusal", async () => {
    vi.mocked(cancelInvoice).mockResolvedValue({
      ok: false,
      error: "myDATA refused the cancellation: 228 - already cancelled",
      raw: "<ResponseDoc/>",
    });
    const client = clientWith({
      receipts: {
        data: {
          ...baseReceipt,
          mydata_status: "submitted",
          mydata_mark: "400000777",
          mydata_environment: "sandbox",
        },
        error: null,
      },
      mydata_submission_log: [
        { data: [], error: null },
        { data: null, error: null },
      ],
    });

    const promise = voidReceipt(client as never, "receipt-1", "Λάθος ποσό");
    await expect(promise).rejects.toBeInstanceOf(ExpectedError);
    await expect(promise).rejects.toThrow(/refused the cancellation/);

    const log = chainsFor(client, "mydata_submission_log")[1];
    expect(log.insert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "cancel", success: false, mark: null }),
    );
    // Only the initial read: no update on the receipt.
    expect(chainsFor(client, "receipts")).toHaveLength(1);
  });

  it("refuses a production receipt when production is not allowed, before calling AADE", async () => {
    vi.mocked(assertMyDataProductionAllowed).mockImplementation(() => {
      throw new ExpectedError("myDATA production is disabled in this deployment");
    });
    const client = clientWith({
      receipts: {
        data: {
          ...baseReceipt,
          mydata_status: "submitted",
          mydata_mark: "400000777",
          mydata_environment: "production",
        },
        error: null,
      },
    });

    await expect(
      voidReceipt(client as never, "receipt-1", "Λάθος ποσό"),
    ).rejects.toThrow(/production is disabled/);
    expect(cancelInvoice).not.toHaveBeenCalled();
    expect(chainsFor(client, "receipts")).toHaveLength(1);
  });

  it("reuses a cancellation AADE already accepted instead of cancelling twice", async () => {
    const client = clientWith({
      receipts: [
        {
          data: {
            ...baseReceipt,
            mydata_status: "submitted",
            mydata_mark: "400000777",
            mydata_environment: "sandbox",
          },
          error: null,
        },
        { data: { ...voidedRow, mydata_cancellation_mark: "900000123" }, error: null },
      ],
      mydata_submission_log: { data: [{ mark: "900000123" }], error: null },
    });

    await voidReceipt(client as never, "receipt-1", "Λάθος ποσό");

    expect(cancelInvoice).not.toHaveBeenCalled();
    expect(chainsFor(client, "receipts")[1].update).toHaveBeenCalledWith(
      expect.objectContaining({ mydata_cancellation_mark: "900000123" }),
    );
  });

  it("needs a reason", async () => {
    const client = clientWith({});
    await expect(voidReceipt(client as never, "receipt-1", "   ")).rejects.toThrow(
      /reason/i,
    );
    expect(client.from).not.toHaveBeenCalled();
  });

  it("refuses a reason over 500 characters", async () => {
    const client = clientWith({});
    await expect(
      voidReceipt(client as never, "receipt-1", "α".repeat(501)),
    ).rejects.toThrow(/500/);
  });

  it("refuses a receipt that is already voided", async () => {
    const client = clientWith({
      receipts: { data: { ...baseReceipt, voided_at: "2026-12-10T10:00:00Z" }, error: null },
    });
    await expect(
      voidReceipt(client as never, "receipt-1", "Λάθος ποσό"),
    ).rejects.toThrow(/already voided/i);
  });

  it("refuses to void the receipt that opened a multi-month deal while later receipts stand", async () => {
    const client = clientWith({
      receipts: [
        { data: { ...baseReceipt, covers_period_start: "2026-09-01" }, error: null },
        { data: null, error: null, count: 2 },
      ],
    });
    await expect(
      voidReceipt(client as never, "receipt-1", "Λάθος ποσό"),
    ).rejects.toThrow(/Void those first/);
    // Later voided receipts don't count.
    expect(chainsFor(client, "receipts")[1].is).toHaveBeenCalledWith("voided_at", null);
  });
});
