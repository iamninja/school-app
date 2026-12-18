/**
 * The library's catalog rules, shared by the teacher's Library tab and (step
 * 4) the student page: grouping a document's questions and solutions,
 * release states, filters, accent-insensitive search and the three sort
 * orders. Pure functions; the same rules as modus-tools'
 * catalog_template.html, moved here so they can be tested.
 */

import type { LibraryChapter } from "@/lib/library/sync";

/** The library's grades in school order, with their Greek names. */
export const LIBRARY_CLASSES: readonly { key: string; label: string; short: string }[] = [
  { key: "g7", label: "Α΄ Γυμνασίου", short: "Α΄ Γυμ." },
  { key: "g8", label: "Β΄ Γυμνασίου", short: "Β΄ Γυμ." },
  { key: "g9", label: "Γ΄ Γυμνασίου", short: "Γ΄ Γυμ." },
  { key: "g10", label: "Α΄ Λυκείου", short: "Α΄ Λυκ." },
  { key: "g11", label: "Β΄ Λυκείου", short: "Β΄ Λυκ." },
  { key: "g12", label: "Γ΄ Λυκείου", short: "Γ΄ Λυκ." },
  { key: "v10", label: "Α΄ ΕΠΑ.Λ.", short: "Α΄ ΕΠΑ.Λ." },
  { key: "v11", label: "Β΄ ΕΠΑ.Λ.", short: "Β΄ ΕΠΑ.Λ." },
  { key: "v12", label: "Γ΄ ΕΠΑ.Λ.", short: "Γ΄ ΕΠΑ.Λ." },
];
const CLASS_ORDER = LIBRARY_CLASSES.map((c) => c.key);
const CLASS_BY_KEY = new Map(LIBRARY_CLASSES.map((c) => [c.key, c]));

/** The type filter, in this order; `review` is listed under worksheets. */
export const LIBRARY_TYPE_FILTERS: readonly { key: string; label: string }[] = [
  { key: "worksheet", label: "Φυλλάδια" },
  { key: "test", label: "Τεστ" },
  { key: "exam", label: "Διαγωνίσματα" },
  { key: "theory", label: "Θεωρία" },
  { key: "exercise-book", label: "Ασκησιολόγια" },
  { key: "book", label: "Βιβλία" },
];
const TYPE_GROUP: Record<string, string> = { review: "worksheet" };
const BOOK_TYPES = new Set(["theory", "exercise-book", "book"]);

/** A row of library_files as the pages read it (thumb_url signed on the server). */
export type LibraryFile = {
  id: string;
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
  release_on: string | null;
  thumb_url: string | null;
};

export type LibraryListing = {
  files: LibraryFile[];
  /** Today in Athens: what "released" and "scheduled" are measured against. */
  today: string;
  /** False when R2 isn't configured here: files are listed but won't open. */
  storageReady: boolean;
};

export type ReleaseState = "hidden" | "scheduled" | "released";

/** null = hidden, a future date = scheduled, today or earlier = released. */
export function releaseState(releaseOn: string | null, today: string): ReleaseState {
  if (!releaseOn) return "hidden";
  return releaseOn > today ? "scheduled" : "released";
}

export type LibrarySection = { key: string; title: string; order: number; from: number; to: number };

/** One card: a document's questions and/or solutions. */
export type LibraryDoc = {
  key: string;
  main: LibraryFile | null;
  solutions: LibraryFile | null;
  /** The file the card opens: the questions, or the solutions when that's all there is. */
  primary: LibraryFile;
  classKey: string;
  classLabel: string;
  classShort: string;
  subjectKey: string;
  subjectLabel: string;
  /** The type filter it's listed under (a review sheet under worksheets). */
  typeGroup: string;
  typeLabel: string;
  title: string;
  date: string;
  pages: number;
  isBook: boolean;
  /** A short or mixed sheet: its chapters are topics, not places to jump to. */
  mixed: boolean;
  sections: LibrarySection[];
  /** Normalized text for search. */
  haystack: string;
};

/** Accent- and case-insensitive, final sigma folded: "Όρια" matches "ορια". */
export function normalizeSearch(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ς/g, "σ");
}

