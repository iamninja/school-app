import "server-only";

import { irisAfm } from "@/lib/iris";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * The teacher's shareable payment links (public.family_payment_links).
 * Opening one needs no login, so the token IS the authorization: it is
 * looked up with the service-role client and only ever reveals the family
 * it belongs to.
 */

/** base64url of 32 random bytes is 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export interface LinkFamily {
  familyId: string;
  /** e.g. "Παπαδόπουλος", from the first active student; null if none. */
  surname: string | null;
  businessName: string | null;
  /** The business ΑΦΜ, shown for direct IRIS payments; null unless it is 9 digits. */
  businessAfm: string | null;
  /** The family's primary parent: row id (null if none), name parts, email. */
  payer: {
    parentId: string | null;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
  };
}

/** The family a link token belongs to, or null for an unknown/revoked one. */
export async function resolvePaymentLink(token: string): Promise<LinkFamily | null> {
  if (!TOKEN_PATTERN.test(token)) return null;

  const admin = createServiceRoleClient();
  const { data: link, error } = await admin
    .from("family_payment_links")
    .select("family_id, families!inner(id, deleted_at)")
    .eq("token", token)
    .is("families.deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!link) return null;

  const familyId = link.family_id as string;

  const [{ data: parents }, { data: students }, { data: business }] = await Promise.all([
    admin
      .from("family_parents")
      .select("id, first_name, last_name, email, is_primary")
      .eq("family_id", familyId)
      .order("is_primary", { ascending: false })
      .limit(1),
    admin
      .from("students")
      .select("last_name")
      .eq("family_id", familyId)
      .is("withdrawn_at", null)
      .order("created_at", { ascending: true })
      .limit(1),
    admin.from("business_profile").select("business_name, afm").eq("id", 1).maybeSingle(),
  ]);

  const primary = parents?.[0] as
    | {
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
      }
    | undefined;

  return {
    familyId,
    surname: (students?.[0]?.last_name as string | undefined) ?? null,
    businessName: (business?.business_name as string | undefined) ?? null,
    businessAfm: irisAfm(business?.afm as string | null | undefined),
    payer: {
      parentId: primary?.id ?? null,
      firstName: primary?.first_name ?? null,
      lastName: primary?.last_name ?? null,
      email: primary?.email ?? null,
    },
  };
}
