import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PortalLibrary } from "@/components/portal-library";
import { listLibraryFiles } from "@/lib/library/list";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Βιβλιοθήκη · Modus",
};

/**
 * The student's library (docs/library-plan.md, step 4): what the teacher has
 * released for the student's grade. Row-level security picks the files, and
 * /api/library/<id> checks again when one is opened.
 */
export default async function StudentLibraryPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/student-login");

  const { data: student } = await supabase.from("students").select("id").eq("user_id", user.id).maybeSingle();
  if (!student) redirect("/auth/student-login");

  const listing = await listLibraryFiles(supabase);
  return <PortalLibrary role="student" files={listing.files} today={listing.today} />;
}