/** Pairs each document's questions and solutions into one card. */
export function groupDocuments(files: LibraryFile[]): LibraryDoc[] {
  const byKey = new Map<string, { main: LibraryFile | null; solutions: LibraryFile | null }>();
  for (const file of files) {
    const key = `${file.class_key}/${file.subject_key}/${file.name}`;
    const entry = byKey.get(key) ?? { main: null, solutions: null };
    entry[file.variant === "solutions" ? "solutions" : "main"] = file;
    byKey.set(key, entry);
  }
  return [...byKey].map(([key, { main, solutions }]) => {
    const primary = (main ?? solutions)!;
    const cls = CLASS_BY_KEY.get(primary.class_key);
    const isBook = BOOK_TYPES.has(primary.type_key);
    const sections = [...primary.chapters].sort((a, b) => a.from - b.from);
    const mixed =
      !isBook && sections.length > 1 && (primary.pages <= 2 || sections.every((s) => s.from === sections[0].from));
    return {
      key,
      main,
      solutions,
      primary,
      classKey: primary.class_key,
      classLabel: cls?.label ?? primary.class_key,
      classShort: cls?.short ?? primary.class_key,
      subjectKey: primary.subject_key,
      subjectLabel: primary.subject_label,
      typeGroup: TYPE_GROUP[primary.type_key] ?? primary.type_key,
      typeLabel: primary.type_label,
      title: primary.title,
      date: primary.doc_date,
      pages: primary.pages,
      isBook,
      mixed,
      sections,
      haystack: normalizeSearch(
        [
          primary.title,
          cls?.short,
          cls?.label,
          primary.subject_label,
          primary.type_label,
          primary.name,
          ...sections.map((s) => s.title),
        ].join(" "),
      ),
    };
  });
}

