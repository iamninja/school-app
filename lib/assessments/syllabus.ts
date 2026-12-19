// An assessment's ύλη picked from the books: whole chapters or single
// sections. Pure helpers shared by the desktop picker and the assessment
// actions; the book rows come from lib/library/syllabus-books.ts.

import { sectionLabel } from "@/lib/homework/exercises";

/** A library book's row, as the syllabus loader reads it. */
export type SyllabusBookRow = {
  id: string;
  name: string;
  subject_key: string;
  subject_label: string;
  title: string;
  /** library_files.chapters: [{ key, title, order, from, to }]. */
  chapters: { key: string; title: string; from: number; to: number }[];
  /** library_files.exercises: the numbered sections, with their start page. */
  exercises: { section: string; title: string | null; page: number }[];
};

export type SyllabusSection = { section: string; label: string; title: string | null; page: number };

export type SyllabusChapter = { key: string; title: string; from: number; sections: SyllabusSection[] };

/** A book the ύλη can be picked from, as the picker shows it. */
export type SyllabusBook = {
  id: string;
  title: string;
  /** Written once before this book's items when the grade has several subjects. */
  subjectPrefix: string | null;
  chapters: SyllabusChapter[];
  /** Sections outside every chapter's pages (rare); listed after the chapters. */
  looseSections: SyllabusSection[];
};

/** One picked chapter or section, as the picker sends it. */
export type SyllabusPick = { fileId: string; kind: "chapter" | "section"; key: string };

/** One picked item, as an assessment stores it (assessments.syllabus). */
export type StoredSyllabusItem = {
  file_id: string;
  kind: "chapter" | "section";
  key: string;
  /** The section as printed ("Α1.4"), or the chapter's title. */
  label: string;
  title: string | null;
  page: number;
};

export const MAX_SYLLABUS_ITEMS = 50;

/** The picker's books: each section under the chapter whose pages hold it. */
export function toSyllabusBooks(rows: SyllabusBookRow[]): SyllabusBook[] {
  const subjects = new Set(rows.map((row) => row.subject_key));
  return rows.map((row) => {
    const sections: SyllabusSection[] = row.exercises.map((s) => ({
      section: s.section,
      label: sectionLabel(row.name, s.section),
      title: s.title,
      page: s.page,
    }));
    const chapters = [...row.chapters]
      .sort((a, b) => a.from - b.from)
      .map((c) => ({
        key: c.key,
        title: c.title,
        from: c.from,
        sections: sections.filter((s) => s.page >= c.from && s.page <= c.to),
      }));
    const placed = new Set(chapters.flatMap((c) => c.sections.map((s) => s.section)));
    return {
      id: row.id,
      title: row.title,
      subjectPrefix: subjects.size > 1 ? row.subject_label : null,
      chapters,
      looseSections: sections.filter((s) => !placed.has(s.section)),
    };
  });
}

const sectionText = (s: SyllabusSection) => (s.title ? `${s.label} ${s.title}` : s.label);

function chapterText(c: SyllabusChapter): string {
  const first = c.sections[0];
  const last = c.sections.at(-1);
  if (!first || !last) return `Κεφ. ${c.title}`;
  return first === last ? `Κεφ. ${c.title} (${first.label})` : `Κεφ. ${c.title} (${first.label}–${last.label})`;
}

/**
 * The description text for the picked ύλη, in book order: "Κεφ.
 * Εξισώσεις (3.1–3.3), 4.1 Ανισώσεις 1ου βαθμού". No "Ύλη:" in front: the
 * portals already label the description so. Empty when nothing is picked.
 */
export function formatSyllabus(books: SyllabusBook[], picks: SyllabusPick[]): string {
  const has = (fileId: string, kind: SyllabusPick["kind"], key: string) =>
    picks.some((p) => p.fileId === fileId && p.kind === kind && p.key === key);
  const parts: string[] = [];
  for (const book of books) {
    const items: string[] = [];
    for (const chapter of book.chapters) {
      if (has(book.id, "chapter", chapter.key)) {
        items.push(chapterText(chapter));
        continue;
      }
      for (const s of chapter.sections) if (has(book.id, "section", s.section)) items.push(sectionText(s));
    }
    for (const s of book.looseSections) if (has(book.id, "section", s.section)) items.push(sectionText(s));
    if (items.length === 0) continue;
    const joined = items.join(", ");
    parts.push(book.subjectPrefix ? `${book.subjectPrefix} ${joined}` : joined);
  }
  return parts.join("; ");
}

/**
 * The picks as stored, with label, title and page from the books (never
 * from the client), in book and page order. Unknown books, chapters and
 * sections are dropped, and so are repeats.
 */
export function resolveSyllabus(rows: SyllabusBookRow[], picks: SyllabusPick[]): StoredSyllabusItem[] {
  const books = new Map(toSyllabusBooks(rows).map((book) => [book.id, book]));
  const order = new Map(rows.map((row, i) => [row.id, i]));
  const seen = new Set<string>();
  const out: StoredSyllabusItem[] = [];
  for (const pick of picks) {
    const id = `${pick.fileId}|${pick.kind}|${pick.key}`;
    const book = books.get(pick.fileId);
    if (!book || seen.has(id)) continue;
    if (pick.kind === "chapter") {
      const chapter = book.chapters.find((c) => c.key === pick.key);
      if (!chapter) continue;
      out.push({ file_id: book.id, kind: "chapter", key: chapter.key, label: chapter.title, title: null, page: chapter.from });
    } else {
      const section = [...book.chapters.flatMap((c) => c.sections), ...book.looseSections].find(
        (s) => s.section === pick.key,
      );
      if (!section) continue;
      out.push({
        file_id: book.id,
        kind: "section",
        key: section.section,
        label: section.label,
        title: section.title,
        page: section.page,
      });
    }
    seen.add(id);
  }
  return out.sort((a, b) => (order.get(a.file_id)! - order.get(b.file_id)!) || a.page - b.page);
}

/** A stored item as its chip reads: "Κεφ. Εξισώσεις" or "§3.1". */
export function syllabusChipLabel(item: Pick<StoredSyllabusItem, "kind" | "label">): string {
  return item.kind === "chapter" ? `Κεφ. ${item.label}` : `§${item.label}`;
}

/** Stored items read back from the database, skipping anything malformed. */
export function storedSyllabus(value: unknown): StoredSyllabusItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is StoredSyllabusItem =>
      item !== null &&
      typeof item === "object" &&
      typeof item.file_id === "string" &&
      (item.kind === "chapter" || item.kind === "section") &&
      typeof item.key === "string" &&
      typeof item.label === "string" &&
      Number.isInteger(item.page) &&
      item.page >= 1,
  );
}
