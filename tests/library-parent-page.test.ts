import { beforeEach, describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ParentLibraryPage from "@/app/parent-dashboard/library/page";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock("@/components/portal-library", () => ({ PortalLibrary: () => null }));

/** The signed-in user's own client: it answers what row-level security would let them read. */
function fakeClient({ user = true, parent = true, rows = [] as Record<string, unknown>[] } = {}) {
  const tables: string[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: user ? { id: "parent-user" } : null } }) },
    from: vi.fn((table: string) => {
      tables.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: parent ? { id: "parent-1" } : null, error: null }),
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

describe("the parent library page", () => {
  it("sends a signed-out visitor to the parent login", async () => {
    fakeClient({ user: false });
    await expect(ParentLibraryPage()).rejects.toThrow("redirect:/auth/parent-login");
  });

  it("sends a signed-in user who isn't a parent (the teacher, a student) to the parent login", async () => {
    const tables = fakeClient({ parent: false });
    await expect(ParentLibraryPage()).rejects.toThrow("redirect:/auth/parent-login");
    expect(tables).not.toContain("library_files");
  });

  it("lists the files with the parent's own client, so row-level security picks them", async () => {
    const tables = fakeClient({ rows: [{ id: "f1", release_on: "2026-12-01", thumb_key: null }] });
    const page = await ParentLibraryPage();
    expect(redirect).not.toHaveBeenCalled();
    expect(tables).toEqual(["family_parents", "library_files"]);
    const props = page.props as { role: string; files: { id: string }[]; today: string };
    expect(props.role).toBe("parent");
    expect(props.files.map((f) => f.id)).toEqual(["f1"]);
    expect(props.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
