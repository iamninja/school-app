import { describe, expect, it } from "vitest";

import { homeworkAgeDate, isOldHomework, splitHomework } from "@/lib/homework/recent";

const TODAY = "2026-12-21";

describe("homeworkAgeDate", () => {
  it("uses the due date when there is one", () => {
    expect(homeworkAgeDate({ dueDate: "2026-12-01", createdAt: "2026-11-20T10:00:00Z" })).toBe(
      "2026-12-01",
    );
  });

  it("falls back to the Athens day it was given", () => {
    // 23:30 UTC is already the next day in Athens.
    expect(homeworkAgeDate({ dueDate: null, createdAt: "2026-11-30T23:30:00Z" })).toBe(
      "2026-12-01",
    );
  });
});

describe("isOldHomework", () => {
  it("is old only after more than 14 days", () => {
    expect(isOldHomework({ dueDate: "2026-12-07", createdAt: "x" }, TODAY)).toBe(false);
    expect(isOldHomework({ dueDate: "2026-12-06", createdAt: "x" }, TODAY)).toBe(true);
  });

  it("never counts future homework as old", () => {
    expect(isOldHomework({ dueDate: "2027-01-10", createdAt: "2026-11-01T10:00:00Z" }, TODAY)).toBe(
      false,
    );
  });

  it("crosses month and year ends", () => {
    expect(isOldHomework({ dueDate: "2026-12-17", createdAt: "x" }, "2027-01-01")).toBe(true);
    expect(isOldHomework({ dueDate: "2026-12-18", createdAt: "x" }, "2027-01-01")).toBe(false);
  });
});

describe("splitHomework", () => {
  const item = (id: string, dueDate: string | null, pinned = false) => ({
    id,
    dueDate,
    createdAt: "2026-10-01T10:00:00Z",
    pinned,
  });

  it("keeps pinned first, recent next, and moves old unpinned items to the history list", () => {
    const items = [
      item("recent-a", "2026-12-20"),
      item("old-pinned", "2026-10-01", true),
      item("old-1", "2026-11-01"),
      item("recent-b", "2026-12-28"),
      item("old-2", "2026-11-20"),
    ];
    const { current, older } = splitHomework(items, (h) => h, TODAY);
    expect(current.map((h) => h.id)).toEqual(["old-pinned", "recent-a", "recent-b"]);
    // Newest first.
    expect(older.map((h) => h.id)).toEqual(["old-2", "old-1"]);
  });

  it("counts an undated item from when it was given", () => {
    const { older } = splitHomework([item("undated", null)], (h) => h, TODAY);
    expect(older.map((h) => h.id)).toEqual(["undated"]);
  });
});
