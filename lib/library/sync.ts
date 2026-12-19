/**
 * What modus-upload sends to /api/library/sync, and the decisions made about
 * it: pure functions, so they're tested without R2 or the database. The
 * route does the I/O. Plan: docs/library-plan.md ("Uploading").
 */

export const LIBRARY_CLASS_KEYS = ["g7", "g8", "g9", "g10", "g11", "g12", "v10", "v11", "v12"] as const;

export const MAX_SYNC_FILES = 1000;
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_THUMB_BYTES = 5 * 1024 * 1024;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type LibraryChapter = { key: string; title: string; order: number; from: number; to: number };

/**
 * One section's numbered exercises, read from the PDF's anchors: exercise
 * 1.4.25 is section "1.4", n 25; Β1.2.5 (a book's part) is section "Β1.2",
 * n 5; 1.Γ.3 (a review section) is section "1.Γ", n 3. `exercises` holds
 * [n, page] pairs.
 */
export type ExerciseSection = {
  section: string;
  title: string | null;
  page: number;
  exercises: [number, number][];
};

export const MAX_EXERCISE_SECTIONS = 1000;
export const MAX_SECTION_EXERCISES = 1000;
// Parts of digits, a Greek capital, or both: "1.4", "Β1.2" (a book's part),
// "1.Γ" (a review section).
const SECTION_PART = "(?:[Α-Ω]?\\d{1,3}|[Α-Ω])";
const SECTION_NUMBER = new RegExp(`^${SECTION_PART}(?:\\.${SECTION_PART}){0,3}$`, "u");

export type SyncFile = {
  class_key: string;
  subject_key: string;
  name: string;
  variant: "main" | "solutions";
  type_key: string;
  subject_label: string;
  type_label: string;
  title: string;
  doc_date: string;
  pages: number;
  chapters: LibraryChapter[];
  /**
   * Its numbered exercises. Left out by a modus-upload from before they
   * were sent: then the stored ones are kept as they are.
   */
  exercises?: ExerciseSection[];
  sha256: string;
  size_bytes: number;
  /** The PDF's visibility key; decides only a new file's starting state. */
  visibility: "teacher" | "students";
  /** The first-page thumbnail (PNG), when one could be drawn. */
  thumb: { size_bytes: number } | null;
};

export type SyncRequest = { action: "plan" | "commit"; files: SyncFile[] };

/** The columns of library_files the sync reads back. */
export type LibraryRow = {
  id: string;
  class_key: string;
  subject_key: string;
  name: string;
  variant: string;
  type_key: string;
  subject_label: string;
  type_label: string;
  title: string;
  doc_date: string;
  pages: number;
  chapters: LibraryChapter[];
  exercises: ExerciseSection[];
  object_key: string;
  thumb_key: string | null;
  sha256: string;
  size_bytes: number;
  release_on: string | null;
};

export class SyncInputError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new SyncInputError(`${field}: expected text of at most ${max} characters`);
  }
  return value.trim();
}

function slug(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 100 || !SLUG.test(value)) {
    throw new SyncInputError(`${field}: expected a lowercase ASCII slug`);
  }
  return value;
}

function int(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new SyncInputError(`${field}: expected a whole number from ${min} to ${max}`);
  }
  return value;
}

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function parseChapters(value: unknown, field: string, pages: number): LibraryChapter[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new SyncInputError(`${field}: expected a list of at most 200 chapters`);
  }
  return value.map((raw, i) => {
    const at = `${field}[${i}]`;
    if (!isRecord(raw)) throw new SyncInputError(`${at}: expected an object`);
    const from = int(raw.from, `${at}.from`, 1, pages);
    return {
      key: slug(raw.key, `${at}.key`),
      title: text(raw.title, `${at}.title`, 200),
      order: int(raw.order, `${at}.order`, 0, 10_000),
      from,
      to: int(raw.to, `${at}.to`, from, pages),
    };
  });
}

