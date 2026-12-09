import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock("@/lib/viva/log", () => ({ logVivaCall: vi.fn(async () => {}) }));
vi.mock("@/lib/viva/client", () => ({
  retrieveTransaction: vi.fn(),
  getVivaEnvironment: vi.fn(() => "demo"),
  createPaymentOrder: vi.fn(async () => ({ orderCode: "9007199254740993" })),
  checkoutUrl: vi.fn(
    (code: string) => `https://demo.vivapayments.com/web/checkout?ref=${code}`,
  ),
}));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: vi.fn() }));
vi.mock("@/lib/mydata/submit-receipt", () => ({ submitReceiptToMyData: vi.fn() }));

import { ExpectedError } from "@/lib/expected-error";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createPaymentOrder, getVivaEnvironment } from "@/lib/viva/client";
import { buildPaymentOptions, planOrder, startPayment } from "@/lib/viva/orders";
import {
  buildPrepayChoices,
  roundCents,
  type PaymentOptions,
} from "@/lib/viva/payment-options";
import { createMockSupabaseClient } from "./support/mock-supabase";

const OPTIONS: PaymentOptions = {
  balanceDue: 120,
  monthlyAmount: 100,
  prepay: buildPrepayChoices(120, 100, ["2027-10-01", "2027-11-01", "2027-12-01"]),
  customMin: 1,
  customMax: 2000,
  needsAddress: false,
  needsFirstName: false,
  needsLastName: false,
};

/** A mock whose rpc answers per function name. */
function useDb(opts: {
  balance: number;
  remaining: number;
  monthly?: number;
  periods?: string[];
  insertedId?: string;
  /** The family's address on file; null = none yet. */
  address?: string | null;
}) {
  const address = opts.address === undefined ? "Ερμού 1, 10563 Αθήνα" : opts.address;
  const client = createMockSupabaseClient({
    families: { data: { balance: opts.balance, address }, error: null },
    viva_payment_orders: { data: { id: opts.insertedId ?? "order-1" }, error: null },
  });
  client.rpc = vi.fn(async (name: string) => {
    if (name === "remaining_billable_months") return { data: opts.remaining, error: null };
    if (name === "preview_family_prepayment") {
      return {
        data: [{ periods: opts.periods ?? [], monthly_amount: opts.monthly ?? 0 }],
        error: null,
      };
    }
    return { data: null, error: null };
  }) as unknown as typeof client.rpc;
  vi.mocked(createServiceRoleClient).mockReturnValue(
    client as unknown as ReturnType<typeof createServiceRoleClient>,
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getVivaEnvironment).mockReturnValue("demo");
});

describe("buildPrepayChoices", () => {
  it("adds the outstanding balance to each month count", () => {
    expect(OPTIONS.prepay.map((c) => [c.months, c.total, c.lastPeriod])).toEqual([
      [1, 220, "2027-10-01"],
      [2, 320, "2027-11-01"],
      [3, 420, "2027-12-01"],
    ]);
  });

  it("offers nothing without monthly tuition", () => {
    expect(buildPrepayChoices(0, 0, ["2027-10-01"])).toEqual([]);
  });

  it("rounds to whole cents", () => {
    expect(roundCents(0.1 + 0.2)).toBe(0.3);
    expect(buildPrepayChoices(0, 33.33, ["a", "b", "c"])[2].total).toBe(99.99);
  });
});

describe("buildPaymentOptions", () => {
  it("caps prepay at the months left in the school year", async () => {
    const db = useDb({
      balance: 50,
      remaining: 2,
      monthly: 80,
      periods: ["2027-04-01", "2027-05-01"],
    });

    const options = await buildPaymentOptions("family-1");

    expect(db.rpc).toHaveBeenCalledWith("preview_family_prepayment", {
      p_family_id: "family-1",
      p_months: 2,
    });
    expect(options.balanceDue).toBe(50);
    expect(options.prepay.map((c) => c.months)).toEqual([1, 2]);
    expect(options.prepay[1].total).toBe(210);
  });

  it("offers no prepay at the end of the school year, and no balance when in credit", async () => {
    const db = useDb({ balance: -30, remaining: 0 });

    const options = await buildPaymentOptions("family-1");

    expect(options.balanceDue).toBe(0);
    expect(options.prepay).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalledWith("preview_family_prepayment", expect.anything());
  });

  it("asks for an address when the family has none, and for a name when the payer has none", async () => {
    useDb({ balance: 10, remaining: 0, address: null });
    expect(
      await buildPaymentOptions("family-1", { firstName: "Μαρία", lastName: "Παπαδοπούλου" }),
    ).toMatchObject({
      needsAddress: true,
      needsFirstName: false,
      needsLastName: false,
    });

    useDb({ balance: 10, remaining: 0 });
    expect(
      await buildPaymentOptions("family-1", { firstName: "Μαρία", lastName: "  " }),
    ).toMatchObject({
      needsAddress: false,
      needsFirstName: false,
      needsLastName: true,
    });

    useDb({ balance: 10, remaining: 0 });
    expect(
      await buildPaymentOptions("family-1", { firstName: null, lastName: "Τσιούτσιος" }),
    ).toMatchObject({ needsFirstName: true, needsLastName: false });
  });
});

