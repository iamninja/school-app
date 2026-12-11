import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ExpectedError } from "@/lib/expected-error";
import { assertMyDataProductionAllowed, cancelInvoice } from "@/lib/mydata/client";
import { RECEIPT_COLUMNS, attachLineItems } from "@/lib/receipts";
import type { Receipt } from "@/lib/types/database";

export const VOID_REASON_MAX = 500;

/**
 * Voids an issued receipt: it keeps its series and number, stays visible as
 * «Ακυρωμένη», and stops counting toward the family's balance (the
 * receipts_void_unwind_ledger trigger takes its credit back, and for a
 * multi-month receipt its future months and discount).
 *
 * A receipt that was filed with myDATA is cancelled there first
 * (CancelInvoice), always in the environment it was filed in. If AADE
 * refuses, nothing changes locally. The caller authorises the teacher.
 */
export async function voidReceipt(
  supabase: SupabaseClient,
  receiptId: string,
  rawReason: string,
): Promise<Receipt> {
  const reason = rawReason.trim();
  if (!reason) {
    throw new ExpectedError("Give a reason for voiding the receipt");
  }
  if (reason.length > VOID_REASON_MAX) {
    throw new ExpectedError(
      `Keep the reason under ${VOID_REASON_MAX} characters`,
    );
  }

  const { data: receipt, error: fetchError } = await supabase
    .from("receipts")
    .select(
      "id, series, receipt_number, family_id, covers_period_start, mydata_status, mydata_mark, mydata_environment, voided_at",
    )
    .eq("id", receiptId)
    .single();

  if (fetchError || !receipt) {
    throw new Error("Receipt not found");
  }
  if (receipt.voided_at) {
    throw new ExpectedError("This receipt is already voided");
  }

  // Voiding the receipt that opened a multi-month deal takes back its
  // future months and discount while later instalment receipts keep their
  // credit, which would leave the family in credit.
  if (receipt.covers_period_start && receipt.family_id) {
    const { count } = await supabase
      .from("receipts")
      .select("id", { count: "exact", head: true })
      .eq("family_id", receipt.family_id)
      .gt("receipt_number", receipt.receipt_number)
      .is("voided_at", null);

    if ((count ?? 0) > 0) {
      throw new ExpectedError(
        "This receipt opened a multi-month deal and later receipts exist for the family. Void those first.",
      );
    }
  }

  let cancellationMark: string | null = null;

  if (receipt.mydata_status === "submitted" && receipt.mydata_mark) {
    const environment = receipt.mydata_environment as
      | "sandbox"
      | "production"
      | null;
    if (!environment) {
      throw new ExpectedError(
        "This receipt has a myDATA MARK but no environment on record, so it can't be cancelled automatically",
      );
    }
    // Same guard as sending: dev and local deployments can only ever reach
    // the sandbox. cancelInvoice checks again when it builds the URL.
    if (environment === "production") assertMyDataProductionAllowed();

    cancellationMark = await earlierCancellationMark(
      supabase,
      receipt.id,
      receipt.mydata_mark,
      environment,
    );

    if (!cancellationMark) {
      const result = await cancelInvoice(receipt.mydata_mark, environment);

      // Logged on both paths, before the receipt changes: if the update
      // below fails, this row is what lets the retry skip AADE.
      await supabase.from("mydata_submission_log").insert({
        receipt_id: receipt.id,
        kind: "cancel",
        environment,
        success: result.ok,
        mark: result.ok ? result.cancellationMark : null,
        error: result.ok ? null : result.error,
        raw_response: result.raw.slice(0, 10000),
      });

      if (!result.ok) {
        throw new ExpectedError(result.error);
      }
      cancellationMark = result.cancellationMark;
    }
  }

  const { data: updated, error: updateError } = await supabase
    .from("receipts")
    .update({
      voided_at: new Date().toISOString(),
      void_reason: reason,
      mydata_cancellation_mark: cancellationMark,
    })
    .eq("id", receipt.id)
    .is("voided_at", null)
    .select(RECEIPT_COLUMNS)
    .single();

  if (updateError || !updated) {
    throw updateError ?? new Error("Could not void the receipt");
  }

  const [withItems] = await attachLineItems(supabase, [
    updated as unknown as Omit<Receipt, "lineItems">,
  ]);
  return withItems;
}

/**
 * A cancellation AADE already accepted for this MARK, from an earlier
 * attempt whose receipt update never landed. AADE refuses to cancel the
 * same document twice, so the retry reuses it instead of asking again.
 */
async function earlierCancellationMark(
  supabase: SupabaseClient,
  receiptId: string,
  originalMark: string,
  environment: "sandbox" | "production",
): Promise<string | null> {
  const { data } = await supabase
    .from("mydata_submission_log")
    .select("mark, attempted_at")
    .eq("receipt_id", receiptId)
    .eq("kind", "cancel")
    .eq("environment", environment)
    .eq("success", true)
    .not("mark", "is", null)
    .neq("mark", originalMark)
    .order("attempted_at", { ascending: false })
    .limit(1);

  return (data?.[0]?.mark as string | undefined) ?? null;
}
