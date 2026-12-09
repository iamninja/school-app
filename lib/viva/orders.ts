import "server-only";
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

import { ExpectedError } from "@/lib/expected-error";
import {
  familyAddressColumns,
  formatAddress,
  requireAddress,
  requireRecipientName,
  type AddressInput,
} from "@/lib/address";
import { joinName, normalizeNamePart } from "@/lib/person-name";
import { submitReceiptToMyData } from "@/lib/mydata/submit-receipt";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  checkoutUrl,
  createPaymentOrder,
  getVivaEnvironment,
  retrieveTransaction,
} from "./client";
import { logVivaCall } from "./log";
import { aadePaymentMethodFor, describeVivaMethod } from "./payment-method";
import {
  CUSTOM_AMOUNT_MAX,
  CUSTOM_AMOUNT_MIN,
  buildPrepayChoices,
  formatPeriod,
  roundCents,
  type PayerDetails,
  type PaymentChoice,
  type PaymentOptions,
} from "./payment-options";

/**
 * Settling Viva payments. Both the webhook and the return page call
 * verifyAndSettle; the payment is decided only by what Viva's Retrieve
 * Transaction API says, never by a webhook payload or a query string.
 * settle_viva_order is idempotent, so the two paths racing each other
 * issue exactly one receipt.
 */

/** Viva transaction statuses (statusId) we act on. */
const STATUS_PAID = "F";
const STATUS_PENDING = "A";
/** E = error/declined, X = cancelled. */
const FAILED_STATUSES = new Set(["E", "X"]);

export type SettleOutcome =
  | "paid"
  | "pending"
  | "failed"
  | "needs_review"
  | "unknown_order";

export interface SettleResult {
  outcome: SettleOutcome;
  orderId: string | null;
  familyId: string | null;
  /** e.g. "Α-42", once a receipt exists. */
  receiptLabel: string | null;
}

interface OrderRow {
  id: string;
  family_id: string;
  amount: number | string;
  status: string;
  receipt_id: string | null;
}

async function findOrder(orderCode: string): Promise<OrderRow | null> {
  const { data, error } = await createServiceRoleClient()
    .from("viva_payment_orders")
    .select("id, family_id, amount, status, receipt_id")
    .eq("order_code", orderCode)
    .maybeSingle();
  if (error) throw error;
  return (data as OrderRow | null) ?? null;
}

async function receiptLabel(receiptId: string | null): Promise<string | null> {
  if (!receiptId) return null;
  const { data } = await createServiceRoleClient()
    .from("receipts")
    .select("series, receipt_number")
    .eq("id", receiptId)
    .maybeSingle();
  return data ? `${data.series}-${data.receipt_number}` : null;
}

/** Read-only status for the return pages; never changes anything. */
export async function findOrderStatusByCode(
  orderCode: string,
): Promise<{ status: string; receiptLabel: string | null } | null> {
  if (!/^\d{1,20}$/.test(orderCode)) return null;
  const order = await findOrder(orderCode);
  if (!order) return null;
  return { status: order.status, receiptLabel: await receiptLabel(order.receipt_id) };
}

/**
 * Marks a still-pending order failed. Never touches an order that is
 * already paid or parked for review.
 */
export async function markOrderFailed(
  orderCode: string,
  reason: string,
): Promise<void> {
  const { error } = await createServiceRoleClient()
    .from("viva_payment_orders")
    .update({ status: "failed", last_error: reason })
    .eq("order_code", orderCode)
    .in("status", ["pending", "failed"]);
  if (error) throw error;
}

/**
 * Sends the new receipt to myDATA after the response. The myDATA guard
 * keeps this on the sandbox outside the live production site; any failure
 * leaves the receipt "failed"/"not submitted" for the teacher to retry
 * from the Receipts tab, exactly like a receipt they issued by hand.
 */