/** Every chain the mock handed out for a table, to inspect what was called. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock chain proxy
function chainsFor(db: ReturnType<typeof useDb>, table: string): any[] {
  return db.from.mock.calls
    .map((call, index) => [call[0], db.from.mock.results[index]?.value] as const)
    .filter(([name]) => name === table)
    .map(([, chain]) => chain);
}

describe("planOrder", () => {
  it("pays exactly the balance", () => {
    const plan = planOrder(OPTIONS, { kind: "balance" });
    expect(plan.amount).toBe(120);
    expect(plan.lineItems).toEqual([
      { student_id: null, description: "Εξόφληση υπολοίπου διδάκτρων", amount: 120 },
    ]);
    expect(plan.coversStart).toBeNull();
  });

  it("refuses to pay a balance that is not owed", () => {
    expect(() => planOrder({ ...OPTIONS, balanceDue: 0 }, { kind: "balance" })).toThrow(
      ExpectedError,
    );
  });

  it("prepays months plus the balance, as two lines that add up", () => {
    const plan = planOrder(OPTIONS, { kind: "prepay", months: 2 });
    expect(plan.amount).toBe(320);
    expect(plan.coversStart).toBe("2027-10-01");
    expect(plan.coversEnd).toBe("2027-11-01");
    expect(plan.lineItems.map((l) => l.amount)).toEqual([120, 200]);
    expect(plan.lineItems[1].description).toBe("Δίδακτρα 10/2027 – 11/2027");
    expect(plan.lineItems.reduce((sum, l) => sum + l.amount, 0)).toBe(plan.amount);
  });

  it("refuses more months than the cap", () => {
    expect(() => planOrder(OPTIONS, { kind: "prepay", months: 4 })).toThrow(ExpectedError);
  });

  it("accepts a custom amount within the limits and rounds it", () => {
    expect(planOrder(OPTIONS, { kind: "custom", amount: 25.005 }).amount).toBe(25.01);
  });

  it.each([0.5, 2000.01, Number.NaN, -10])("refuses a custom amount of %s", (amount) => {
    expect(() => planOrder(OPTIONS, { kind: "custom", amount })).toThrow(ExpectedError);
  });
});

describe("startPayment", () => {
  const input = {
    familyId: "family-1",
    choice: { kind: "balance" as const },
    via: "portal" as const,
    createdBy: "user-1",
    payer: {
      parentId: "parent-1",
      firstName: "Μαρία",
      lastName: "Παπαδοπούλου",
      email: "maria@example.test",
    },
  };

  it("recomputes the amount on the server and returns Viva's checkout URL", async () => {
    const db = useDb({ balance: 75.5, remaining: 0 });

    const url = await startPayment(input);

    expect(url).toBe("https://demo.vivapayments.com/web/checkout?ref=9007199254740993");
    expect(createPaymentOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 7550, merchantTrns: "order-1" }),
      { orderId: "order-1" },
    );
    expect(db.from).toHaveBeenCalledWith("viva_payment_orders");
  });

  it("marks the order failed and shows a friendly error when Viva refuses", async () => {
    useDb({ balance: 75.5, remaining: 0 });
    vi.mocked(createPaymentOrder).mockRejectedValueOnce(new Error("HTTP 400 bad source"));

    await expect(startPayment(input)).rejects.toThrow(/δεν ήταν δυνατό να ξεκινήσει/);
  });

  it("snapshots the family's name and address on the order", async () => {
    const db = useDb({ balance: 20, remaining: 0 });

    await startPayment(input);

    const insert = chainsFor(db, "viva_payment_orders").find((c) => c.insert.mock.calls.length);
    expect(insert.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient_name: "Μαρία Παπαδοπούλου",
        recipient_address: "Ερμού 1, 10563 Αθήνα",
      }),
    );
    // An address already on file is never rewritten.
    expect(chainsFor(db, "families").some((c) => c.update.mock.calls.length)).toBe(false);
  });

  it("refuses to start without an address when the family has none", async () => {
    useDb({ balance: 20, remaining: 0, address: null });

    await expect(startPayment(input)).rejects.toThrow(/διεύθυνση/);
    expect(createPaymentOrder).not.toHaveBeenCalled();
  });

  it("saves a typed address to a family that has none, without overwriting", async () => {
    const db = useDb({ balance: 20, remaining: 0, address: null });

    await startPayment({
      ...input,
      details: { address: { street: "  Ερμού ", number: "5", postalCode: "105 63", city: "Αθήνα" } },
    });

    const update = chainsFor(db, "families").find((c) => c.update.mock.calls.length);
    expect(update.update).toHaveBeenCalledWith({
      address_street: "Ερμού",
      address_number: "5",
      address_postal_code: "10563",
      address_city: "Αθήνα",
      address_legacy: null,
    });
    expect(update.is).toHaveBeenCalledWith("address", null);
    const insert = chainsFor(db, "viva_payment_orders").find((c) => c.insert.mock.calls.length);
    expect(insert.insert).toHaveBeenCalledWith(
      expect.objectContaining({ recipient_address: "Ερμού 5, 105 63 Αθήνα" }),
    );
  });

  it("refuses a typed address without a ΤΚ", async () => {
    useDb({ balance: 20, remaining: 0, address: null });

    await expect(
      startPayment({ ...input, details: { address: { street: "Ερμού", number: "5", city: "Αθήνα" } } }),
    ).rejects.toThrow(/ΤΚ/);
    expect(createPaymentOrder).not.toHaveBeenCalled();
  });

  it("uses a typed name when no payer name is on file, and refuses with neither", async () => {
    const db = useDb({ balance: 20, remaining: 0 });
    const noName = {
      ...input,
      payer: { parentId: null, firstName: null, lastName: null, email: null },
    };

    await expect(startPayment(noName)).rejects.toThrow(/ονοματεπώνυμο/);

    await startPayment({
      ...noName,
      details: { firstName: "Γιώργος", lastName: "Παπαδόπουλος" },
    });
    const insert = chainsFor(db, "viva_payment_orders").find((c) => c.insert.mock.calls.length);
    expect(insert.insert).toHaveBeenCalledWith(
      expect.objectContaining({ recipient_name: "Γιώργος Παπαδόπουλος" }),
    );
    // No parent row to save to.
    expect(chainsFor(db, "family_parents")).toEqual([]);
  });

  it("refuses a receipt with only half the payer's name", async () => {
    useDb({ balance: 20, remaining: 0 });
    const halfName = { ...input, payer: { ...input.payer, lastName: null } };

    await expect(startPayment(halfName)).rejects.toThrow(/ονοματεπώνυμο/);
    expect(createPaymentOrder).not.toHaveBeenCalled();
  });

  it("completes a half name from what the parent typed and saves only the missing part", async () => {
    const db = useDb({ balance: 20, remaining: 0 });

    await startPayment({
      ...input,
      payer: { ...input.payer, firstName: "Βάνα", lastName: null },
      // The part on file wins over anything typed for it.
      details: { firstName: "Άλλη", lastName: "  Βγενοπούλου " },
    });

    const insert = chainsFor(db, "viva_payment_orders").find((c) => c.insert.mock.calls.length);
    expect(insert.insert).toHaveBeenCalledWith(
      expect.objectContaining({ recipient_name: "Βάνα Βγενοπούλου" }),
    );
    const updates = chainsFor(db, "family_parents").filter((c) => c.update.mock.calls.length);
    expect(updates).toHaveLength(1);
    expect(updates[0].update).toHaveBeenCalledWith({ last_name: "Βγενοπούλου" });
    expect(updates[0].eq).toHaveBeenCalledWith("id", "parent-1");
    expect(updates[0].is).toHaveBeenCalledWith("last_name", null);
  });

  it("doesn't touch the parent's row when their full name is on file", async () => {
    const db = useDb({ balance: 20, remaining: 0 });
    await startPayment({ ...input, details: { firstName: "Άλλη", lastName: "Άλλου" } });
    expect(chainsFor(db, "family_parents")).toEqual([]);
  });

  it("refuses when Viva is not configured", async () => {
    vi.mocked(getVivaEnvironment).mockReturnValue(null);
    await expect(startPayment(input)).rejects.toThrow(ExpectedError);
  });
});
