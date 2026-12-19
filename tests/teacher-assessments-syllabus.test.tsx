/// <reference types="vitest/globals" />

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { TeacherAssessments } from "@/components/teacher-assessments";
import * as actions from "@/app/protected/teacher/assessments-actions";
import type { SyllabusBook } from "@/lib/assessments/syllabus";

vi.mock("@/app/protected/teacher/assessments-actions", () => ({
  loadSyllabusBooksAction: vi.fn(),
  createAssessmentAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const BOOKS: SyllabusBook[] = [
  {
    id: "book",
    title: "Μαθηματικά Γ΄ Γυμνασίου",
    subjectPrefix: null,
    chapters: [
      {
        key: "eq",
        title: "Εξισώσεις",
        from: 10,
        sections: [
          { section: "3.1", label: "3.1", title: "Η εξίσωση αx+β=0", page: 12 },
          { section: "3.2", label: "3.2", title: "Εξισώσεις 2ου βαθμού", page: 20 },
        ],
      },
      {
        key: "ineq",
        title: "Ανισώσεις",
        from: 31,
        sections: [{ section: "4.1", label: "4.1", title: "Ανισώσεις 1ου βαθμού", page: 33 }],
      },
    ],
    looseSections: [],
  },
];

function renderTab() {
  return render(
    <TeacherAssessments
      classes={[{ id: "c9", name: "Γ Γυμνασίου τμήμα", grade: "gym_c" }]}
      students={[]}
      assessments={[]}
      assessmentAssignments={[]}
      onAssessmentsChange={vi.fn()}
      onAssessmentAssignmentsChange={vi.fn()}
      selectedAssessmentId={null}
      onSelectedAssessmentIdChange={vi.fn()}
    />,
  );
}

describe("Assessment ύλη from the books", () => {
  beforeEach(() => {
    vi.mocked(actions.loadSyllabusBooksAction).mockReset().mockResolvedValue(BOOKS);
    vi.mocked(actions.createAssessmentAction).mockReset().mockResolvedValue({
      assessment: { id: "new", title: "Τεστ" } as never,
      assignments: [],
    });
  });

  it("writes the picked chapters and sections into the description and saves them", async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole("button", { name: /New assessment/ }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), "Τεστ");
    const classOption = within(dialog).getByRole("option", { name: "Γ Γυμνασίου τμήμα" });
    await user.selectOptions(classOption.closest("select")!, "c9");

    // The class's grade decides which books load.
    await user.click(await within(dialog).findByRole("button", { name: "Pick ύλη from the books" }));
    expect(actions.loadSyllabusBooksAction).toHaveBeenCalledWith("gym_c");

    await user.click(within(dialog).getByLabelText("Κεφ. Εξισώσεις"));
    // A whole chapter covers its sections.
    expect(within(dialog).getByLabelText("3.1 Η εξίσωση αx+β=0")).toBeDisabled();
    await user.click(within(dialog).getByLabelText("4.1 Ανισώσεις 1ου βαθμού"));
    await user.click(within(dialog).getByRole("button", { name: "Add to ύλη" }));

    expect(within(dialog).getByLabelText(/Description/)).toHaveValue(
      "Κεφ. Εξισώσεις (3.1–3.2), 4.1 Ανισώσεις 1ου βαθμού",
    );
    const chips = within(dialog).getByRole("list", { name: "Ύλη from the books" });
    expect(within(chips).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Κεφ. Εξισώσεις×",
      "§4.1×",
    ]);

    // Removing a chip drops its link, not the text.
    await user.click(within(dialog).getByRole("button", { name: "Remove §4.1" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(actions.createAssessmentAction).toHaveBeenCalled());
    expect(vi.mocked(actions.createAssessmentAction).mock.calls[0][0]).toMatchObject({
      classId: "c9",
      description: "Κεφ. Εξισώσεις (3.1–3.2), 4.1 Ανισώσεις 1ου βαθμού",
      syllabus: [{ fileId: "book", kind: "chapter", key: "eq" }],
    });
  });

  it("offers no picker when the grade has no books", async () => {
    vi.mocked(actions.loadSyllabusBooksAction).mockResolvedValue([]);
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole("button", { name: /New assessment/ }));
    const dialog = screen.getByRole("dialog");
    const classOption = within(dialog).getByRole("option", { name: "Γ Γυμνασίου τμήμα" });
    await user.selectOptions(classOption.closest("select")!, "c9");
    await waitFor(() => expect(actions.loadSyllabusBooksAction).toHaveBeenCalled());
    expect(within(dialog).queryByRole("button", { name: "Pick ύλη from the books" })).not.toBeInTheDocument();
  });
});
