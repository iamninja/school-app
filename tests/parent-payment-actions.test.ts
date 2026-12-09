import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/viva/client", () => ({ isVivaConfigured: vi.fn(() => true) }));
vi.mock("@/lib/viva/orders", () => ({
  buildPaymentOptions: vi.fn(async () => ({ balanceDue: 10 })),
  startPayment: vi.fn(async () => "https://demo.vivapayments.com/web/checkout?ref=1"),
}));

import {
  getParentPaymentOptionsAction,
  startParentPaymentAction,
} from "@/app/auth/parent/payment-actions";
import { ExpectedError } from "@/lib/expected-error";
import { createClient } from "@/lib/supabase/server";
import { isVivaConfigured } from "@/lib/viva/client";
import { buildPaymentOptions, startPayment } from "@/lib/viva/orders";
import { createMockSupabaseClient } from "./support/mock-supabase";

function asParent(parentRow: unknown, user: { id: string } | null = { id: "user-1" }) {
  const client = createMockSupabaseClient(
    { family_parents: { data: parentRow, error: null } },
    user,
  );
  vi.mocked(createClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof createClient>>,
  );
}

const PARENT = {
  id: "parent-1",
  family_id: "family-1",
  first_name: "Μαρία",
  last_name: null,
  email: "maria@example.test",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isVivaConfigured).mockReturnValue(true);
});

describe("parent payment actions", () => {
  it("loads options for the logged-in parent's own family only", async () => {
    asParent(PARENT);
    const result = await getParentPaymentOptionsAction();
    expect(result).toEqual({ success: true, data: { balanceDue: 10 } });
    expect(buildPaymentOptions).toHaveBeenCalledWith(
      "family-1",
      expect.objectContaining({ firstName: "Μαρία", lastName: null }),
    );
  });

  it("starts a portal payment for the parent's family with only the chosen option", async () => {
    asParent(PARENT);
    const result = await startParentPaymentAction({ kind: "prepay", months: 2 });
    expect(result).toEqual({
      success: true,
      data: { url: "https://demo.vivapayments.com/web/checkout?ref=1" },
    });
    expect(startPayment).toHaveBeenCalledWith({
      familyId: "family-1",
      choice: { kind: "prepay", months: 2 },
      via: "portal",
      createdBy: "user-1",
      payer: {
        parentId: "parent-1",
        firstName: "Μαρία",
        lastName: null,
        email: "maria@example.test",
      },
    });
  });

  it("passes on the name/address the parent typed, keeping only strings", async () => {
    asParent(PARENT);
    await startParentPaymentAction({ kind: "balance" }, {
      address: {
        street: "Ερμού",
        number: 1 as unknown as string,
        postalCode: "10563",
        city: "Αθήνα",
      },
      firstName: 42 as unknown as string,
      lastName: "Παπαδοπούλου",
    });
    expect(startPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        details: {
          address: { street: "Ερμού", number: undefined, postalCode: "10563", city: "Αθήνα" },
          firstName: undefined,
          lastName: "Παπαδοπούλου",
        },
      }),
    );
  });

  it("drops an address that isn't an object of fields", async () => {
    asParent(PARENT);
    await startParentPaymentAction({ kind: "balance" }, {
      address: "Ερμού 1, 10563 Αθήνα" as unknown as { street: string },
    });
    expect(startPayment).toHaveBeenCalledWith(
      expect.objectContaining({ details: { address: undefined, firstName: undefined, lastName: undefined } }),
    );
  });

  it("refuses without a login or a parent record", async () => {
    asParent(null, null);
    expect((await startParentPaymentAction({ kind: "balance" })).success).toBe(false);

    asParent(null);
    expect((await getParentPaymentOptionsAction()).success).toBe(false);
    expect(startPayment).not.toHaveBeenCalled();
  });

  it("refuses when Viva is not configured", async () => {
    vi.mocked(isVivaConfigured).mockReturnValue(false);
    asParent(PARENT);
    const result = await startParentPaymentAction({ kind: "balance" });
    expect(result.success).toBe(false);
    expect(startPayment).not.toHaveBeenCalled();
  });

  it("passes expected errors through and hides unexpected ones", async () => {
    asParent(PARENT);
    vi.mocked(startPayment).mockRejectedValueOnce(
      new ExpectedError("Δεν υπάρχει οφειλή για εξόφληση"),
    );
    expect(await startParentPaymentAction({ kind: "balance" })).toEqual({
      success: false,
      error: "Δεν υπάρχει οφειλή για εξόφληση",
    });

    vi.mocked(startPayment).mockRejectedValueOnce(new Error("db password leaked here"));
    const hidden = await startParentPaymentAction({ kind: "balance" });
    expect(hidden).toEqual({ success: false, error: "Η πληρωμή δεν ήταν δυνατό να ξεκινήσει" });
  });
});
