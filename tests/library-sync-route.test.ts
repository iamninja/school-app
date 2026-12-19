import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/library/sync/route";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { deleteLibraryObject, libraryObjectSize } from "@/lib/library/r2";
import {
  fileState,
  objectKeyFor,
  parseSyncRequest,
  SyncInputError,
  type ExerciseSection,
  type LibraryRow,
} from "@/lib/library/sync";

vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: vi.fn() }));

// A fake bucket: object key -> size. Signing stays real (it's local).
const bucket = new Map<string, number>();
vi.mock("@/lib/library/r2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/library/r2")>()),
  libraryObjectSize: vi.fn(async (key: string) => bucket.get(key) ?? null),
  deleteLibraryObject: vi.fn(async (key: string) => void bucket.delete(key)),
}));

const TOKEN = "sync-token-for-tests";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function file(overrides: Record<string, unknown> = {}) {
  return {
    class_key: "g12",
    subject_key: "math",
    name: "test-limits",
    variant: "main",
    type_key: "worksheet",
    subject_label: "Μαθηματικά Προσανατολισμού",
    type_label: "Φυλλάδιο",
    title: "Φυλλάδιο – Όρια",
    doc_date: "2026-12-11",
    pages: 4,
    chapters: [{ key: "limits", title: "Όρια", order: 3, from: 1, to: 4 }],
    sha256: SHA_A,
    size_bytes: 1000,
    visibility: "students",
    thumb: { size_bytes: 50 },
    ...overrides,
  };
}

/** An in-memory library_files, enough for the route's queries. */
function fakeDatabase(initial: LibraryRow[] = []) {
  const rows = initial.map((r) => ({ ...r }));
  const client = {
    from: vi.fn(() => {
      const filters: [string, unknown][] = [];
      let patch: Record<string, unknown> | null = null;
      const query = {
        select: () => query,
        order: () => query,
        eq: (column: string, value: unknown) => (filters.push([column, value]), query),
        range: async () => ({ data: rows.map((r) => ({ ...r })), error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (rows.some((r) => r.object_key === row.object_key)) {
            return { error: { message: "duplicate object_key" } };
          }
          rows.push({ id: `row-${rows.length + 1}`, ...row } as LibraryRow);
          return { error: null };
        },
        update: (values: Record<string, unknown>) => ((patch = values), query),
        then: (resolve: (value: unknown) => void) => {
          // update(...).eq(...).eq(...).select("id")
          const hit = rows.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v));
          for (const r of hit) Object.assign(r, patch);
          resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
        },
      };
      return query;
    }),
  };
  vi.mocked(createServiceRoleClient).mockReturnValue(client as never);
  return rows;
}

function rowFor(overrides: Record<string, unknown> = {}): LibraryRow {
  const f = parseSyncRequest({ action: "plan", files: [file(overrides)] }).files[0];
  return {
    id: "row-existing",
    ...f,
    object_key: objectKeyFor(f),
    thumb_key: `g12/math/${f.sha256}/${f.name}.png`,
    release_on: null,
  } as unknown as LibraryRow;
}

