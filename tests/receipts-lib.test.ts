import { describe, expect, it } from "vitest";

import { attachLineItems } from "@/lib/receipts";
import type { Receipt } from "@/lib/types/database";
import { createMockSupabaseClient } from "./support/mock-supabase";

type Row = Omit<Receipt, "lineItems">;

function row(overrides: Partial<Row>): Row {
  return {
    id: "receipt-1",
    series: "Α",
    receipt_number: 1,
    issue_date: "2026-11-01",
    recipient_name: "Μαρία Παπαδοπούλου",
    recipient_afm: null,
    recipient_address: null,
    family_id: "family-1",
    total_amount: 100,
    payment_method: 3,
    notes: null,
    counts_toward_balance: true,
    covers_period_start: null,
    covers_period_end: null,
    covers_agreed_amount: null,
    ...overrides,
  } as Row;
}

describe("attachLineItems - receipts issued before addresses were stored", () => {
  it("shows the family's current address on a receipt that has none", async () => {
    const client = createMockSupabaseClient({
      receipt_line_items: { data: [], error: null },
      families: { data: [{ id: "family-1", address: "Ερμού 1, 10563 Αθήνα" }], error: null },
    });

    const [receipt] = await attachLineItems(client as never, [row({})]);

    expect(receipt.recipient_address).toBe("Ερμού 1, 10563 Αθήνα");
    // Display only: nothing is written back.
    const families = client.from.mock.results[client.from.mock.calls.findIndex(([t]) => t === "families")].value;
    expect(families.update).not.toHaveBeenCalled();
  });

  it("keeps a receipt's own address, and doesn't look up families at all", async () => {
    const client = createMockSupabaseClient({
      receipt_line_items: { data: [], error: null },
    });

    const [receipt] = await attachLineItems(client as never, [
      row({ recipient_address: "Πατησίων 10, 10434 Αθήνα" }),
    ]);

    expect(receipt.recipient_address).toBe("Πατησίων 10, 10434 Αθήνα");
    expect(client.from).not.toHaveBeenCalledWith("families");
  });

  it("leaves a receipt with no family, or a failed lookup, without an address", async () => {
    const client = createMockSupabaseClient({
      receipt_line_items: { data: [], error: null },
      families: { data: null, error: { message: "boom" } },
    });

    const receipts = await attachLineItems(client as never, [
      row({ id: "a", family_id: null }),
      row({ id: "b" }),
    ]);

    expect(receipts.map((r) => r.recipient_address)).toEqual([null, null]);
  });
});