function submitToMyDataAfterResponse(receiptId: string): void {
  after(async () => {
    try {
      await submitReceiptToMyData(createServiceRoleClient(), receiptId, {
        source: "online_payment",
      });
    } catch (error: unknown) {
      // The receipt stays "not submitted"/"failed" for the teacher to retry
      // from the Receipts tab; say why in the server log too.
      console.warn(
        `[viva] receipt ${receiptId} was not sent to myDATA: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Expected refusals (integration off, production blocked here) are
      // normal; only surprises go to Sentry.
      if (!(error instanceof ExpectedError)) {
        Sentry.captureException(error, {
          tags: { area: "viva-mydata-submit" },
          extra: { receiptId },
        });
      }
    }
  });
}

/**
 * Looks the transaction up with Viva and, when it is paid and matches its
 * order, settles the order (issuing the receipt). Throws only on transient
 * problems (Viva or the database unreachable), so the webhook can answer
 * 500 and let Viva retry.
 */
export async function verifyAndSettle(transactionId: string): Promise<SettleResult> {
  const transaction = await retrieveTransaction(transactionId);
  const order = await findOrder(transaction.orderCode);
  const environment = getVivaEnvironment();

  if (!order) {
    await logVivaCall({
      kind: "settle",
      environment,
      orderCode: transaction.orderCode,
      transactionId: transaction.transactionId,
      success: false,
      error: "No payment order with this order code",
      requestBody: { statusId: transaction.statusId, amount: transaction.amount },
    });
    return { outcome: "unknown_order", orderId: null, familyId: null, receiptLabel: null };
  }

  const base = {
    environment,
    orderId: order.id,
    orderCode: transaction.orderCode,
    transactionId: transaction.transactionId,
  };
  const expectedCents = Math.round(Number(order.amount) * 100);

  if (transaction.statusId !== STATUS_PAID) {
    const failed = FAILED_STATUSES.has(transaction.statusId);
    if (failed) {
      await markOrderFailed(
        transaction.orderCode,
        `Viva transaction status ${transaction.statusId}`,
      );
    }
    await logVivaCall({
      ...base,
      kind: "settle",
      success: false,
      error: `Not settled: Viva status is ${transaction.statusId}`,
      requestBody: {
        statusId: transaction.statusId,
        paidCents: transaction.amountCents,
        expectedCents,
      },
    });
    return {
      outcome: failed
        ? "failed"
        : transaction.statusId === STATUS_PENDING
          ? "pending"
          : "needs_review",
      orderId: order.id,
      familyId: order.family_id,
      receiptLabel: await receiptLabel(order.receipt_id),
    };
  }

  // The receipt's AADE payment method comes from how Viva says it was paid.
  // No clear code (PayPal, Klarna, ...) means no automatic receipt: park the
  // order for the teacher rather than file a wrong code with myDATA.
  const paymentMethod = aadePaymentMethodFor(transaction);
  if (paymentMethod === null) {
    const method = describeVivaMethod(transaction);
    const { error: parkError } = await createServiceRoleClient()
      .from("viva_payment_orders")
      .update({
        status: "needs_review",
        viva_transaction_id: transaction.transactionId,
        last_error: `Paid with ${method}: no automatic receipt for this method - issue it by hand`,
      })
      .eq("id", order.id)
      .in("status", ["pending", "failed", "expired"]);
    await logVivaCall({
      ...base,
      kind: "settle",
      success: false,
      error: parkError
        ? parkError.message
        : `Not settled: no AADE payment method for ${method}`,
      requestBody: {
        statusId: transaction.statusId,
        transactionTypeId: transaction.transactionTypeId,
        bankId: transaction.bankId,
        paidCents: transaction.amountCents,
        expectedCents,
      },
    });
    if (parkError) throw parkError;
    Sentry.captureMessage("Viva payment with no AADE payment method", {
      level: "warning",
      tags: { area: "viva-settle" },
      extra: { orderId: order.id, method },
    });
    return {
      outcome: "needs_review",
      orderId: order.id,
      familyId: order.family_id,
      receiptLabel: null,
    };
  }

  const { data, error } = await createServiceRoleClient().rpc("settle_viva_order", {
    p_order_code: transaction.orderCode,
    p_transaction_id: transaction.transactionId,
    p_amount: transaction.amountCents / 100,
    p_payment_method: paymentMethod,
  });

  const row = (
    data as Array<{ status: string; receipt_id: string | null; issued: boolean }> | null
  )?.[0];

  await logVivaCall({
    ...base,
    kind: "settle",
    success: !error && row?.status === "paid",
    error: error
      ? error.message
      : row?.status === "needs_review"
        ? `Amount mismatch: Viva paid ${transaction.amountCents / 100}, order is for ${Number(order.amount)}`
        : null,
    requestBody: {
      statusId: transaction.statusId,
      paidCents: transaction.amountCents,
      expectedCents,
      transactionTypeId: transaction.transactionTypeId,
      bankId: transaction.bankId,
      paymentMethod,
    },
    response: row ?? null,
  });

  if (error) throw error;

  const outcome: SettleOutcome = row?.status === "paid" ? "paid" : "needs_review";

  // Only the call that issued the receipt submits it (decided under the row
  // lock in settle_viva_order), so the webhook and the return page racing
  // each other never send it to myDATA twice.
  if (outcome === "paid" && row?.receipt_id && row.issued) {
    submitToMyDataAfterResponse(row.receipt_id);
  }

  if (outcome === "needs_review") {
    Sentry.captureMessage("Viva payment amount differs from its order", {
      level: "warning",
      tags: { area: "viva-settle" },
      extra: { orderId: order.id, paidCents: transaction.amountCents, expectedCents },
    });
  }

  return {
    outcome,
    orderId: order.id,
    familyId: order.family_id,
    receiptLabel: await receiptLabel(row?.receipt_id ?? null),
  };
}

// ---------------------------------------------------------------------------
// Starting a payment
// ---------------------------------------------------------------------------

/**
 * What the family can pay online right now. Computed with the service-role
 * client: callers (the parent action, the payment-link page) must have
 * authorized access to `familyId` first.
 */
export async function buildPaymentOptions(
  familyId: string,
  payer: PayerName = { firstName: null, lastName: null },
): Promise<PaymentOptions> {
  const admin = createServiceRoleClient();

  const { data: family, error: familyError } = await admin
    .from("families")
    .select("balance, address")
    .eq("id", familyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (familyError) throw familyError;
  if (!family) throw new ExpectedError("Δεν βρέθηκε η οικογένεια");

  const balanceDue = Math.max(roundCents(Number(family.balance)), 0);

  const { data: maxMonths, error: capError } = await admin.rpc(
    "remaining_billable_months",
    { p_family_id: familyId },
  );
  if (capError) throw capError;

  let monthlyAmount = 0;
  let periods: string[] = [];
  if (typeof maxMonths === "number" && maxMonths > 0) {
    const { data, error } = await admin.rpc("preview_family_prepayment", {
      p_family_id: familyId,
      p_months: maxMonths,
    });
    if (error) throw error;
    const row = (data as Array<{ periods: string[]; monthly_amount: number }> | null)?.[0];
    monthlyAmount = roundCents(Number(row?.monthly_amount ?? 0));
    periods = row?.periods ?? [];
  }

  return {
    balanceDue,
    monthlyAmount,
    prepay: buildPrepayChoices(balanceDue, monthlyAmount, periods),
    customMin: CUSTOM_AMOUNT_MIN,
    customMax: CUSTOM_AMOUNT_MAX,
    needsAddress: !family.address,
    needsFirstName: !payer.firstName?.trim(),
    needsLastName: !payer.lastName?.trim(),
  };
}

interface PlannedOrder {
  kind: PaymentChoice["kind"];
  amount: number;
  customerTrns: string;
  lineItems: Array<{ student_id: null; description: string; amount: number }>;
  coversStart: string | null;
  coversEnd: string | null;
}

/** Turns the chosen option into an amount the server computed itself. */
export function planOrder(options: PaymentOptions, choice: PaymentChoice): PlannedOrder {
  if (choice.kind === "balance") {
    if (options.balanceDue <= 0) {
      throw new ExpectedError("Δεν υπάρχει οφειλή για εξόφληση");
    }
    return {
      kind: "balance",
      amount: options.balanceDue,
      customerTrns: "Εξόφληση διδάκτρων",
      lineItems: [
        { student_id: null, description: "Εξόφληση υπολοίπου διδάκτρων", amount: options.balanceDue },
      ],
      coversStart: null,
      coversEnd: null,
    };
  }

  if (choice.kind === "prepay") {
    const option = options.prepay.find((item) => item.months === choice.months);
    if (!option) {
      throw new ExpectedError("Δεν είναι δυνατή η προπληρωμή τόσων μηνών");
    }
    const tuition = roundCents(option.total - options.balanceDue);
    const range =
      option.firstPeriod === option.lastPeriod
        ? formatPeriod(option.firstPeriod)
        : `${formatPeriod(option.firstPeriod)} – ${formatPeriod(option.lastPeriod)}`;
    const lineItems: PlannedOrder["lineItems"] = [];
    if (options.balanceDue > 0) {
      lineItems.push({
        student_id: null,
        description: "Εξόφληση υπολοίπου διδάκτρων",
        amount: options.balanceDue,
      });
    }
    lineItems.push({ student_id: null, description: `Δίδακτρα ${range}`, amount: tuition });
    return {
      kind: "prepay",
      amount: option.total,
      customerTrns: `Δίδακτρα ${range}`,
      lineItems,
      coversStart: option.firstPeriod,
      coversEnd: option.lastPeriod,
    };
  }

  const amount = roundCents(Number(choice.amount));
  if (
    !Number.isFinite(amount) ||
    amount < options.customMin ||
    amount > options.customMax
  ) {
    throw new ExpectedError(
      `Το ποσό πρέπει να είναι από ${options.customMin} έως ${options.customMax} €`,
    );
  }
  return {
    kind: "custom",
    amount,
    customerTrns: "Πληρωμή διδάκτρων",
    lineItems: [{ student_id: null, description: "Πληρωμή διδάκτρων", amount }],
    coversStart: null,
    coversEnd: null,
  };
}

/**
 * The family's address, or - when it has none yet - the one the parent
 * typed, which is then saved to the family. Only an empty address is ever
 * filled, so a pay link (which works without a login) can't overwrite one.
 * An old one-line address counts as an address: it is printed as it is.
 */
async function familyAddressForOrder(
  admin: ReturnType<typeof createServiceRoleClient>,
  familyId: string,
  typed: AddressInput | undefined,
): Promise<string> {
  const { data: family, error } = await admin
    .from("families")
    .select("address")
    .eq("id", familyId)
    .maybeSingle();
  if (error) throw error;
  if (family?.address) return family.address;

  const address = requireAddress(typed);
  const { error: saveError } = await admin
    .from("families")
    .update(familyAddressColumns(address))
    .eq("id", familyId)
    .is("address", null);
  if (saveError) throw saveError;
  return formatAddress(address);
}

/** The payer's name as on file (family_parents first_name / last_name). */
export interface PayerName {
  firstName: string | null;
  lastName: string | null;
}

/**
 * The payer's full name for the receipt: what's on file, with any missing
 * part taken from what the parent typed. Throws unless both parts end up
 * present (ΠΟΛ.1002/2014 needs the full name).
 */
function payerNameForOrder(
  payer: PayerName,
  details: PayerDetails | undefined,
): { firstName: string; lastName: string; fill: Partial<Record<"first_name" | "last_name", string>> } {
  const onFile = {
    first: normalizeNamePart(payer.firstName),
    last: normalizeNamePart(payer.lastName),
  };
  const firstName = onFile.first ?? normalizeNamePart(details?.firstName);
  const lastName = onFile.last ?? normalizeNamePart(details?.lastName);
  if (!firstName || !lastName) {
    throw new ExpectedError(
      "Το ονοματεπώνυμο του πελάτη είναι υποχρεωτικό στην απόδειξη",
    );
  }
  const fill: Partial<Record<"first_name" | "last_name", string>> = {};
  if (!onFile.first) fill.first_name = firstName;
  if (!onFile.last) fill.last_name = lastName;
  return { firstName, lastName, fill };
}

/**
 * Saves the name parts the parent typed to their row. Like the address,
 * only an empty part is ever filled, so a pay link can't overwrite a name.
 */
async function savePayerName(
  admin: ReturnType<typeof createServiceRoleClient>,
  parentId: string | null,
  fill: Partial<Record<"first_name" | "last_name", string>>,
): Promise<void> {
  if (!parentId) return;
  for (const column of ["first_name", "last_name"] as const) {
    const value = fill[column];
    if (!value) continue;
    const { error } = await admin
      .from("family_parents")
      .update({ [column]: value })
      .eq("id", parentId)
      .is(column, null);
    if (error) throw error;
  }
}

export interface StartPaymentInput {
  familyId: string;
  choice: PaymentChoice;
  via: "portal" | "link";
  createdBy: string | null;
  /**
   * The parent paying (portal) or the family's primary parent (link):
   * their row id (null if the family has none) and name as on file.
   */
  payer: PayerName & { parentId: string | null; email: string | null };
  /** Name/address the parent typed because the family's file lacked them. */
  details?: PayerDetails;
}

/**
 * Records the order, creates it at Viva and returns the Smart Checkout URL
 * to redirect to. The caller must have authorized access to the family.
 */
export async function startPayment(input: StartPaymentInput): Promise<string> {
  const environment = getVivaEnvironment();
  if (!environment) {
    throw new ExpectedError("Οι πληρωμές online δεν είναι διαθέσιμες");
  }

  const admin = createServiceRoleClient();

  // ΠΟΛ.1002/2014: the receipt this payment produces must show the
  // customer's full name and address. Whatever the family's file lacks, the
  // parent supplied in the dialog.
  const payerName = payerNameForOrder(input.payer, input.details);
  const recipientName = requireRecipientName(
    joinName(payerName.firstName, payerName.lastName),
  );
  const recipientAddress = await familyAddressForOrder(
    admin,
    input.familyId,
    input.details?.address,
  );
  await savePayerName(admin, input.payer.parentId, payerName.fill);

  const options = await buildPaymentOptions(input.familyId, payerName);
  const plan = planOrder(options, input.choice);

  const { data: order, error: insertError } = await admin
    .from("viva_payment_orders")
    .insert({
      family_id: input.familyId,
      amount: plan.amount,
      kind: plan.kind,
      via: input.via,
      environment,
      recipient_name: recipientName,
      recipient_address: recipientAddress,
      line_items: plan.lineItems,
      covers_period_start: plan.coversStart,
      covers_period_end: plan.coversEnd,
      created_by: input.createdBy,
    })
    .select("id")
    .single();
  if (insertError || !order) throw insertError ?? new Error("Order insert failed");

  let orderCode: string;
  try {
    ({ orderCode } = await createPaymentOrder(
      {
        amountCents: Math.round(plan.amount * 100),
        customerTrns: plan.customerTrns,
        merchantTrns: order.id,
        email: input.payer.email ?? undefined,
        fullName: recipientName,
      },
      { orderId: order.id },
    ));
  } catch (error: unknown) {
    await admin
      .from("viva_payment_orders")
      .update({
        status: "failed",
        last_error: error instanceof Error ? error.message.slice(0, 500) : "Viva error",
      })
      .eq("id", order.id);
    Sentry.captureException(error, { tags: { area: "viva-start" } });
    throw new ExpectedError(
      "Η πληρωμή δεν ήταν δυνατό να ξεκινήσει. Δοκιμάστε ξανά σε λίγο.",
    );
  }

  const { error: codeError } = await admin
    .from("viva_payment_orders")
    .update({ order_code: orderCode })
    .eq("id", order.id);
  if (codeError) throw codeError;

  return checkoutUrl(orderCode);
}
