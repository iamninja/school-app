"use server";

import * as Sentry from "@sentry/nextjs";

import { ExpectedError } from "@/lib/expected-error";
import { isVivaConfigured } from "@/lib/viva/client";
import { resolvePaymentLink } from "@/lib/viva/links";
import { buildPaymentOptions, startPayment } from "@/lib/viva/orders";
import {
  sanitizeDetails,
  type PayerDetails,
  type PaymentChoice,
  type PaymentOptions,
} from "@/lib/viva/payment-options";
import type { ActionResult } from "@/lib/types/database";

/**
 * Paying through the teacher's shareable link (/pay/[token]) - no login.
 * The token is re-resolved on every call, so a revoked link stops working
 * immediately, and the amount is always recomputed on the server.
 */

const INVALID_LINK = "Ο σύνδεσμος πληρωμής δεν είναι έγκυρος";
const UNAVAILABLE = "Οι πληρωμές online δεν είναι διαθέσιμες";

function toError(error: unknown, fallback: string): { success: false; error: string } {
  if (error instanceof ExpectedError) {
    return { success: false, error: error.message };
  }
  Sentry.captureException(error, { tags: { area: "viva-link" } });
  return { success: false, error: fallback };
}

export async function getLinkPaymentOptionsAction(
  token: string,
): Promise<ActionResult<PaymentOptions>> {
  if (!isVivaConfigured()) return { success: false, error: UNAVAILABLE };
  try {
    const family = await resolvePaymentLink(String(token));
    if (!family) return { success: false, error: INVALID_LINK };
    return {
      success: true,
      data: await buildPaymentOptions(family.familyId, { name: family.payer.name }),
    };
  } catch (error: unknown) {
    return toError(error, "Δεν ήταν δυνατή η φόρτωση των επιλογών πληρωμής");
  }
}

export async function startLinkPaymentAction(
  token: string,
  choice: PaymentChoice,
  details?: PayerDetails,
): Promise<ActionResult<{ url: string }>> {
  if (!isVivaConfigured()) return { success: false, error: UNAVAILABLE };
  try {
    const family = await resolvePaymentLink(String(token));
    if (!family) return { success: false, error: INVALID_LINK };
    const url = await startPayment({
      familyId: family.familyId,
      choice,
      via: "link",
      createdBy: null,
      payer: family.payer,
      details: sanitizeDetails(details),
    });
    return { success: true, data: { url } };
  } catch (error: unknown) {
    return toError(error, "Η πληρωμή δεν ήταν δυνατό να ξεκινήσει");
  }
}