function call(body: unknown, token: string | null = TOKEN) {
  return POST(
    new Request("https://app.test/api/library/sync", {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  bucket.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T23:30:00Z")); // already 19 Dec in Athens
  vi.stubEnv("LIBRARY_SYNC_TOKEN", TOKEN);
  vi.stubEnv("R2_ENDPOINT", "https://account.eu.r2.cloudflarestorage.com");
  vi.stubEnv("R2_BUCKET", "modus-library-test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-value");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/library/sync: who may call it", () => {
  it("refuses a request without the token, or with a wrong one", async () => {
    fakeDatabase();
    expect((await call({ action: "plan", files: [] }, null)).status).toBe(401);
    expect((await call({ action: "plan", files: [] }, "wrong")).status).toBe(401);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it("fails closed when the token isn't configured", async () => {
    vi.stubEnv("LIBRARY_SYNC_TOKEN", "");
    expect((await call({ action: "plan", files: [] }, "")).status).toBe(500);
  });

  it("answers 503 when R2 isn't configured", async () => {
    vi.stubEnv("R2_BUCKET", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call({ action: "plan", files: [] })).status).toBe(503);
  });

  it("rejects a malformed request with the reason", async () => {
    fakeDatabase();
    expect((await call("not json")).status).toBe(400);
    const bad = await call({ action: "plan", files: [file({ class_key: "g13" })] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/class_key/);
  });
});

describe("plan", () => {
  it("asks for both objects of a new file, signed with fixed headers", async () => {
    fakeDatabase();
    const response = await call({ action: "plan", files: [file()] });
    expect(response.status).toBe(200);
    const { files, summary } = await response.json();
    expect(summary).toEqual({ new: 1, changed: 0, details: 0, unchanged: 0 });
    expect(files[0].id).toBe("g12/math/test-limits/main");
    const [pdf, thumb] = files[0].uploads;
    expect(pdf.kind).toBe("pdf");
    expect(new URL(pdf.url).pathname).toBe(`/modus-library-test/g12/math/${SHA_A}/test-limits.pdf`);
    expect(new URL(pdf.url).searchParams.get("X-Amz-SignedHeaders")).toBe("content-disposition;content-type;host");
    expect(pdf.headers["Content-Type"]).toBe("application/pdf");
    expect(pdf.headers["Content-Disposition"]).toMatch(/^inline; filename="test-limits.pdf"; filename\*=UTF-8''/);
    expect(thumb.kind).toBe("thumb");
    expect(new URL(thumb.url).pathname).toMatch(/\/test-limits\.png$/);
    expect(pdf.url).not.toContain("test-secret-value");
  });

  it("skips files that haven't changed, and objects R2 already has", async () => {
    fakeDatabase([rowFor()]);
    bucket.set(`g12/math/${SHA_B}/test-limits.pdf`, 2000); // uploaded by an earlier, unfinished run
    const response = await call({
      action: "plan",
      files: [file(), file({ name: "other", sha256: SHA_B, size_bytes: 2000, thumb: null })],
    });
    const { files } = await response.json();
    expect(files[0]).toMatchObject({ state: "unchanged", uploads: [] });
    expect(files[1]).toMatchObject({ state: "new" });
    expect(files[1].uploads.map((u: { kind: string }) => u.kind)).toEqual(["pdf"]);
  });

  it("asks again for an object whose size in R2 is wrong", async () => {
    fakeDatabase();
    bucket.set(`g12/math/${SHA_A}/test-limits.pdf`, 999);
    const { files } = await (await call({ action: "plan", files: [file()] })).json();
    expect(files[0].uploads.map((u: { kind: string }) => u.kind)).toEqual(["pdf", "thumb"]);
  });
});

describe("commit", () => {
  const uploadAll = (sha = SHA_A, name = "test-limits") => {
    bucket.set(`g12/math/${sha}/${name}.pdf`, 1000);
    bucket.set(`g12/math/${sha}/${name}.png`, 50);
  };

  it("writes a new file released today (Athens) when it says students", async () => {
    const rows = fakeDatabase();
    uploadAll();
    const response = await call({ action: "commit", files: [file()] });
    const body = await response.json();
    expect(body.failed).toBe(0);
    expect(body.files[0]).toMatchObject({ state: "new", ok: true, release_on: "2026-12-19" });
    expect(rows[0]).toMatchObject({
      object_key: `g12/math/${SHA_A}/test-limits.pdf`,
      thumb_key: `g12/math/${SHA_A}/test-limits.png`,
      release_on: "2026-12-19",
    });
  });

  it("starts tests and all solutions hidden", async () => {
    const rows = fakeDatabase();
    uploadAll(SHA_A, "test-limits_solutions");
    uploadAll(SHA_B, "exam");
    await call({
      action: "commit",
      files: [
        file({ variant: "solutions" }),
        file({ name: "exam", sha256: SHA_B, visibility: "teacher", type_key: "exam" }),
      ],
    });
    expect(rows.map((r) => r.release_on)).toEqual([null, null]);
  });

  it("refuses to write a row before its objects are in R2 with the right size", async () => {
    const rows = fakeDatabase();
    bucket.set(`g12/math/${SHA_A}/test-limits.pdf`, 10); // cut short
    const body = await (await call({ action: "commit", files: [file()] })).json();
    expect(body.failed).toBe(1);
    expect(body.files[0].error).toMatch(/10 bytes, expected 1000/);
    expect(rows).toEqual([]);
  });

  it("keeps the release state on a new version and deletes the old objects", async () => {
    const old = { ...rowFor(), release_on: "2026-10-01" };
    const rows = fakeDatabase([old]);
    bucket.set(old.object_key, 1000);
    bucket.set(old.thumb_key!, 50);
    uploadAll(SHA_B);
    const body = await (await call({ action: "commit", files: [file({ sha256: SHA_B, pages: 5 })] })).json();
    expect(body.files[0]).toMatchObject({ state: "changed", ok: true, release_on: "2026-10-01" });
    expect(rows[0]).toMatchObject({ object_key: `g12/math/${SHA_B}/test-limits.pdf`, pages: 5, release_on: "2026-10-01" });
    expect(deleteLibraryObject).toHaveBeenCalledWith(old.object_key);
    expect(deleteLibraryObject).toHaveBeenCalledWith(old.thumb_key);
    expect(bucket.has(old.object_key)).toBe(false);
  });

  it("updates new details without touching objects or release state", async () => {
    const rows = fakeDatabase([{ ...rowFor(), release_on: "2026-10-01" }]);
    const body = await (await call({ action: "commit", files: [file({ subject_label: "Μαθηματικά" })] })).json();
    expect(body.files[0]).toMatchObject({ state: "details", ok: true });
    expect(rows[0]).toMatchObject({ subject_label: "Μαθηματικά", release_on: "2026-10-01" });
    expect(libraryObjectSize).not.toHaveBeenCalled();
    expect(deleteLibraryObject).not.toHaveBeenCalled();
  });

  it("stores a book's exercises, and updates them alone when only they changed", async () => {
    const exercises = [{ section: "1.4", title: "Μονοτονία", page: 2, exercises: [[25, 3], [26, 3]] }];
    const rows = fakeDatabase([{ ...rowFor(), exercises: [], release_on: "2026-10-01" }]);
    const body = await (await call({ action: "commit", files: [file({ exercises })] })).json();
    expect(body.files[0]).toMatchObject({ state: "details", ok: true });
    expect(rows[0]).toMatchObject({ exercises, release_on: "2026-10-01" });
    expect(libraryObjectSize).not.toHaveBeenCalled();
  });

  it("keeps the stored exercises when an older modus-upload doesn't send any", async () => {
    const exercises: ExerciseSection[] = [{ section: "1.4", title: null, page: 2, exercises: [[25, 3]] }];
    const rows = fakeDatabase([{ ...rowFor(), exercises }]);
    const body = await (await call({ action: "commit", files: [file()] })).json();
    expect(body.files[0]).toMatchObject({ state: "unchanged", ok: true });
    expect(rows[0].exercises).toEqual(exercises);
  });

  it("never deletes rows the PC didn't send", async () => {
    const rows = fakeDatabase([rowFor()]);
    const body = await (await call({ action: "commit", files: [] })).json();
    expect(body.files).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(deleteLibraryObject).not.toHaveBeenCalled();
  });
});

describe("parseSyncRequest", () => {
  const parse = (files: unknown[]) => parseSyncRequest({ action: "plan", files });

  it("rejects a file sent twice", () => {
    expect(() => parse([file(), file()])).toThrow(SyncInputError);
  });

  it("rejects impossible dates, pages and chapter ranges", () => {
    expect(() => parse([file({ doc_date: "2026-02-30" })])).toThrow(/doc_date/);
    expect(() => parse([file({ pages: 0 })])).toThrow(/pages/);
    expect(() => parse([file({ chapters: [{ key: "limits", title: "Όρια", order: 0, from: 3, to: 9 }] })])).toThrow(
      /to/,
    );
  });

  it("rejects exercise lists that can't be right", () => {
    const section = (overrides: Record<string, unknown>) => [
      { section: "1.4", title: "Μονοτονία", page: 2, exercises: [[25, 3]], ...overrides },
    ];
    expect(() => parse([file({ exercises: section({ section: "1.4." }) })])).toThrow(/section/);
    expect(() => parse([file({ exercises: section({ section: "B1.2" }) })])).toThrow(/section/);
    for (const ok of ["Β1.2", "1.Γ", "1.Α"]) {
      expect(parse([file({ exercises: section({ section: ok }) })]).files[0].exercises?.[0].section).toBe(ok);
    }
    expect(() => parse([file({ exercises: section({ section: "1.ΓΔ" }) })])).toThrow(/section/);
    expect(() => parse([file({ exercises: section({ exercises: [[25, 3], [25, 4]] }) })])).toThrow(/1\.4\.25 sent twice/);
    expect(() => parse([file({ exercises: section({ exercises: [[25, 9]] }) })])).toThrow(/exercises\[0\]\[1\]/);
    expect(() => parse([file({ exercises: section({ exercises: [] }) })])).toThrow(/1 to/);
    expect(() => parse([file({ exercises: [...section({}), ...section({})] })])).toThrow(/1\.4 sent twice/);
    expect(parse([file({ exercises: section({ title: null }) })]).files[0].exercises).toEqual(section({ title: null }));
  });

  it("rejects names that aren't slugs, so object keys stay plain", () => {
    expect(() => parse([file({ name: "../etc" })])).toThrow(/name/);
    expect(() => parse([file({ subject_key: "Math" })])).toThrow(/subject_key/);
  });
});

describe("fileState", () => {
  it("compares chapters field by field, whatever order jsonb keeps their keys in", () => {
    const f = parseSyncRequest({ action: "plan", files: [file()] }).files[0];
    const row = rowFor();
    row.chapters = [{ to: 4, key: "limits", from: 1, order: 3, title: "Όρια" }];
    expect(fileState(f, row)).toBe("unchanged");
  });
});
