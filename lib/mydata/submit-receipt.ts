import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ExpectedError } from "@/lib/expected-error";
import { notifyAfterResponse } from "@/lib/push/hooks";
import { buildInvoiceXml } from "@/lib/mydata/invoice-xml";
import {
  assertMyDataProductionAllowed,
  assertOnlinePaymentMyDataProductionAllowed,
  getActiveMyDataEnvironment,
  sendInvoiceXml,
} from "@/lib/mydata/client";
import { RECEIPT_COLUMNS, attachLineItems } from "@/lib/receipts";
import type { BusinessProfile, Receipt } from "@/lib/types/database";

export interface SubmitReceiptOptions {
  /**
   * "online_payment" for receipts the app issued itself after a Viva
   * payment: production then also needs VIVA_ENVIRONMENT=live (see
   * assertOnlinePaymentMyDataProductionAllowed). Defaults to "manual".
   */
  source?: "manual" | "online_payment";
}

/**
 * Transmits a receipt to myDATA and records the outcome.
 *
 * Takes the Supabase client to use, so both the teacher's action (with the
 * teacher's session) and the online-payment flow (with the service-role
 * client) share this one path. The caller is responsible for authorising
 * access to `receiptId`.
 *
 * Safe to call again on a receipt that previously failed - this IS the
 * retry path. Refuses to re-send one that already has a MARK, since that
 * would file the same receipt twice with AADE.
 */
export async function submitReceiptToMyData(
  supabase: SupabaseClient,
  receiptId: string,
  options: SubmitReceiptOptions = {},
): Promise<Receipt> {
  const { data: receiptRow, error: fetchError } = await supabase
    .from("receipts")
    .select(RECEIPT_COLUMNS)
    .eq("id", receiptId)
    .single();

  if (fetchError || !receiptRow) {
    throw new Error("Receipt not found");
  }

  const [receipt] = await attachLineItems(supabase, [
    receiptRow as unknown as Omit<Receipt, "lineItems">,
  ]);

  if (receipt.voided_at) {
    throw new ExpectedError("This receipt is voided and can't be sent to myDATA");
  }

  // A sandbox MARK has no legal standing with AADE - it's not a real
  // filing, just a test-system echo. Only a production MARK represents an
  // actual invoice on file, so only that should ever permanently block
  // re-sending the same receipt (sandbox-then-production is the expected
  // workflow, not an edge case).
  if (
    receipt.mydata_status === "submitted" &&
    receipt.mydata_mark &&
    receipt.mydata_environment === "production"
  ) {
    throw new ExpectedError(
      `This receipt was already sent to myDATA production (MARK ${receipt.mydata_mark}). Re-sending would file it twice.`,
    );
  }

  const { data: profile } = await supabase
    .from("business_profile")
    .select(
      "id, business_name, afm, doy, activity_code, address, street_number, city, postal_code, phone, updated_at",
    )
    .eq("id", 1)
    .maybeSingle();

  if (!profile?.afm) {
    throw new ExpectedError(
      "Add your business ΑΦΜ in the Business tab before sending to myDATA",
    );
  }

  // Read ONCE and used for the URL, the credentials, the log row and the
  // receipt - so what we record is always where it was actually sent.
  const environment = await getActiveMyDataEnvironment();

  // Refused before anything is logged or written: in a non-production
  // deployment the receipt stays exactly as it was. (sendInvoiceXml checks
  // again; this early check also covers the stricter online-payment rule.)
  if (environment === "production") {
    if (options.source === "online_payment") {
      assertOnlinePaymentMyDataProductionAllowed();
    } else {
      assertMyDataProductionAllowed();
    }
  }

  const xml = buildInvoiceXml({
    receipt,
    business: profile as BusinessProfile,
  });
  const result = await sendInvoiceXml(xml, environment);

  // Logged before the receipt update, and on both paths: the attempt
  // history is the thing you need when reconciling with AADE, so it must
  // survive even if the status write below fails. Both halves of the
  // exchange are kept verbatim - the XML we sent and the body AADE answered
  // with - so a "Success" that AADE later cannot find can be compared
  // against a receipt that did register (see the request_xml migration).
  await supabase.from("mydata_submission_log").insert({
    receipt_id: receipt.id,
    environment,
    success: result.ok,
    mark: result.ok ? result.mark : null,
    error: result.ok ? result.warning : result.error,
    request_xml: xml.slice(0, 20000),
    raw_response: result.raw.slice(0, 10000),
  });

  const { data: updated, error: updateError } = await supabase
    .from("receipts")
    .update(
      result.ok
        ? {
            mydata_status: "submitted",
            mydata_mark: result.mark,
            mydata_uid: result.uid,
            mydata_error: null,
            mydata_warning: result.warning,
            mydata_submitted_at: new Date().toISOString(),
            mydata_environment: environment,
          }
        : {
            mydata_status: "failed",
            mydata_error: result.error,
            mydata_warning: null,
            mydata_environment: environment,
          },
    )
    .eq("id", receipt.id)
    .select(RECEIPT_COLUMNS)
    .single();

  if (updateError) {
    throw updateError;
  }

  const [withItems] = await attachLineItems(supabase, [
    updated as unknown as Omit<Receipt, "lineItems">,
  ]);

  if (!result.ok) {
    // On the teacher's other devices too (after() still runs when the
    // action throws below).
    notifyAfterResponse({
      event: "teacher_mydata_failed",
      to: { kind: "teachers" },
      values: { receipt: `${receipt.series}-${receipt.receipt_number}` },
      tag: `mydata-${receipt.id}`,
    });
    // Surfaced to the teacher as a plain message rather than a crash - the
    // receipt itself is saved and retryable, this is not an app error.
    throw new ExpectedError(result.error);
  }

  return withItems;
}
