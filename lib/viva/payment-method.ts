/**
 * Which AADE (myDATA) payment method code a verified Viva transaction maps
 * to, for the receipt it issues. Source: Viva's "TransactionTypeId" and
 * "BankId" tables (developer.viva.com/integration-reference/response-codes,
 * checked 2026-12-01); AADE codes as in lib/payment-methods.ts.
 *
 * Returns null for anything without a clear AADE code (PayPal, Klarna,
 * direct debit, ...): those are never settled automatically, so a wrong
 * code is never filed with myDATA - the order is parked for review and the
 * teacher issues that receipt by hand.
 */

/** AADE 7: POS / e-POS (card). */
export const AADE_CARD = 7;
/** AADE 8: IRIS instant payments. */
export const AADE_IRIS = 8;

/**
 * Viva TransactionTypeIds for card payments, including Apple Pay / Google
 * Pay, which Viva records as card charges: 0 capture, 5 charge,
 * 6 charge in instalments, 9 wallet charge.
 */
const CARD_TYPES = new Set([0, 5, 6, 9]);
/** Viva TransactionTypeId 60: IRIS. */
const IRIS_TYPE = 60;

export function aadePaymentMethodFor(transaction: {
  transactionTypeId: number | null;
  bankId: string | null;
}): number | null {
  if (transaction.transactionTypeId === IRIS_TYPE || transaction.bankId === "NET_IRIS") {
    return AADE_IRIS;
  }
  if (transaction.transactionTypeId !== null) {
    return CARD_TYPES.has(transaction.transactionTypeId) ? AADE_CARD : null;
  }
  // No type at all: trust only the card-scheme bank ids.
  if (
    transaction.bankId &&
    ["NET_VISA", "NET_MASTER", "NET_AMEX", "NET_DINERS", "NET_JCB", "NET_CUP"].includes(
      transaction.bankId,
    )
  ) {
    return AADE_CARD;
  }
  return null;
}

/** A readable name for the review note, e.g. "Viva type 48 (NET_PAYPAL)". */
export function describeVivaMethod(transaction: {
  transactionTypeId: number | null;
  bankId: string | null;
}): string {
  const type =
    transaction.transactionTypeId === null ? "unknown type" : `type ${transaction.transactionTypeId}`;
  return transaction.bankId ? `Viva ${type} (${transaction.bankId})` : `Viva ${type}`;
}