/** New within the last week (and not dated in the future by more than a day). */
export function isNewDoc(doc: Pick<LibraryDoc, "date">, today: string): boolean {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${doc.date}T00:00:00Z`)) / 864e5;
  return days < 7 && days >= -1;
}

/** "g12|math|limits": a chapter across documents. */
export function chapterKey(doc: Pick<LibraryDoc, "classKey" | "subjectKey">, section: LibrarySection): string {
  return `${doc.classKey}|${doc.subjectKey}|${section.key}`;
}

export type LibrarySort = "new" | "chapter" | "title";
export type StatusFilter = "all" | ReleaseState;

export type LibraryFilters = {
  query: string;
  classKey: string; // "all" or a class key
  type: string; // "all" or a type filter key
  chapter: string; // "all" or a chapterKey
  withSolutions: boolean;
  status: StatusFilter; // the teacher's filter; students see only released files
  sort: LibrarySort;
};

export const DEFAULT_FILTERS: LibraryFilters = {
  query: "",
  classKey: "all",
  type: "all",
  chapter: "all",
  withSolutions: false,
  status: "all",
  sort: "new",
};

/** A card in the list; `section` is set when it stands for one chapter of a longer document. */
export type LibraryEntry = { doc: LibraryDoc; section: LibrarySection | null; group: LibrarySection | null };

function inStatus(doc: LibraryDoc, status: StatusFilter, today: string): boolean {
  if (status === "all") return true;
  return [doc.main, doc.solutions].some((f) => f && releaseState(f.release_on, today) === status);
}

function compareChapters(a: LibraryEntry, b: LibraryEntry): number {
  return (
    CLASS_ORDER.indexOf(a.doc.classKey) - CLASS_ORDER.indexOf(b.doc.classKey) ||
    a.doc.subjectKey.localeCompare(b.doc.subjectKey) ||
    a.group!.order - b.group!.order
  );
}

const byNewest = (a: LibraryDoc, b: LibraryDoc) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, "el");

/**
 * The documents that pass the filters, as cards in the chosen order. In the
 * chapter order a document appears once per matching chapter, under that
 * chapter's heading.
 */
export function selectEntries(docs: LibraryDoc[], filters: LibraryFilters, today: string): LibraryEntry[] {
  const terms = normalizeSearch(filters.query).split(/\s+/).filter(Boolean);
  const inChapter = (doc: LibraryDoc, s: LibrarySection) =>
    filters.chapter === "all" || chapterKey(doc, s) === filters.chapter;
  const matches = docs.filter(
    (doc) =>
      (filters.classKey === "all" || doc.classKey === filters.classKey) &&
      (filters.type === "all" || doc.typeGroup === filters.type) &&
      (filters.chapter === "all" || doc.sections.some((s) => inChapter(doc, s))) &&
      (!filters.withSolutions || (doc.main !== null && doc.solutions !== null)) &&
      inStatus(doc, filters.status, today) &&
      terms.every((t) => doc.haystack.includes(t)),
  );
  const jumpable = (doc: LibraryDoc) => doc.sections.length > 1 && !doc.mixed;

  if (filters.sort === "chapter") {
    const entries: LibraryEntry[] = [];
    for (const doc of matches) {
      for (const s of doc.sections) {
        if (inChapter(doc, s)) entries.push({ doc, group: s, section: jumpable(doc) ? s : null });
      }
    }
    return entries.sort((a, b) => compareChapters(a, b) || byNewest(a.doc, b.doc));
  }

  const entries = matches.map((doc) => {
    const s = filters.chapter === "all" ? null : (doc.sections.find((x) => inChapter(doc, x)) ?? null);
    return { doc, group: null, section: s && jumpable(doc) ? s : null };
  });
  return entries.sort((a, b) =>
    filters.sort === "new" ? byNewest(a.doc, b.doc) : a.doc.title.localeCompare(b.doc.title, "el"),
  );
}

/** The chapter filter's options for the chosen class, in curriculum order. */
export function chapterOptions(docs: LibraryDoc[], classKey: string): { value: string; label: string }[] {
  const shown = docs.filter((d) => classKey === "all" || d.classKey === classKey);
  const subjectsPerClass = new Map<string, Set<string>>();
  for (const d of shown) {
    subjectsPerClass.set(d.classKey, (subjectsPerClass.get(d.classKey) ?? new Set()).add(d.subjectKey));
  }
  const options = new Map<string, { entry: LibraryEntry; label: string }>();
  for (const doc of shown) {
    for (const s of doc.sections) {
      const value = chapterKey(doc, s);
      if (options.has(value)) continue;
      const label =
        (classKey === "all" ? `${doc.classShort} · ` : "") +
        ((subjectsPerClass.get(doc.classKey)?.size ?? 0) > 1 ? `${doc.subjectLabel} · ` : "") +
        s.title;
      options.set(value, { entry: { doc, group: s, section: null }, label });
    }
  }
  return [...options]
    .sort(([, a], [, b]) => compareChapters(a.entry, b.entry))
    .map(([value, { label }]) => ({ value, label }));
}

/** Link to a PDF, at a page when the card stands for a later chapter. */
export function libraryHref(file: Pick<LibraryFile, "id">, page?: number | null): string {
  return page && page > 1 ? `/api/library/${file.id}#page=${page}` : `/api/library/${file.id}`;
}

/** The filters as last left, ignoring values that no longer exist. */
export function restoreFilters(saved: unknown, docs: LibraryDoc[]): LibraryFilters {
  const f = { ...DEFAULT_FILTERS };
  if (typeof saved !== "object" || saved === null) return f;
  const s = saved as Partial<Record<keyof LibraryFilters, unknown>>;
  if (typeof s.classKey === "string" && (s.classKey === "all" || docs.some((d) => d.classKey === s.classKey))) {
    f.classKey = s.classKey;
  }
  if (typeof s.type === "string" && (s.type === "all" || docs.some((d) => d.typeGroup === s.type))) f.type = s.type;
  if (s.sort === "new" || s.sort === "chapter" || s.sort === "title") f.sort = s.sort;
  if (s.status === "all" || s.status === "hidden" || s.status === "scheduled" || s.status === "released") {
    f.status = s.status;
  }
  if (typeof s.withSolutions === "boolean") f.withSolutions = s.withSolutions;
  if (typeof s.chapter === "string" && chapterOptions(docs, f.classKey).some((o) => o.value === s.chapter)) {
    f.chapter = s.chapter;
  }
  return f;
}
