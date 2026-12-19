/// <reference types="vitest/globals" />

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { TeacherDashboard } from "@/components/teacher-dashboard";
import * as homeworkActions from "@/app/protected/teacher/homework-actions";

vi.mock("@/app/protected/teacher/actions", () => ({
  archiveClassAction: vi.fn(),
  createClassAction: vi.fn(),
  createStudentAction: vi.fn(),
  deleteClassAction: vi.fn(),
  enrollStudentInClassAction: vi.fn(),
  getAttendanceAction: vi.fn().mockResolvedValue([]),
  restoreClassAction: vi.fn(),
  restoreStudentAction: vi.fn(),
  setAttendanceAction: vi
    .fn()
    .mockResolvedValue({ studentId: "", status: "", chargedAmount: null }),
  setScheduleSlotAction: vi.fn(),
  unenrollStudentFromClassAction: vi.fn(),
  updateClassAction: vi.fn(),
  withdrawStudentAction: vi.fn(),
}));

vi.mock("@/app/protected/teacher/quiz-actions", () => ({
  createQuizAction: vi.fn(),
  assignQuizToClassAction: vi.fn(),
  unassignQuizFromClassAction: vi.fn(),
  setQuizAssignmentShuffleAction: vi.fn(),
  setQuizAssignmentMaxAttemptsAction: vi.fn(),
  getQuizForEditingAction: vi.fn(),
  updateQuizAction: vi.fn(),
  duplicateQuizAction: vi.fn(),
  deleteQuizAction: vi.fn(),
  getQuizResultsAction: vi.fn(),
  getStudentQuizAttemptAction: vi.fn(),
  getQuizQuestionBreakdownAction: vi.fn(),
  getClassPendingGradingAction: vi.fn().mockResolvedValue([]),
  gradeShortAnswerAction: vi.fn(),
  regradeShortAnswerWithAiAction: vi.fn(),
  setAnswerCommentAction: vi.fn(),
}));

vi.mock("@/app/protected/teacher/homework-actions", () => ({
  createHomeworkAction: vi.fn(),
  deleteHomeworkAction: vi.fn(),
  loadHomeworkBooksAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

/**
 * The desktop's "Add homework" dialog picks exercises from the class's
 * books, like the companion app (docs/homework-exercises-plan.md).
 */
describe("TeacherDashboard class detail - homework exercise picker", () => {
  const props = {
    initialClasses: [{ id: "class-1", name: "Algebra II", hoursPerWeek: 3, archivedAt: null }],
    initialSlots: [],
    initialStudents: [],
    initialAttendance: [],
  };
  const BOOK = {
    id: "book-1",
    title: "Άλγεβρα Α΄ Λυκείου",
    subjectPrefix: null,
    sections: [
      { section: "3.1", label: "3.1", title: "Εξισώσεις 1ου βαθμού", numbers: [1, 2, 3, 4, 5] },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    render(<TeacherDashboard {...props} />);
    await user.click(screen.getByRole("tab", { name: /classes/i }));
    await user.click(screen.getByText("Algebra II"));
    await user.click(screen.getByRole("button", { name: "Add homework" }));
    return screen.getByRole("dialog");
  }

  it("writes picked exercises into the note and sends them with the homework", async () => {
    const user = userEvent.setup();
    vi.mocked(homeworkActions.loadHomeworkBooksAction).mockResolvedValue([BOOK] as never);
    vi.mocked(homeworkActions.createHomeworkAction).mockResolvedValue({
      id: "hw-1",
      classId: "class-1",
      className: "Algebra II",
      note: "3.1.2–4",
      dueDate: null,
      createdAt: "2026-12-19T10:00:00Z",
    } as never);

    const dialog = await openDialog(user);
    expect(homeworkActions.loadHomeworkBooksAction).toHaveBeenCalledWith("class-1");
    await user.click(await within(dialog).findByRole("button", { name: /pick exercises/i }));
    await user.selectOptions(within(dialog).getByLabelText("Section"), "3.1");
    for (const n of [2, 3, 4]) {
      await user.click(within(dialog).getByRole("button", { name: `3.1.${n}` }));
    }
    await user.click(within(dialog).getByRole("button", { name: "Add 3 exercises" }));
    expect(within(dialog).getByLabelText("Note")).toHaveValue("3.1.2–4");

    await user.click(within(dialog).getByRole("button", { name: "Add homework" }));
    await waitFor(() =>
      expect(homeworkActions.createHomeworkAction).toHaveBeenCalledWith(
        expect.objectContaining({
          classId: "class-1",
          note: "3.1.2–4",
          exercises: [2, 3, 4].map((n) => ({ fileId: "book-1", section: "3.1", n })),
        }),
      ),
    );
  });

  it("keeps the plain note when the class has no books", async () => {
    const user = userEvent.setup();
    vi.mocked(homeworkActions.loadHomeworkBooksAction).mockResolvedValue([]);

    const dialog = await openDialog(user);
    await waitFor(() => expect(homeworkActions.loadHomeworkBooksAction).toHaveBeenCalled());
    expect(within(dialog).queryByRole("button", { name: /pick exercises/i })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Note")).toBeInTheDocument();
  });
});
