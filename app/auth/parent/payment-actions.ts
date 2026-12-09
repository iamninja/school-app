"use server";

import * as Sentry from "@sentry/nextjs";

import { ExpectedError } from "@/lib/expected-error";
import { createClient } from "@/lib/supabase/server";
import { isVivaConfigured } from "@/lib/viva/client";
import { buildPaymentOptions, startPayment } from "@/lib/viva/orders";
import {
  sanitizeDetails,
  type PayerDetails,
  type PaymentChoice,
  type PaymentOptions,
} from "@/lib/viva/payment-options";
import type { ActionResult } from "@/lib/types/database";

/**
 * Online payment from the parent portal. The family is always the logged-in
 * parent's own (resolved through RLS, like the dashboard); the amount is
 * always recomputed on the server from the chosen option.
 */

const UNAVAILABLE = "Οι πληρωμές online δεν είναι διαθέσιμες";

async function currentParent(): Promise<{
  userId: string;
  familyId: string;
  parentId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
} | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: parent } = await supabase
    .from("family_parents")
    .select("id, family_id, first_name, last_name, email")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!parent) return null;

  return {
    userId: user.id,
    familyId: parent.family_id as string,
    parentId: parent.id as string,
    firstName: (parent.first_name as string | null) ?? null,
    lastName: (parent.last_name as string | null) ?? null,
    email: (parent.email as string | null) ?? user.email ?? null,
  };
}

function toError(error: unknown, fallback: string): { success: false; error: string } {
  if (error instanceof ExpectedError) {
    return { success: false, error: error.message };
  }
  Sentry.captureException(error, { tags: { area: "viva-parent" } });
  return { success: false, error: fallback };
}

export async function getParentPaymentOptionsAction(): Promise<
  ActionResult<PaymentOptions>
> {
  if (!isVivaConfigured()) {
    return { success: false, error: UNAVAILABLE };
  }
  const parent = await currentParent();
  if (!parent) {
    return { success: false, error: "Δεν βρέθηκε λογαριασμός γονέα" };
  }
  try {
    return {
      success: true,
      data: await buildPaymentOptions(parent.familyId, parent),
    };
  } catch (error: unknown) {
    return toError(error, "Δεν ήταν δυνατή η φόρτωση των επιλογών πληρωμής");
  }
}

export async function startParentPaymentAction(
  choice: PaymentChoice,
  details?: PayerDetails,
): Promise<ActionResult<{ url: string }>> {
  if (!isVivaConfigured()) {
    return { success: false, error: UNAVAILABLE };
  }
  const parent = await currentParent();
  if (!parent) {
    return { success: false, error: "Δεν βρέθηκε λογαριασμός γονέα" };
  }
  try {
    const url = await startPayment({
      familyId: parent.familyId,
      choice,
      via: "portal",
      createdBy: parent.userId,
      payer: {
        parentId: parent.parentId,
        firstName: parent.firstName,
        lastName: parent.lastName,
        email: parent.email,
      },
      details: sanitizeDetails(details),
    });
    return { success: true, data: { url } };
  } catch (error: unknown) {
    return toError(error, "Η πληρωμή δεν ήταν δυνατό να ξεκινήσει");
  }
}
