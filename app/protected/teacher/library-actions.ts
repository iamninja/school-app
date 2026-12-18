"use server";

import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import type { LibraryFile } from "@/lib/library/catalog";
import { deleteLibraryObject, signLibraryThumbUrl } from "@/lib/library/r2";
import { athensToday } from "@/lib/push/athens-time";
import { selectAll } from "@/lib/supabase/select-all";
import { createClient } from "@/lib/supabase/server";

/**
 * The teacher's Library tab (docs/library-plan.md, step 3). Everything runs
 * with the teacher's own client, so row-level security applies: the teacher
 * may read every row, change release_on and delete - nothing else. Rows are
 * added only by modus-upload, through /api/library/sync.
 */

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

const LIST_COLUMNS =
  "id, class_key, subject_key, name, variant, type_key, subject_label, type_label, title, doc_date, pages, chapters, release_on, thumb_key";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_IDS = 1000;

async function requireTeacherSession(): Promise<SupabaseServerClient> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  await requireTeacher(supabase, user.id);
  return supabase;
}

function checkIds(ids: unknown): string[] {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => typeof id === "string" && UUID.test(id))) {
    throw new ExpectedError("Choose at least one file");
  }
  return [...new Set(ids as string[])];
}

export type LibraryListing = {
  files: LibraryFile[];
  /** Today in Athens: what "released" and "scheduled" are measured against. */
  today: string;
  /** False when R2 isn't configured here: files are listed but won't open. */
  storageReady: boolean;
};

/** Every library file, with thumbnails signed for this hour. */
export async function listLibraryAction(): Promise<LibraryListing> {
  const supabase = await requireTeacherSession();
  type Row = Omit<LibraryFile, "thumb_url"> & { thumb_key: string | null };
  const rows = await selectAll<Row>((from, to) =>
    supabase.from("library_files").select(LIST_COLUMNS).order("id").range(from, to),
  );
  const now = new Date();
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

/**
 * Releases (a date: today or earlier = now, later = scheduled) or hides
 * (null) the given files. Questions and solutions are separate files.
 */
export async function setLibraryReleaseAction(ids: string[], releaseOn: string | null): Promise<{ updated: number }> {
  const supabase = await requireTeacherSession();
  const checked = checkIds(ids);
  if (releaseOn !== null) {
    const date = new Date(`${releaseOn}T00:00:00Z`);
    if (typeof releaseOn !== "string" || !DATE.test(releaseOn) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(releaseOn)) {
      throw new ExpectedError("Pick a valid date");
    }
  }
  const { data, error } = await supabase
    .from("library_files")
    .update({ release_on: releaseOn })
    .in("id", checked)
    .select("id");
  if (error) throw error;
  return { updated: data?.length ?? 0 };
}

/**
 * Deletes files from the app: the rows first, so nobody can open them, then
 * their PDFs and thumbnails in storage. A PDF still in the library folder
 * comes back with the next modus-upload.
 */
export async function deleteLibraryFilesAction(ids: string[]): Promise<{ deleted: number }> {
  const supabase = await requireTeacherSession();
  const checked = checkIds(ids);
  const { data, error } = await supabase
    .from("library_files")
    .delete()
    .in("id", checked)
    .select("object_key, thumb_key");
  if (error) throw error;
  const keys = (data ?? []).flatMap((row) => [row.object_key, row.thumb_key]).filter((k): k is string => !!k);
  // A failed delete leaves a stray object, never a broken file, so log it and go on.
  await Promise.all(
    keys.map((key) => deleteLibraryObject(key).catch((e) => console.error("Library: couldn't delete", key, e))),
  );
  return { deleted: data?.length ?? 0 };
}
