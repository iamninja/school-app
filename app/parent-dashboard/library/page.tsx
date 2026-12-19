import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PortalLibrary } from "@/components/portal-library";
import { listLibraryFiles } from "@/lib/library/list";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Βιβλιοθήκη · Modus",
};

/**
 * The parent's library: what their children see, the released files of the
 * grades of the classes they are in. Row-level security picks the files
 * (*_parent-library-access.sql), and /api/library/<id> checks again when one
 * is opened.
 */
export default async function ParentLibraryPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/parent-login");

  const { data: parent } = await supabase
    .from("family_parents")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!parent) redirect("/auth/parent-login");

  const listing = await listLibraryFiles(supabase);
  return <PortalLibrary role="parent" files={listing.files} today={listing.today} />;
}
