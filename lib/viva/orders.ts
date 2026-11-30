import "server-only";
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

import { ExpectedError } from "@/lib/expected-error";
import { submitReceiptToMyData } from "@/lib/mydata/submit-receipt";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getVivaEnvironment, retrieveTransaction } from "./client";
import { logVivaCall } from "./log";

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
      // Expected refusals (integration off, production blocked here) are
      // normal and visible on the receipt; only surprises go to Sentry.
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

  const { data, error } = await createServiceRoleClient().rpc("settle_viva_order", {
    p_order_code: transaction.orderCode,
    p_transaction_id: transaction.transactionId,
    p_amount: transaction.amountCents / 100,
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