function parseExercises(value: unknown, field: string, pages: number): ExerciseSection[] {
  if (!Array.isArray(value) || value.length > MAX_EXERCISE_SECTIONS) {
    throw new SyncInputError(`${field}: expected a list of at most ${MAX_EXERCISE_SECTIONS} sections`);
  }
  const seen = new Set<string>();
  return value.map((raw, i) => {
    const at = `${field}[${i}]`;
    if (!isRecord(raw)) throw new SyncInputError(`${at}: expected an object`);
    if (typeof raw.section !== "string" || !SECTION_NUMBER.test(raw.section)) {
      throw new SyncInputError(`${at}.section: expected a section number such as 1.4`);
    }
    if (seen.has(raw.section)) throw new SyncInputError(`${at}.section: ${raw.section} sent twice`);
    seen.add(raw.section);
    if (!Array.isArray(raw.exercises) || raw.exercises.length === 0 || raw.exercises.length > MAX_SECTION_EXERCISES) {
      throw new SyncInputError(`${at}.exercises: expected 1 to ${MAX_SECTION_EXERCISES} exercises`);
    }
    const numbers = new Set<number>();
    const exercises = raw.exercises.map((pair, j): [number, number] => {
      const ex = `${at}.exercises[${j}]`;
      if (!Array.isArray(pair) || pair.length !== 2) throw new SyncInputError(`${ex}: expected [number, page]`);
      const n = int(pair[0], `${ex}[0]`, 1, 10_000);
      if (numbers.has(n)) throw new SyncInputError(`${ex}: exercise ${raw.section}.${n} sent twice`);
      numbers.add(n);
      return [n, int(pair[1], `${ex}[1]`, 1, pages)];
    });
    return {
      section: raw.section,
      title: raw.title === null || raw.title === undefined ? null : text(raw.title, `${at}.title`, 200),
      page: int(raw.page, `${at}.page`, 1, pages),
      exercises,
    };
  });
}

