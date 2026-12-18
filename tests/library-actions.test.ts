import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { deleteLibraryObject } from "@/lib/library/r2";
import {
  deleteLibraryFilesAction,
  listLibraryAction,
  setLibraryReleaseAction,
} from "@/app/protected/teacher/library-actions";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/library/r2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/library/r2")>()),
  deleteLibraryObject: vi.fn(async () => {}),
}));

const ID_A = "a0000000-0000-0000-0000-000000000001";
const ID_B = "b0000000-0000-0000-0000-000000000002";

type Call = { table: string; op: string; values?: unknown; filters: [string, string, unknown][] };

/** A fake client that records each query and answers it from `answer`. */
function fakeClient({ teacher = true, rows = [] as Record<string, unknown>[] } = {}) {
  const calls: Call[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "teacher-user" } } }) },
    from: vi.fn((table: string) => {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const q = {
        select: () => q,
        order: () => q,
        update: (values: unknown) => ((call.op = "update"), (call.values = values), q),
        delete: () => ((call.op = "delete"), q),
        eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), q),
        in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), q),
        maybeSingle: async () => ({ data: teacher ? { user_id: "teacher-user" } : null, error: null }),
        range: async () => ({ data: rows, error: null }),
        then: (resolve: (v: unknown) => void) => {
          const ids = (call.filters.find(([, c]) => c === "id")?.[2] as string[]) ?? [];
          resolve({
            data: call.op === "delete" ? rows.filter((r) => ids.includes(r.id as string)) : ids.map((id) => ({ id })),
            error: null,
          });
        },
      };
      return q;
    }),
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return calls;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("R2_ENDPOINT", "https://account.eu.r2.cloudflarestorage.com");
  vi.stubEnv("R2_BUCKET", "modus-library-test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-value");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("who may use the library actions", () => {
  it("refuses someone who isn't the teacher", async () => {
    fakeClient({ teacher: false });
    await expect(listLibraryAction()).rejects.toThrow(/teacher/);
    await expect(setLibraryReleaseAction([ID_A], null)).rejects.toThrow(/teacher/);
    await expect(deleteLibraryFilesAction([ID_A])).rejects.toThrow(/teacher/);
  });
});

describe("listLibraryAction", () => {
  it("signs each thumbnail for the hour, so its URL stays the same between visits", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T10:05:00Z"));
    fakeClient({ rows: [{ id: ID_A, release_on: null, thumb_key: "g12/math/abc/t.png" }, { id: ID_B, thumb_key: null }] });
    const first = await listLibraryAction();
    vi.setSystemTime(new Date("2026-12-18T10:55:00Z"));
    const later = await listLibraryAction();

    expect(first.today).toBe("2026-12-18");
    expect(first.storageReady).toBe(true);
    const url = new URL(first.files[0].thumb_url!);
    expect(url.pathname).toBe("/modus-library-test/g12/math/abc/t.png");
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261218T100000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("7200");
    expect(later.files[0].thumb_url).toBe(first.files[0].thumb_url);
    expect(first.files[1].thumb_url).toBeNull();
    expect(first.files[0]).not.toHaveProperty("thumb_key");
  });

  it("still lists the files when storage isn't configured, and says so", async () => {
    vi.stubEnv("R2_BUCKET", "");
    fakeClient({ rows: [{ id: ID_A, thumb_key: "k.png" }] });
    const listing = await listLibraryAction();
    expect(listing.storageReady).toBe(false);
    expect(listing.files[0].thumb_url).toBeNull();
  });
});

describe("setLibraryReleaseAction", () => {
  it("sets release_on and nothing else, on the given files", async () => {
    const calls = fakeClient();
    expect(await setLibraryReleaseAction([ID_A, ID_B, ID_A], "2026-12-24")).toEqual({ updated: 2 });
    const update = calls.find((c) => c.op === "update")!;
    expect(update.values).toEqual({ release_on: "2026-12-24" });
    expect(update.filters).toEqual([["in", "id", [ID_A, ID_B]]]);
  });

  it("hides with null", async () => {
    const calls = fakeClient();
    await setLibraryReleaseAction([ID_A], null);
    expect(calls.find((c) => c.op === "update")!.values).toEqual({ release_on: null });
  });

  it("rejects bad dates and ids before touching the database", async () => {
    const calls = fakeClient();
    await expect(setLibraryReleaseAction([ID_A], "2026-02-30")).rejects.toThrow(/valid date/);
    await expect(setLibraryReleaseAction([ID_A], "tomorrow")).rejects.toThrow(/valid date/);
    await expect(setLibraryReleaseAction([], null)).rejects.toThrow(/at least one/);
    await expect(setLibraryReleaseAction(["../x"], null)).rejects.toThrow(/at least one/);
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });
});

describe("deleteLibraryFilesAction", () => {
  it("deletes the rows, then their PDFs and thumbnails", async () => {
    const calls = fakeClient({
      rows: [
        { id: ID_A, object_key: "g12/math/abc/t.pdf", thumb_key: "g12/math/abc/t.png" },
        { id: ID_B, object_key: "g12/math/def/u.pdf", thumb_key: null },
      ],
    });
    expect(await deleteLibraryFilesAction([ID_A, ID_B])).toEqual({ deleted: 2 });
    expect(calls.find((c) => c.op === "delete")!.filters).toEqual([["in", "id", [ID_A, ID_B]]]);
    expect(vi.mocked(deleteLibraryObject).mock.calls.map((c) => c[0]).sort()).toEqual([
      "g12/math/abc/t.pdf",
      "g12/math/abc/t.png",
      "g12/math/def/u.pdf",
    ]);
  });

  it("deletes nothing in storage when no row was deleted (not visible, or already gone)", async () => {
    fakeClient({ rows: [] });
    expect(await deleteLibraryFilesAction([ID_A])).toEqual({ deleted: 0 });
    expect(deleteLibraryObject).not.toHaveBeenCalled();
  });

  it("doesn't fail when storage can't delete: the row is already gone", async () => {
    vi.mocked(deleteLibraryObject).mockRejectedValueOnce(new Error("R2 down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeClient({ rows: [{ id: ID_A, object_key: "a.pdf", thumb_key: null }] });
    expect(await deleteLibraryFilesAction([ID_A])).toEqual({ deleted: 1 });
  });
});
