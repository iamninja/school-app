import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireCompanionTeacher } from "@/app/teacher-app/session";
import TeacherAppLibraryPage from "@/app/teacher-app/library/page";

vi.mock("@/app/teacher-app/session", () => ({ requireCompanionTeacher: vi.fn() }));
vi.mock("@/components/teacher-library", () => ({ TeacherLibrary: () => null }));

/** Records the filters the page puts on its classes query. */
function fakeClient(names: string[]) {
  const calls: unknown[][] = [];
  const q = {
    select: (...a: unknown[]) => (calls.push(["select", ...a]), q),
    eq: (...a: unknown[]) => (calls.push(["eq", ...a]), q),
    is: (...a: unknown[]) => (calls.push(["is", ...a]), q),
    order: async (...a: unknown[]) => (calls.push(["order", ...a]), { data: names.map((name) => ({ name })), error: null }),
  };
  const supabase = { from: vi.fn((table: string) => (calls.push(["from", table]), q)) };
  vi.mocked(requireCompanionTeacher).mockResolvedValue({ supabase, teacherId: "teacher-1" } as never);
  return calls;
}

beforeEach(() => vi.clearAllMocks());

describe("the teacher app's Library tab", () => {
  it("checks the teacher first, as every companion page does", async () => {
    vi.mocked(requireCompanionTeacher).mockRejectedValue(new Error("redirect:/auth/teacher-login"));
    await expect(TeacherAppLibraryPage()).rejects.toThrow("redirect:/auth/teacher-login");
  });

  it("shows the library without the bulk bar, warning about the teacher's active classes without a grade", async () => {
    const calls = fakeClient(["Extra 1", "ΣΤ Δημοτικού"]);
    const page = await TeacherAppLibraryPage();
    expect(calls).toEqual([
      ["from", "classes"],
      ["select", "name"],
      ["eq", "teacher_id", "teacher-1"],
      ["is", "archived_at", null],
      ["is", "grade", null],
      ["order", "name", { ascending: true }],
    ]);
    const library = (page.props as { children: React.ReactElement[] }).children[1];
    expect(library.props).toEqual({ classesWithoutGrade: ["Extra 1", "ΣΤ Δημοτικού"], bulk: false });
  });
});
