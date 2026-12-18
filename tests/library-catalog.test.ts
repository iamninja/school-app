import { describe, expect, it } from "vitest";
import {
  chapterOptions,
  DEFAULT_FILTERS,
  groupDocuments,
  isNewDoc,
  libraryHref,
  normalizeSearch,
  releaseState,
  restoreFilters,
  selectEntries,
  type LibraryFile,
  type LibraryFilters,
} from "@/lib/library/catalog";

const TODAY = "2026-12-18";
let n = 0;

function file(overrides: Partial<LibraryFile> = {}): LibraryFile {
  n++;
  return {
    id: `id-${n}`,
    class_key: "g12",
    subject_key: "math",
    name: `doc-${n}`,
    variant: "main",
    type_key: "worksheet",
    subject_label: "Μαθηματικά",
    type_label: "Φυλλάδιο",
    title: `Φυλλάδιο ${n}`,
    doc_date: "2026-12-01",
    pages: 4,
    chapters: [{ key: "limits", title: "Όρια", order: 1, from: 1, to: 4 }],
    release_on: null,
    thumb_url: null,
    ...overrides,
  };
}

const select = (files: LibraryFile[], f: Partial<LibraryFilters> = {}) =>
  selectEntries(groupDocuments(files), { ...DEFAULT_FILTERS, ...f }, TODAY);
const titles = (files: LibraryFile[], f: Partial<LibraryFilters> = {}) => select(files, f).map((e) => e.doc.title);

describe("releaseState", () => {
  it("covers all three states with one date, compared with today in Athens", () => {
    expect(releaseState(null, TODAY)).toBe("hidden");
    expect(releaseState("2026-12-19", TODAY)).toBe("scheduled");
    expect(releaseState("2026-12-18", TODAY)).toBe("released");
    expect(releaseState("2025-01-01", TODAY)).toBe("released");
  });
});

describe("groupDocuments", () => {
  it("puts questions and solutions on one card, each keeping its own release state", () => {
    const docs = groupDocuments([
      file({ name: "t", release_on: "2026-12-01" }),
      file({ name: "t", variant: "solutions", release_on: null }),
    ]);
    expect(docs).toHaveLength(1);
    expect(docs[0].main?.release_on).toBe("2026-12-01");
    expect(docs[0].solutions?.release_on).toBeNull();
    expect(docs[0].primary).toBe(docs[0].main);
  });

  it("opens the solutions when that's all a document has", () => {
    const [doc] = groupDocuments([file({ variant: "solutions" })]);
    expect(doc.main).toBeNull();
    expect(doc.primary.variant).toBe("solutions");
  });

  it("lists a review under worksheets and knows books", () => {
    const [review, book] = groupDocuments([file({ type_key: "review" }), file({ type_key: "exercise-book" })]);
    expect(review.typeGroup).toBe("worksheet");
    expect(book.isBook).toBe(true);
  });

  it("treats a short or all-on-one-page sheet's chapters as topics", () => {
    const two = [
      { key: "a", title: "Α", order: 0, from: 1, to: 1 },
      { key: "b", title: "Β", order: 1, from: 2, to: 2 },
    ];
    const [short] = groupDocuments([file({ pages: 2, chapters: two })]);
    const [long] = groupDocuments([file({ pages: 8, chapters: two })]);
    const [book] = groupDocuments([file({ pages: 2, chapters: two, type_key: "book" })]);
    expect([short.mixed, long.mixed, book.mixed]).toEqual([true, false, false]);
  });
});

describe("search", () => {
  it("ignores accents, case and final sigma", () => {
    expect(normalizeSearch("Όρια ΣΥΝΑΡΤΗΣΗΣ")).toBe("ορια συναρτησησ");
    const files = [file({ title: "Τεστ – Συνέχεια" }), file({ title: "Παράγωγοι" })];
    expect(titles(files, { query: "συνεχεια" })).toEqual(["Τεστ – Συνέχεια"]);
    expect(titles(files, { query: "ΠΑΡΑΓΩΓΟΣ".slice(0, 7) })).toEqual(["Παράγωγοι"]);
  });

  it("finds a document by a chapter, the class or the type", () => {
    const files = [file({ title: "Χ", chapters: [{ key: "der", title: "Παράγωγοι", order: 2, from: 1, to: 4 }] })];
    expect(titles(files, { query: "παραγωγ" })).toEqual(["Χ"]);
    expect(titles(files, { query: "γ λυκ" })).toEqual(["Χ"]);
    expect(titles(files, { query: "φυλλαδιο" })).toEqual(["Χ"]);
  });

  it("needs every word to match", () => {
    expect(titles([file({ title: "Όρια" })], { query: "ορια ολοκληρωμα" })).toEqual([]);
  });
});

