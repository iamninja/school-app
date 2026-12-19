import { describe, expect, it } from "vitest";

import { homeworkExerciseLinks } from "@/lib/homework/links";
import { createMockSupabaseClient } from "./support/mock-supabase";

const exercise = (file_id: string, n: number, page: number) => ({
  file_id,
  section: "1.4",
  label: "Α1.4",
  n,
  page,
});

describe("homeworkExerciseLinks", () => {
  it("links each exercise of a book the viewer may open to its page", async () => {
    // Row-level security returns only the books this viewer may open.
    const client = createMockSupabaseClient({ library_files: { data: [{ id: "open" }], error: null } });

    const links = await homeworkExerciseLinks(client as never, [
      { id: "h1", exercises: [exercise("open", 25, 95), exercise("hidden", 3, 10)] },
      { id: "h2", exercises: [exercise("hidden", 4, 11)] },
      { id: "h3", exercises: [] },
    ]);

    expect(links.get("h1")).toEqual([
      { label: "Α1.4.25", page: 95, href: "/api/library/open#page=95" },
    ]);
    expect(links.has("h2")).toBe(false);
    expect(links.has("h3")).toBe(false);
  });

  it("reads nothing when no homework has picked exercises", async () => {
    const client = createMockSupabaseClient({});
    const links = await homeworkExerciseLinks(client as never, [{ id: "h1", exercises: [] }, { id: "h2" }]);
    expect(links.size).toBe(0);
    expect(client.from).not.toHaveBeenCalled();
  });

  it("skips malformed entries and shows none when the library can't be read", async () => {
    const bad = [{ file_id: "open", label: "Α1.4", n: 1, page: 0 }, null, "x", { file_id: 3 }];
    const ok = createMockSupabaseClient({ library_files: { data: [{ id: "open" }], error: null } });
    expect((await homeworkExerciseLinks(ok as never, [{ id: "h1", exercises: bad }])).size).toBe(0);

    const failing = createMockSupabaseClient({
      library_files: { data: null, error: { message: "boom" } },
    });
    const links = await homeworkExerciseLinks(failing as never, [
      { id: "h1", exercises: [exercise("open", 25, 95)] },
    ]);
    expect(links.size).toBe(0);
  });
});
