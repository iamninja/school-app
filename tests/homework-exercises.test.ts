import { describe, expect, it } from "vitest";

import {
  formatPicks,
  keepMentioned,
  noteMentions,
  partLetter,
  toPickerBooks,
  type PickerBookRow,
} from "@/lib/homework/exercises";

const section = (name: string, numbers: number[], title: string | null = null) => ({
  section: name,
  title,
  page: 1,
  exercises: numbers.map((n) => [n, 1] as [number, number]),
});

const row = (over: Partial<PickerBookRow>): PickerBookRow => ({
  id: "b1",
  name: "book-g9-math",
  subject_key: "math",
  subject_label: "Μαθηματικά",
  title: "Μαθηματικά Γ΄ Γυμνασίου",
  exercises: [section("Α1.1", [1, 2, 3])],
  ...over,
});

describe("toPickerBooks", () => {
  it("writes Γ΄ Λυκείου's part letter into each section's label", () => {
    const books = toPickerBooks([
      row({ id: "a", name: "book-g12-part-a", exercises: [section("1.4", [1]), section("1.Γ", [1])] }),
      row({ id: "b", name: "book-g12-part-b", exercises: [section("2.1", [1])] }),
    ]);
    expect(books.map((book) => book.sections.map((item) => item.label))).toEqual([
      ["Α1.4", "Α1.Γ"],
      ["Β2.1"],
    ]);
    expect(books.every((book) => book.subjectPrefix === null)).toBe(true);
  });

  it("names the subject only when the grade has books in two", () => {
    const books = toPickerBooks([
      row({ id: "alg", subject_key: "algebra", subject_label: "Άλγεβρα" }),
      row({ id: "geo", subject_key: "geometry", subject_label: "Γεωμετρία" }),
    ]);
    expect(books.map((book) => book.subjectPrefix)).toEqual(["Άλγεβρα", "Γεωμετρία"]);
    expect(toPickerBooks([row({}), row({ id: "b2" })]).map((book) => book.subjectPrefix)).toEqual([null, null]);
  });

  it("keeps the section labels a Γυμνάσιο book prints", () => {
    expect(partLetter("book-g8-math")).toBeNull();
    expect(toPickerBooks([row({})])[0].sections[0]).toEqual({
      section: "Α1.1",
      label: "Α1.1",
      title: null,
      numbers: [1, 2, 3],
    });
  });
});

describe("formatPicks", () => {
  const books = toPickerBooks([
    row({ id: "a", name: "book-g12-part-a", exercises: [section("1.4", [24, 25, 26, 27, 28, 30]), section("1.5", [3])] }),
    row({ id: "b", name: "book-g12-part-b", exercises: [section("2.1", [1, 2])] }),
  ]);

  it("writes runs of three as ranges, in book and section order", () => {
    const text = formatPicks(books, [
      { fileId: "b", section: "2.1", n: 2 },
      { fileId: "a", section: "1.5", n: 3 },
      { fileId: "a", section: "1.4", n: 27 },
      { fileId: "a", section: "1.4", n: 25 },
      { fileId: "a", section: "1.4", n: 26 },
      { fileId: "a", section: "1.4", n: 30 },
      { fileId: "b", section: "2.1", n: 1 },
    ]);
    expect(text).toBe("Α1.4.25–27, Α1.4.30, Α1.5.3; Β2.1.1, Β2.1.2");
  });

  it("names the subject once per book", () => {
    const two = toPickerBooks([
      row({ id: "alg", subject_key: "algebra", subject_label: "Άλγεβρα", exercises: [section("3.3", [30, 47])] }),
      row({ id: "geo", subject_key: "geometry", subject_label: "Γεωμετρία", exercises: [section("2.1", [4])] }),
    ]);
    expect(
      formatPicks(two, [
        { fileId: "alg", section: "3.3", n: 30 },
        { fileId: "alg", section: "3.3", n: 47 },
        { fileId: "geo", section: "2.1", n: 4 },
      ]),
    ).toBe("Άλγεβρα 3.3.30, 3.3.47; Γεωμετρία 2.1.4");
  });
});

describe("noteMentions", () => {
  it("finds an exercise listed or inside a range", () => {
    const note = "Α1.4.25–27, Α1.4.30 (i, ii)\nκαι θεωρία";
    expect([25, 26, 27, 30].every((n) => noteMentions(note, "Α1.4", n))).toBe(true);
    expect(noteMentions(note, "Α1.4", 28)).toBe(false);
    expect(noteMentions("Α1.4.25-27", "Α1.4", 26)).toBe(true);
  });

  it("doesn't take a longer number or another part for it", () => {
    expect(noteMentions("Α1.4.250", "Α1.4", 25)).toBe(false);
    expect(noteMentions("Β1.4.25", "1.4", 25)).toBe(false);
    expect(noteMentions("Α1.4.25", "Β1.4", 25)).toBe(false);
    expect(noteMentions("11.4.25", "1.4", 25)).toBe(false);
  });

  it("keeps only the stored exercises the note has", () => {
    const stored = [
      { file_id: "a", section: "1.4", label: "Α1.4", n: 25, page: 9 },
      { file_id: "a", section: "1.4", label: "Α1.4", n: 26, page: 9 },
    ];
    expect(keepMentioned("Α1.4.26", stored)).toEqual([stored[1]]);
  });
});
