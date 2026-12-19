import { describe, expect, it } from "vitest";

import {
  formatSyllabus,
  resolveSyllabus,
  storedSyllabus,
  syllabusChipLabel,
  toSyllabusBooks,
  type SyllabusBookRow,
} from "@/lib/assessments/syllabus";
import { assessmentSyllabusLinks } from "@/lib/assessments/links";
import { createMockSupabaseClient } from "./support/mock-supabase";

const BOOK: SyllabusBookRow = {
  id: "book",
  name: "book-g9-math",
  subject_key: "math",
  subject_label: "Μαθηματικά",
  title: "Μαθηματικά Γ΄ Γυμνασίου",
  chapters: [
    // Out of order on purpose: the picker lists chapters by page.
    { key: "ineq", title: "Ανισώσεις", from: 31, to: 50 },
    { key: "eq", title: "Εξισώσεις", from: 10, to: 30 },
  ],
  exercises: [
    { section: "3.1", title: "Η εξίσωση αx+β=0", page: 12 },
    { section: "3.2", title: "Εξισώσεις 2ου βαθμού", page: 20 },
    { section: "3.3", title: null, page: 28 },
    { section: "4.1", title: "Ανισώσεις 1ου βαθμού", page: 33 },
    { section: "9.9", title: "Παράρτημα", page: 99 },
  ],
};

const GEOMETRY: SyllabusBookRow = {
  id: "geo",
  name: "book-g10-geometry-part-b",
  subject_key: "geometry",
  subject_label: "Γεωμετρία",
  title: "Γεωμετρία",
  chapters: [{ key: "tri", title: "Τρίγωνα", from: 1, to: 9 }],
  exercises: [{ section: "2.1", title: "Ίσα τρίγωνα", page: 3 }],
};

describe("toSyllabusBooks", () => {
  it("puts each section under the chapter whose pages hold it", () => {
    const [book] = toSyllabusBooks([BOOK]);
    expect(book.subjectPrefix).toBeNull();
    expect(book.chapters.map((c) => [c.key, c.sections.map((s) => s.section)])).toEqual([
      ["eq", ["3.1", "3.2", "3.3"]],
      ["ineq", ["4.1"]],
    ]);
    expect(book.looseSections.map((s) => s.section)).toEqual(["9.9"]);
  });

  it("writes the subject first and the part letter when the grade has several subjects", () => {
    const books = toSyllabusBooks([BOOK, GEOMETRY]);
    expect(books.map((b) => b.subjectPrefix)).toEqual(["Μαθηματικά", "Γεωμετρία"]);
    expect(books[1].chapters[0].sections[0].label).toBe("Β2.1");
  });
});

describe("formatSyllabus", () => {
  const books = toSyllabusBooks([BOOK]);

  it("names a whole chapter with its first and last section, and single sections with their title", () => {
    expect(
      formatSyllabus(books, [
        { fileId: "book", kind: "section", key: "4.1" },
        { fileId: "book", kind: "chapter", key: "eq" },
      ]),
    ).toBe("Κεφ. Εξισώσεις (3.1–3.3), 4.1 Ανισώσεις 1ου βαθμού");
  });

  it("prints a section with no title by its number, and nothing when nothing is picked", () => {
    expect(formatSyllabus(books, [{ fileId: "book", kind: "section", key: "3.3" }])).toBe("3.3");
    expect(formatSyllabus(books, [])).toBe("");
  });

  it("groups by book with the subject first when there are several", () => {
    const two = toSyllabusBooks([BOOK, GEOMETRY]);
    expect(
      formatSyllabus(two, [
        { fileId: "geo", kind: "chapter", key: "tri" },
        { fileId: "book", kind: "section", key: "3.1" },
      ]),
    ).toBe("Μαθηματικά 3.1 Η εξίσωση αx+β=0; Γεωμετρία Κεφ. Τρίγωνα (Β2.1)");
  });
});

describe("resolveSyllabus", () => {
  it("fills label, title and page from the book, in page order, dropping unknown and repeated picks", () => {
    expect(
      resolveSyllabus(
        [BOOK],
        [
          { fileId: "book", kind: "section", key: "4.1" },
          { fileId: "book", kind: "chapter", key: "eq" },
          { fileId: "book", kind: "chapter", key: "eq" },
          { fileId: "book", kind: "chapter", key: "nope" },
          { fileId: "book", kind: "section", key: "7.7" },
          { fileId: "other", kind: "section", key: "3.1" },
        ],
      ),
    ).toEqual([
      { file_id: "book", kind: "chapter", key: "eq", label: "Εξισώσεις", title: null, page: 10 },
      { file_id: "book", kind: "section", key: "4.1", label: "4.1", title: "Ανισώσεις 1ου βαθμού", page: 33 },
    ]);
  });
});

describe("syllabusChipLabel and storedSyllabus", () => {
  it("labels chapters and sections", () => {
    expect(syllabusChipLabel({ kind: "chapter", label: "Εξισώσεις" })).toBe("Κεφ. Εξισώσεις");
    expect(syllabusChipLabel({ kind: "section", label: "Α1.4" })).toBe("§Α1.4");
  });

  it("skips malformed stored items", () => {
    const good = { file_id: "book", kind: "section", key: "3.1", label: "3.1", title: null, page: 12 };
    expect(storedSyllabus([good, null, { ...good, page: 0 }, { ...good, kind: "x" }, "x"])).toEqual([good]);
    expect(storedSyllabus(null)).toEqual([]);
  });
});

describe("assessmentSyllabusLinks", () => {
  const item = (file_id: string, page: number) => ({
    file_id,
    kind: "section",
    key: "3.1",
    label: "3.1",
    title: null,
    page,
  });

  it("links the ύλη in books the viewer may open to its page", async () => {
    // Row-level security returns only the books this viewer may open.
    const client = createMockSupabaseClient({ library_files: { data: [{ id: "open" }], error: null } });
    const links = await assessmentSyllabusLinks(client as never, [
      { id: "a1", syllabus: [item("open", 12), item("hidden", 3)] },
      { id: "a2", syllabus: [item("hidden", 4)] },
      { id: "a3", syllabus: [] },
    ]);
    expect(links.get("a1")).toEqual([{ label: "§3.1", page: 12, href: "/api/library/open#page=12" }]);
    expect(links.has("a2")).toBe(false);
    expect(links.has("a3")).toBe(false);
  });

  it("reads nothing with no ύλη, and shows none when the library can't be read", async () => {
    const empty = createMockSupabaseClient({});
    expect((await assessmentSyllabusLinks(empty as never, [{ id: "a1" }])).size).toBe(0);
    expect(empty.from).not.toHaveBeenCalled();

    const failing = createMockSupabaseClient({ library_files: { data: null, error: { message: "boom" } } });
    expect((await assessmentSyllabusLinks(failing as never, [{ id: "a1", syllabus: [item("open", 1)] }])).size).toBe(0);
  });
});
