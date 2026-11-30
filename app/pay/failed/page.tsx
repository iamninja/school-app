import { PayResult } from "@/components/pay-result";
import { isVivaConfigured } from "@/lib/viva/client";
import { findOrderStatusByCode } from "@/lib/viva/orders";

/**
 * Viva's Failure URL. Nothing is changed here: a declined payment is
 * recorded from Viva's API (webhook), never from this query string. If the
 * order turns out to be paid after all (e.g. a retry succeeded), say so.
 */
export default async function PayFailedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isVivaConfigured()) {
    return <PayResult state="unavailable" />;
  }

  const params = await searchParams;
  const orderCode = typeof params.s === "string" ? params.s : null;

  if (orderCode) {
    const order = await findOrderStatusByCode(orderCode);
    if (order?.status === "paid") {
      return <PayResult state="paid" receiptLabel={order.receiptLabel} />;
    }
  }

  return <PayResult state="failed" />;
}
