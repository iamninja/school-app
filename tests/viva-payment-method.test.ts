import { describe, expect, it } from "vitest";

import { aadePaymentMethodFor, describeVivaMethod } from "@/lib/viva/payment-method";

describe("aadePaymentMethodFor", () => {
  it.each([
    [{ transactionTypeId: 5, bankId: "NET_VISA" }, 7],
    [{ transactionTypeId: 6, bankId: "NET_MASTER" }, 7],
    [{ transactionTypeId: 0, bankId: null }, 7],
    [{ transactionTypeId: 9, bankId: null }, 7],
    [{ transactionTypeId: 60, bankId: "NET_IRIS" }, 8],
    [{ transactionTypeId: null, bankId: "NET_IRIS" }, 8],
    [{ transactionTypeId: null, bankId: "NET_VISA" }, 7],
    [{ transactionTypeId: 48, bankId: "NET_PAYPAL" }, null],
    [{ transactionTypeId: 52, bankId: "NET_KLARNA" }, null],
    [{ transactionTypeId: 44, bankId: "NET_DDBT" }, null],
    [{ transactionTypeId: null, bankId: null }, null],
  ])("%o -> %s", (transaction, expected) => {
    expect(aadePaymentMethodFor(transaction)).toBe(expected);
  });

  it("never maps a refund to a payment code", () => {
    expect(aadePaymentMethodFor({ transactionTypeId: 4, bankId: "NET_VISA" })).toBeNull();
    expect(aadePaymentMethodFor({ transactionTypeId: 61, bankId: null })).toBeNull();
  });
});

describe("describeVivaMethod", () => {
  it("names the type and bank for the review note", () => {
    expect(describeVivaMethod({ transactionTypeId: 48, bankId: "NET_PAYPAL" })).toBe(
      "Viva type 48 (NET_PAYPAL)",
    );
    expect(describeVivaMethod({ transactionTypeId: null, bankId: null })).toBe(
      "Viva unknown type",
    );
  });
});