function parseFile(raw: unknown, i: number): SyncFile {
  const at = `files[${i}]`;
  if (!isRecord(raw)) throw new SyncInputError(`${at}: expected an object`);

  const classKey = raw.class_key;
  if (typeof classKey !== "string" || !(LIBRARY_CLASS_KEYS as readonly string[]).includes(classKey)) {
    throw new SyncInputError(`${at}.class_key: expected one of ${LIBRARY_CLASS_KEYS.join(", ")}`);
  }
  if (raw.variant !== "main" && raw.variant !== "solutions") {
    throw new SyncInputError(`${at}.variant: expected main or solutions`);
  }
  if (raw.visibility !== "teacher" && raw.visibility !== "students") {
    throw new SyncInputError(`${at}.visibility: expected teacher or students`);
  }
  if (typeof raw.doc_date !== "string" || !DATE.test(raw.doc_date) || !isRealDate(raw.doc_date)) {
    throw new SyncInputError(`${at}.doc_date: expected a date, YYYY-MM-DD`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256.test(raw.sha256)) {
    throw new SyncInputError(`${at}.sha256: expected 64 lowercase hex digits`);
  }
  let thumb: SyncFile["thumb"] = null;
  if (raw.thumb !== null && raw.thumb !== undefined) {
    if (!isRecord(raw.thumb)) throw new SyncInputError(`${at}.thumb: expected an object or null`);
    thumb = { size_bytes: int(raw.thumb.size_bytes, `${at}.thumb.size_bytes`, 1, MAX_THUMB_BYTES) };
  }
  const pages = int(raw.pages, `${at}.pages`, 1, 10_000);

  return {
    class_key: classKey,
    subject_key: slug(raw.subject_key, `${at}.subject_key`),
    name: slug(raw.name, `${at}.name`),
    variant: raw.variant,
    type_key: slug(raw.type_key, `${at}.type_key`),
    subject_label: text(raw.subject_label, `${at}.subject_label`, 100),
    type_label: text(raw.type_label, `${at}.type_label`, 100),
    title: text(raw.title, `${at}.title`, 300),
    doc_date: raw.doc_date,
    pages,
    chapters: parseChapters(raw.chapters, `${at}.chapters`, pages),
    ...(raw.exercises === undefined ? {} : { exercises: parseExercises(raw.exercises, `${at}.exercises`, pages) }),
    sha256: raw.sha256,
    size_bytes: int(raw.size_bytes, `${at}.size_bytes`, 1, MAX_PDF_BYTES),
    visibility: raw.visibility,
    thumb,
  };
}

/** Checks the whole request; throws SyncInputError naming the first problem. */
export function parseSyncRequest(body: unknown): SyncRequest {
  if (!isRecord(body)) throw new SyncInputError("expected a JSON object");
  if (body.action !== "plan" && body.action !== "commit") {
    throw new SyncInputError("action: expected plan or commit");
  }
  if (!Array.isArray(body.files) || body.files.length > MAX_SYNC_FILES) {
    throw new SyncInputError(`files: expected a list of at most ${MAX_SYNC_FILES}`);
  }
  const files = body.files.map(parseFile);
  const seen = new Set<string>();
  for (const file of files) {
    const id = fileId(file);
    if (seen.has(id)) throw new SyncInputError(`${id}: sent twice`);
    seen.add(id);
  }
  return { action: body.action, files };
}

/** class/subject/name/variant: unique in library_files. */
export function fileId(file: Pick<SyncFile, "class_key" | "subject_key" | "name" | "variant">): string {
  return `${file.class_key}/${file.subject_key}/${file.name}/${file.variant}`;
}

function baseName(file: Pick<SyncFile, "name" | "variant">): string {
  return file.variant === "solutions" ? `${file.name}_solutions` : file.name;
}

/**
 * Where a version lives in the bucket. The content hash is in the key, so a
 * new version never overwrites the one students are reading, and a half
 * finished upload never replaces a working file.
 */
export function objectKeyFor(file: SyncFile): string {
  return `${file.class_key}/${file.subject_key}/${file.sha256}/${baseName(file)}.pdf`;
}

/** The thumbnail is drawn from the PDF, so it shares the PDF's version. */
export function thumbKeyFor(file: SyncFile): string | null {
  return file.thumb ? `${file.class_key}/${file.subject_key}/${file.sha256}/${baseName(file)}.png` : null;
}

/** RFC 5987 encoding, for a Greek file name in Content-Disposition. */
function encodeFilename(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Headers fixed at upload (signed into the PUT URL): R2's docs don't
 * mention overriding them on a signed GET, so the object carries them.
 */
export function pdfUploadHeaders(file: SyncFile): Record<string, string> {
  const readable = `${file.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")}${
    file.variant === "solutions" ? " - Λύσεις" : ""
  }.pdf`;
  return {
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="${baseName(file)}.pdf"; filename*=UTF-8''${encodeFilename(readable)}`,
  };
}

export const THUMB_UPLOAD_HEADERS: Record<string, string> = {
  "Content-Type": "image/png",
  // Thumbnail URLs are signed per hour (step 3), so an hour of caching is free.
  "Cache-Control": "private, max-age=3600",
};

/**
 * Where a new file starts: released today if the PDF says `students`,
 * otherwise hidden. Solutions always start hidden, whatever they say, so
 * they never go live with their questions by accident.
 */
export function initialReleaseOn(file: SyncFile, today: string): string | null {
  return file.visibility === "students" && file.variant === "main" ? today : null;
}

/**
 * The columns that follow the PDF. release_on is never among them, and
 * exercises only when the upload sent them.
 */
export function rowDetails(file: SyncFile) {
  return {
    type_key: file.type_key,
    subject_label: file.subject_label,
    type_label: file.type_label,
    title: file.title,
    doc_date: file.doc_date,
    pages: file.pages,
    chapters: file.chapters,
    object_key: objectKeyFor(file),
    thumb_key: thumbKeyFor(file),
    sha256: file.sha256,
    size_bytes: file.size_bytes,
    ...(file.exercises === undefined ? {} : { exercises: file.exercises }),
  };
}

export type FileState = "new" | "changed" | "details" | "unchanged";

/**
 * new: no row yet. changed: the PDF (or its thumbnail) is a new version, so
 * objects must be uploaded. details: same objects, other columns differ (a
 * renamed subject in modus-chapters.tex). unchanged: nothing to do.
 */
export function fileState(file: SyncFile, row: LibraryRow | undefined): FileState {
  if (!row) return "new";
  const details = rowDetails(file);
  if (row.object_key !== details.object_key || row.thumb_key !== details.thumb_key) return "changed";
  const same =
    row.type_key === details.type_key &&
    row.subject_label === details.subject_label &&
    row.type_label === details.type_label &&
    row.title === details.title &&
    row.doc_date === details.doc_date &&
    row.pages === details.pages &&
    row.size_bytes === details.size_bytes &&
    sameChapters(row.chapters, details.chapters) &&
    (details.exercises === undefined || sameExercises(row.exercises, details.exercises));
  return same ? "unchanged" : "details";
}

/** Field by field: jsonb stores object keys in its own order. */
function sameChapters(a: LibraryChapter[], b: LibraryChapter[]): boolean {
  return (
    Array.isArray(a) &&
    a.length === b.length &&
    a.every(
      (x, i) =>
        x.key === b[i].key &&
        x.title === b[i].title &&
        x.order === b[i].order &&
        x.from === b[i].from &&
        x.to === b[i].to,
    )
  );
}

/** Field by field, as for chapters. */
function sameExercises(a: ExerciseSection[], b: ExerciseSection[]): boolean {
  return (
    Array.isArray(a) &&
    a.length === b.length &&
    a.every(
      (x, i) =>
        x.section === b[i].section &&
        x.title === b[i].title &&
        x.page === b[i].page &&
        Array.isArray(x.exercises) &&
        x.exercises.length === b[i].exercises.length &&
        x.exercises.every(([n, page], j) => n === b[i].exercises[j][0] && page === b[i].exercises[j][1]),
    )
  );
}
