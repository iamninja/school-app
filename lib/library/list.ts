import "server-only";

import type { LibraryFile, LibraryListing } from "@/lib/library/catalog";
import { signLibraryThumbUrl } from "@/lib/library/r2";
import { athensToday } from "@/lib/push/athens-time";
import { selectAll } from "@/lib/supabase/select-all";
import type { createClient } from "@/lib/supabase/server";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

const LIST_COLUMNS =
  "id, class_key, subject_key, name, variant, type_key, subject_label, type_label, title, doc_date, pages, chapters, release_on, thumb_key";

/**
 * The library files this user may see, with covers signed for the hour.
 * Row-level security decides which: every file for the teacher, released
 * files of their own grade for a student, of their children's grades for a
 * parent, none for anyone else.
 */
export async function listLibraryFiles(supabase: SupabaseServerClient, now: Date = new Date()): Promise<LibraryListing> {
  type Row = Omit<LibraryFile, "thumb_url"> & { thumb_key: string | null };
  const rows = await selectAll<Row>((from, to) =>
    supabase.from("library_files").select(LIST_COLUMNS).order("id").range(from, to),
  );
  let storageReady = true;
  const files = await Promise.all(
    rows.map(async ({ thumb_key, ...row }) => {
      const thumb_url = thumb_key ? await signLibraryThumbUrl(thumb_key, now) : null;
      if (thumb_key && !thumb_url) storageReady = false;
      return { ...row, thumb_url };
    }),
  );
  return { files, today: athensToday(now), storageReady };
}