describe("filters", () => {
  it("filters by class, type, status and 'with solutions'", () => {
    const files = [
      file({ title: "A", class_key: "g7", release_on: "2026-12-01" }),
      file({ title: "B", type_key: "test", release_on: "2026-12-25" }),
      file({ title: "C", name: "c" }),
      file({ title: "C", name: "c", variant: "solutions" }),
    ];
    expect(titles(files, { classKey: "g7" })).toEqual(["A"]);
    expect(titles(files, { type: "test" })).toEqual(["B"]);
    expect(titles(files, { status: "scheduled" })).toEqual(["B"]);
    expect(titles(files, { status: "hidden" })).toEqual(["C"]);
    expect(titles(files, { withSolutions: true })).toEqual(["C"]);
  });

  it("matches a status held by either the questions or the solutions", () => {
    const files = [file({ name: "x", release_on: "2026-12-01" }), file({ name: "x", variant: "solutions" })];
    expect(select(files, { status: "released" })).toHaveLength(1);
    expect(select(files, { status: "hidden" })).toHaveLength(1);
  });
});

describe("sorting", () => {
  const ch = (key: string, title: string, order: number, from: number, to: number) => ({ key, title, order, from, to });

  it("puts the newest first, then by title", () => {
    const files = [
      file({ title: "Β", doc_date: "2026-11-01" }),
      file({ title: "Α", doc_date: "2026-12-01" }),
      file({ title: "Γ", doc_date: "2026-12-01" }),
    ];
    expect(titles(files)).toEqual(["Α", "Γ", "Β"]);
    expect(titles(files, { sort: "title" })).toEqual(["Α", "Β", "Γ"]);
  });

  it("by chapter, lists a long document once per chapter, at that chapter's page", () => {
    const book = file({
      title: "Βιβλίο",
      type_key: "book",
      pages: 100,
      chapters: [ch("limits", "Όρια", 1, 10, 49), ch("functions", "Συναρτήσεις", 0, 1, 9)],
    });
    const sheet = file({ title: "Φύλλο", doc_date: "2026-12-10", chapters: [ch("limits", "Όρια", 1, 1, 4)] });
    const entries = select([book, sheet], { sort: "chapter" });
    expect(entries.map((e) => [e.group!.title, e.doc.title, e.section?.from ?? null])).toEqual([
      ["Συναρτήσεις", "Βιβλίο", 1],
      ["Όρια", "Φύλλο", null],
      ["Όρια", "Βιβλίο", 10],
    ]);
  });

  it("orders chapters by school class first", () => {
    const files = [
      file({ title: "Λύκειο", class_key: "g10", chapters: [ch("a", "Α", 0, 1, 4)] }),
      file({ title: "Γυμνάσιο", class_key: "g8", chapters: [ch("b", "Β", 5, 1, 4)] }),
    ];
    expect(titles(files, { sort: "chapter" })).toEqual(["Γυμνάσιο", "Λύκειο"]);
  });

  it("a chapter filter points a long document at that chapter", () => {
    const book = file({ type_key: "book", pages: 100, chapters: [ch("f", "Σ", 0, 1, 9), ch("l", "Ό", 1, 10, 49)] });
    const [entry] = select([book], { chapter: "g12|math|l" });
    expect(entry.section?.from).toBe(10);
    expect(libraryHref(book, entry.section?.from)).toBe(`/api/library/${book.id}#page=10`);
    expect(libraryHref(book, 1)).toBe(`/api/library/${book.id}`);
  });
});

describe("chapterOptions", () => {
  it("names the class only when all classes are shown, in curriculum order", () => {
    const docs = groupDocuments([
      file({ class_key: "g8", chapters: [{ key: "eq", title: "Εξισώσεις", order: 2, from: 1, to: 4 }] }),
      file({ class_key: "g7", chapters: [{ key: "fr", title: "Κλάσματα", order: 1, from: 1, to: 4 }] }),
    ]);
    expect(chapterOptions(docs, "all").map((o) => o.label)).toEqual(["Α΄ Γυμ. · Κλάσματα", "Β΄ Γυμ. · Εξισώσεις"]);
    expect(chapterOptions(docs, "g8")).toEqual([{ value: "g8|math|eq", label: "Εξισώσεις" }]);
  });
});

describe("isNewDoc", () => {
  it("is new for a week", () => {
    expect(isNewDoc({ date: "2026-12-12" }, TODAY)).toBe(true);
    expect(isNewDoc({ date: "2026-12-11" }, TODAY)).toBe(false);
    expect(isNewDoc({ date: "2026-12-30" }, TODAY)).toBe(false);
  });
});

describe("restoreFilters", () => {
  it("keeps saved filters that still make sense, and never the search", () => {
    const docs = groupDocuments([file({ class_key: "g9" })]);
    expect(
      restoreFilters({ classKey: "g9", sort: "chapter", status: "hidden", query: "x", chapter: "g9|math|limits" }, docs),
    ).toEqual({ ...DEFAULT_FILTERS, classKey: "g9", sort: "chapter", status: "hidden", chapter: "g9|math|limits" });
    expect(restoreFilters({ classKey: "g7", type: "nope", sort: "random" }, docs)).toEqual(DEFAULT_FILTERS);
    expect(restoreFilters("garbage", docs)).toEqual(DEFAULT_FILTERS);
  });
});
