import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEMO_PARENT_DASHBOARD,
  DEMO_PARENT_LIBRARY,
  DEMO_STUDENT_DASHBOARD,
  DEMO_STUDENT_LIBRARY,
  demoLibraryHref,
} from "@/lib/demo-data";
import {
  DEMO_EN_PARENT_DASHBOARD,
  DEMO_EN_PARENT_LIBRARY,
  DEMO_EN_STUDENT_DASHBOARD,
  DEMO_EN_STUDENT_LIBRARY,
} from "@/lib/demo-data-en";

/** The file in public/ a demo link points at, without its #page. */
const publicFile = (href: string) => path.join(process.cwd(), "public", href.split("#")[0]);

describe("the demo library", () => {
  it("has a sample PDF and cover for every file", () => {
    for (const file of [...DEMO_PARENT_LIBRARY, ...DEMO_EN_PARENT_LIBRARY]) {
      expect(existsSync(publicFile(demoLibraryHref(file))), file.id).toBe(true);
      expect(existsSync(publicFile(file.thumb_url!)), file.id).toBe(true);
    }
  });

  it("shows the student his grade and the parent both children's", () => {
    expect(new Set(DEMO_STUDENT_LIBRARY.map((f) => f.class_key))).toEqual(new Set(["g8"]));
    expect(new Set(DEMO_PARENT_LIBRARY.map((f) => f.class_key))).toEqual(new Set(["g8", "g10"]));
    expect(new Set(DEMO_EN_STUDENT_LIBRARY.map((f) => f.class_key))).toEqual(new Set(["g10"]));
    expect(new Set(DEMO_EN_PARENT_LIBRARY.map((f) => f.class_key))).toEqual(new Set(["g8", "g10"]));
  });

  it("links homework exercises to pages of the sample books", () => {
    const homework = [
      ...DEMO_STUDENT_DASHBOARD.homework,
      ...DEMO_PARENT_DASHBOARD.kids.flatMap((kid) => kid.homework),
      ...DEMO_EN_STUDENT_DASHBOARD.homework,
      ...DEMO_EN_PARENT_DASHBOARD.kids.flatMap((kid) => kid.homework),
    ];
    const exercises = homework.flatMap((item) => item.exercises ?? []);
    expect(exercises.length).toBeGreaterThan(0);
    for (const exercise of exercises) {
      expect(existsSync(publicFile(exercise.href)), exercise.href).toBe(true);
      expect(exercise.href).toMatch(/#page=\d+$/);
    }
  });

  it("gives the English demo's files English titles", () => {
    for (const file of DEMO_EN_PARENT_LIBRARY) {
      expect(file.title, file.id).not.toMatch(/[Α-Ωα-ω]/);
      expect(file.type_label, file.id).not.toMatch(/[Α-Ωα-ω]/);
    }
  });

  it("opens a file at a page past the first, and at the start otherwise", () => {
    expect(demoLibraryHref({ id: "book-g10-algebra" }, 4)).toBe("/demo/library/book-g10-algebra.pdf#page=4");
    expect(demoLibraryHref({ id: "book-g10-algebra" }, 1)).toBe("/demo/library/book-g10-algebra.pdf");
  });
});
