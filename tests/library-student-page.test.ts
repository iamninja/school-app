import { beforeEach, describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import StudentLibraryPage from "@/app/student-dashboard/library/page";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock("@/components/student-library", () => ({ StudentLibrary: () => null }));

/** The signed-in user's own client: it answers what row-level security would let them read. */
function fakeClient({ user = true, student = true, rows = [] as Record<string, unknown>[] } = {}) {
  const tables: string[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: user ? { id: "student-user" } : null } }) },
    from: vi.fn((table: string) => {
      tables.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: student ? { id: "student-1" } : null, error: null }),
        range: async () => ({ data: rows, error: null }),
      };
      return q;
    }),
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return tables;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("R2_BUCKET", "");
});

describe("the student library page", () => {
  it("sends a signed-out visitor to the student login", async () => {
    fakeClient({ user: false });
    await expect(StudentLibraryPage()).rejects.toThrow("redirect:/auth/student-login");
  });

  it("sends a signed-in user who isn't a student (the teacher, a parent) to the student login", async () => {
    const tables = fakeClient({ student: false });
    await expect(StudentLibraryPage()).rejects.toThrow("redirect:/auth/student-login");
    expect(tables).not.toContain("library_files");
  });

  it("lists the files with the student's own client, so row-level security picks them", async () => {
    const tables = fakeClient({ rows: [{ id: "f1", release_on: "2026-12-01", thumb_key: null }] });
    const page = await StudentLibraryPage();
    expect(redirect).not.toHaveBeenCalled();
    expect(tables).toEqual(["students", "library_files"]);
    const props = page.props as { files: { id: string }[]; today: string };
    expect(props.files.map((f) => f.id)).toEqual(["f1"]);
    expect(props.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
