import * as Sentry from "@sentry/nextjs";

import { PayResult, type PayResultState } from "@/components/pay-result";
import { isVivaConfigured } from "@/lib/viva/client";
import {
  findOrderStatusByCode,
  verifyAndSettle,
  type SettleOutcome,
  type SettleResult,
} from "@/lib/viva/orders";

const STATE_FOR_OUTCOME: Record<SettleOutcome, PayResultState> = {
  paid: "paid",
  pending: "processing",
  failed: "failed",
  needs_review: "review",
  unknown_order: "not_found",
};

/**
 * Viva's Success URL. Viva appends t (transaction id) and s (order code).
 * The query string is never trusted: verifyAndSettle asks Viva's API, so
 * this page settles the payment even when no webhook arrives (e.g. local
 * testing) - and settling twice is safe, so racing the webhook is fine.
 */
export default async function PayReturnPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isVivaConfigured()) {
    return <PayResult state="unavailable" />;
  }

  const params = await searchParams;
  const transactionId = typeof params.t === "string" ? params.t : null;
  const orderCode = typeof params.s === "string" ? params.s : null;

  if (transactionId) {
    let result: SettleResult | null = null;
    try {
      result = await verifyAndSettle(transactionId);
    } catch (error: unknown) {
      // Viva or the database was unreachable: the webhook will settle it.
      Sentry.captureException(error, { tags: { area: "viva-return" } });
    }
    if (!result) {
      return <PayResult state="processing" />;
    }
    return (
      <PayResult
        state={STATE_FOR_OUTCOME[result.outcome]}
        receiptLabel={result.receiptLabel}
      />
    );
  }

  if (orderCode) {
    const order = await findOrderStatusByCode(orderCode);
    if (order?.status === "paid") {
      return <PayResult state="paid" receiptLabel={order.receiptLabel} />;
    }
    if (order) return <PayResult state="processing" />;
  }

  return <PayResult state="not_found" />;
}
