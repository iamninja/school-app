import type { SupabaseClient } from "@supabase/supabase-js";

import type { Receipt, ReceiptLineItem } from "@/lib/types/database";

/**
 * Shared between the teacher's own receipt actions and the parent
 * dashboard's read-only receipt fetch (for the tuition history "view
 * receipt" flow) - same columns, same line-item attach logic, so the two
 * can't silently drift into returning different shapes of the same table.
 */
export const RECEIPT_COLUMNS =
  "id, series, receipt_number, issue_date, recipient_name, recipient_afm, recipient_address, family_id, total_amount, vat_category, payment_method, notes, mydata_status, mydata_mark, mydata_uid, mydata_error, mydata_submitted_at, mydata_environment, mydata_last_verified_at, mydata_last_verified_ok, mydata_warning, emailed_at, created_at, counts_toward_balance, covers_period_start, covers_period_end, covers_agreed_amount, voided_at, void_reason, mydata_cancellation_mark";

const LINE_ITEM_CHUNK = 100;

export async function attachLineItems(
  supabase: SupabaseClient,
  receipts: Omit<Receipt, "lineItems">[],
): Promise<Receipt[]> {
  if (receipts.length === 0) {
    return [];
  }

  // In chunks: every id goes into the request URL, which gets too long at a
  // few hundred receipts; a chunk also stays well under the 1000-row cap.
  const ids = receipts.map((receipt) => receipt.id);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += LINE_ITEM_CHUNK) {
    chunks.push(ids.slice(i, i + LINE_ITEM_CHUNK));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("receipt_line_items")
        .select("id, receipt_id, student_id, description, amount, order_index")
        .in("receipt_id", chunk)
        .order("order_index", { ascending: true }),
    ),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    throw failed.error;
  }
  const items = results.flatMap((result) => result.data ?? []);

  const byReceipt = new Map<string, ReceiptLineItem[]>();
  for (const item of items ?? []) {
    const list = byReceipt.get(item.receipt_id) ?? [];
    list.push({
      id: item.id,
      student_id: item.student_id,
      description: item.description,
      amount: Number(item.amount),
      order_index: item.order_index,
    });
    byReceipt.set(item.receipt_id, list);
  }

  const familyAddresses = await familyAddressesFor(supabase, receipts);

  return receipts.map((receipt) => ({
    ...receipt,
    // Receipts issued before addresses were stored (ΠΟΛ.1002) show the
    // family's current address. Display only - the row is never written.
    recipient_address:
      receipt.recipient_address ??
      (receipt.family_id ? familyAddresses.get(receipt.family_id) ?? null : null),
    total_amount: Number(receipt.total_amount),
    covers_agreed_amount:
      receipt.covers_agreed_amount == null
        ? null
        : Number(receipt.covers_agreed_amount),
    lineItems: byReceipt.get(receipt.id) ?? [],
  }));
}

/**
 * Addresses of the families whose receipts have none stored. Best effort:
 * a failed lookup just leaves those receipts without one, as before.
 */
async function familyAddressesFor(
  supabase: SupabaseClient,
  receipts: Omit<Receipt, "lineItems">[],
): Promise<Map<string, string>> {
  const familyIds = [
    ...new Set(
      receipts
        .filter((receipt) => !receipt.recipient_address && receipt.family_id)
        .map((receipt) => receipt.family_id as string),
    ),
  ];
  const addresses = new Map<string, string>();
  if (familyIds.length === 0) return addresses;

  try {
    const { data, error } = await supabase
      .from("families")
      .select("id, address")
      .in("id", familyIds);
    if (error) return addresses;
    for (const row of (data ?? []) as Array<{ id: string; address: string | null }>) {
      if (row.address) addresses.set(row.id, row.address);
    }
  } catch {
    // Display-only nicety; never block showing a receipt.
  }
  return addresses;
}
