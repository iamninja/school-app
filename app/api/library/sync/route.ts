import { rejectUnauthorizedBearer } from "@/lib/cron-auth";
import {
  deleteLibraryObject,
  isR2Configured,
  libraryObjectSize,
  signLibraryUpload,
  type SignedUpload,
} from "@/lib/library/r2";
import {
  fileId,
  fileState,
  initialReleaseOn,
  objectKeyFor,
  parseSyncRequest,
  pdfUploadHeaders,
  rowDetails,
  SyncInputError,
  THUMB_UPLOAD_HEADERS,
  thumbKeyFor,
  type FileState,
  type LibraryRow,
  type SyncFile,
} from "@/lib/library/sync";
import { athensToday } from "@/lib/push/athens-time";
import { selectAll } from "@/lib/supabase/select-all";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Requests to R2 at once: enough to be quick, few enough to be polite. */
const PARALLEL = 8;
const MAX_BODY_CHARS = 5_000_000;

const ROW_COLUMNS =
  "id, class_key, subject_key, name, variant, type_key, subject_label, type_label, title, doc_date, pages, chapters, exercises, object_key, thumb_key, sha256, size_bytes, release_on";

type Upload = SignedUpload & { kind: "pdf" | "thumb" };

/**
 * modus-upload's endpoint (docs/library-plan.md, "Uploading"). It holds only
 * LIBRARY_SYNC_TOKEN - never R2 or Supabase keys - so the app does both:
 *
 * - plan: the library as the PC sees it, with hashes. Answers, per file,
 *   whether it's new, changed, has new details or is unchanged, with signed
 *   PUT URLs for the objects R2 doesn't already have.
 * - commit: the same list after uploading. Each new object is checked in R2
 *   (it exists, with the size the PC sent) before its row is written; an old
 *   version's objects are deleted once the row points past them.
 *
 * A file's release_on is set only when its row is created. Nothing here
 * deletes a row: a second computer with half the library must not wipe the
 * rest. The proxy lets exactly this path through without a session.
 */
export async function POST(request: Request): Promise<Response> {
  const unauthorized = rejectUnauthorizedBearer(request, "LIBRARY_SYNC_TOKEN");
  if (unauthorized) return unauthorized;

  if (!isR2Configured()) {
    console.error("Library sync: R2 is not configured (R2_* environment variables)");
    return Response.json({ error: "R2 is not configured" }, { status: 503 });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) {
      return Response.json({ error: "request too large" }, { status: 413 });
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "expected a JSON body" }, { status: 400 });
  }

  let sync;
  try {
    sync = parseSyncRequest(body);
  } catch (error) {
    if (error instanceof SyncInputError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  const supabase = createServiceRoleClient();
  const rows = await selectAll<LibraryRow>((from, to) =>
    supabase.from("library_files").select(ROW_COLUMNS).order("id").range(from, to),
  );
  const byId = new Map(rows.map((row) => [fileId({ ...row, variant: row.variant as SyncFile["variant"] }), row]));

  if (sync.action === "plan") {
    const files = await inParallel(sync.files, async (file) => {
      const row = byId.get(fileId(file));
      const state = fileState(file, row);
      const uploads = state === "new" || state === "changed" ? await neededUploads(file) : [];
      return { id: fileId(file), state, uploads };
    });
    return Response.json({ files, summary: summarize(files) });
  }

  const today = athensToday();
  const files = await inParallel(sync.files, (file) => commitFile(supabase, file, byId.get(fileId(file)), today));
  const failed = files.filter((f) => !f.ok).length;
  return Response.json({ files, summary: summarize(files), failed });
}

/** Signed PUTs for the objects that aren't in R2 yet with the right size. */
async function neededUploads(file: SyncFile): Promise<Upload[]> {
  const uploads: Upload[] = [];
  const objectKey = objectKeyFor(file);
  if ((await libraryObjectSize(objectKey)) !== file.size_bytes) {
    uploads.push({ kind: "pdf", ...(await signLibraryUpload(objectKey, pdfUploadHeaders(file)))! });
  }
  const thumbKey = thumbKeyFor(file);
  if (thumbKey && file.thumb && (await libraryObjectSize(thumbKey)) !== file.thumb.size_bytes) {
    uploads.push({ kind: "thumb", ...(await signLibraryUpload(thumbKey, THUMB_UPLOAD_HEADERS))! });
  }
  return uploads;
}

type CommitResult = {
  id: string;
  state: FileState;
  ok: boolean;
  error?: string;
  release_on?: string | null;
};

async function commitFile(
  supabase: ReturnType<typeof createServiceRoleClient>,
  file: SyncFile,
  row: LibraryRow | undefined,
  today: string,
): Promise<CommitResult> {
  const id = fileId(file);
  const state = fileState(file, row);
  if (state === "unchanged") return { id, state, ok: true, release_on: row!.release_on };

  const details = rowDetails(file);
  if (state === "new" || state === "changed") {
    const missing = await missingObjects(file);
    if (missing) return { id, state, ok: false, error: missing };
  }

  if (!row) {
    const release_on = initialReleaseOn(file, today);
    const { error } = await supabase.from("library_files").insert({
      class_key: file.class_key,
      subject_key: file.subject_key,
      name: file.name,
      variant: file.variant,
      ...details,
      release_on,
    });
    if (error) return { id, state, ok: false, error: error.message };
    return { id, state, ok: true, release_on };
  }

  // Matching on the old object_key too: if another upload changed the row
  // meanwhile, this one writes nothing rather than overwrite it blindly.
  const { data, error } = await supabase
    .from("library_files")
    .update({ ...details, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("object_key", row.object_key)
    .select("id");
  if (error) return { id, state, ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { id, state, ok: false, error: "changed by another upload meanwhile; run modus-upload again" };
  }

  // The row now points at the new version, so the old objects can go.
  // Failing to delete them leaves only stray objects, not a broken file.
  for (const old of [row.object_key, row.thumb_key]) {
    if (old && old !== details.object_key && old !== details.thumb_key) {
      await deleteLibraryObject(old).catch((e) => console.error("Library sync: couldn't delete", old, e));
    }
  }
  return { id, state, ok: true, release_on: row.release_on };
}

/** Why the uploaded objects can't be used yet, or null when they can. */
async function missingObjects(file: SyncFile): Promise<string | null> {
  const size = await libraryObjectSize(objectKeyFor(file));
  if (size === null) return "the PDF isn't in R2: it wasn't uploaded";
  if (size !== file.size_bytes) return `the PDF in R2 is ${size} bytes, expected ${file.size_bytes}`;
  const thumbKey = thumbKeyFor(file);
  if (thumbKey && file.thumb) {
    const thumbSize = await libraryObjectSize(thumbKey);
    if (thumbSize !== file.thumb.size_bytes) return "the thumbnail isn't in R2 with the expected size";
  }
  return null;
}

function summarize(files: { state: FileState }[]): Record<FileState, number> {
  const summary: Record<FileState, number> = { new: 0, changed: 0, details: 0, unchanged: 0 };
  for (const f of files) summary[f.state]++;
  return summary;
}

/** map() with at most PARALLEL calls running, results in input order. */
async function inParallel<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return results;
}
