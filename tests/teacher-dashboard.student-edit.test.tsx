/// <reference types="vitest/globals" />
import type { ComponentProps } from "react";

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { toast } from "sonner";

import { TeacherDashboard } from "@/components/teacher-dashboard";
import * as actions from "@/app/protected/teacher/actions";
import { ExpectedError } from "@/lib/expected-error";

vi.mock("@/app/protected/teacher/actions", () => ({
  archiveClassAction: vi.fn(),
  createClassAction: vi.fn(),
  createStudentAction: vi.fn(),
  enrollStudentInClassAction: vi.fn(),
  getAttendanceAction: vi.fn().mockResolvedValue([]),
  resetParentAccountAction: vi.fn(),
  resetStudentAccountAction: vi.fn(),
  restoreClassAction: vi.fn(),
  restoreStudentAction: vi.fn(),
  setAttendanceAction: vi
    .fn()
    .mockResolvedValue({ studentId: "", status: "", chargedAmount: null }),
  setScheduleSlotAction: vi.fn(),
  unenrollStudentFromClassAction: vi.fn(),
  updateClassAction: vi.fn(),
  updateStudentAction: vi.fn(),
  withdrawStudentAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe("TeacherDashboard student detail - edit", () => {
  const baseProps = {
    initialClasses: [
      { id: "class-1", name: "Algebra II", hoursPerWeek: 3, archivedAt: null },
      { id: "class-2", name: "Geometry", hoursPerWeek: 2, archivedAt: null },
      {
        id: "class-3",
        name: "Old Trigonometry",
        hoursPerWeek: 2,
        archivedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    initialSlots: [],
    initialStudents: [
      {
        id: "student-1",
        firstName: "Maya",
        lastName: "Carter",
        gradeLevel: "10",
        email: "maya@example.com",
        hasAccount: true,
        familyId: "family-1",
        parentFirstName: "Jordan",
        parentLastName: "Carter",
        parentName: "Jordan Carter",
        parentEmail: "parent@example.com",
        parentPhone: "(555) 123-4567",
        parentHasAccount: true,
        tuitionAmount: "420",
        assignedClassIds: ["class-1", "class-3"],
      },
      {
        id: "student-2",
        firstName: "Emma",
        lastName: "Carter",
        gradeLevel: "7",
        email: "emma@example.com",
        familyId: "family-1",
        parentFirstName: "Jordan",
        parentLastName: "Carter",
        parentName: "Jordan Carter",
        parentEmail: "parent@example.com",
        parentPhone: "(555) 123-4567",
        parentHasAccount: true,
        tuitionAmount: "400",
        assignedClassIds: [],
      },
    ],
    initialFamilies: [
      {
        id: "family-1",
        parentNames: ["Jordan Carter"],
        parentEmails: ["parent@example.com"],
        studentNames: ["Maya Carter", "Emma Carter"],
      },
    ],
    initialAttendance: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function openMayaDetail(
    user: ReturnType<typeof userEvent.setup>,
    props: ComponentProps<typeof TeacherDashboard> = baseProps,
  ) {
    render(<TeacherDashboard {...props} />);
    await user.click(screen.getByRole("tab", { name: /students/i }));
    await user.click(screen.getByText(/maya carter/i));
    expect(
      screen.getByRole("button", { name: /back to students/i }),
    ).toBeInTheDocument();
  }

  it("hides archived assigned classes behind a toggle, showing only active ones by default", async () => {
    const user = userEvent.setup();

    await openMayaDetail(user);

    expect(screen.getByText("Algebra II")).toBeInTheDocument();
    expect(screen.queryByText("Old Trigonometry")).not.toBeInTheDocument();

    const archivedToggle = screen.getByRole("button", {
      name: /\+1 archived/i,
    });
    await user.click(archivedToggle);

    expect(screen.getByText("Old Trigonometry")).toBeInTheDocument();
  });

  it("does not save when a required field is cleared", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    const toastError = vi.mocked(toast.error);

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    const firstNameInput = within(dialog).getByLabelText(/^first name/i);
    await user.clear(firstNameInput);

    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    expect(toastError).toHaveBeenCalledWith(
      "Please fill in all required fields",
      expect.objectContaining({
        description: expect.stringContaining("First name"),
      }),
    );
    expect(updateStudentAction).not.toHaveBeenCalled();
    // The dialog should still be open with the invalid state, not silently
    // closed.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("flags a parent saved without a surname and still lets the student be edited", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      ...baseProps.initialStudents[0],
      phone: "",
      parentFirstName: "Jordan",
      parentLastName: "",
      parentName: "Jordan",
      parentTwoFirstName: "",
      parentTwoLastName: "",
      parentTwoName: "",
      parentTwoEmail: "",
      parentTwoPhone: "",
      familyAddress: "",
      familyStructuredAddress: null,
      billingWarning: null,
    });
    render(
      <TeacherDashboard
        {...baseProps}
        initialStudents={baseProps.initialStudents.map((student) => ({
          ...student,
          parentLastName: "",
          parentName: "Jordan",
        }))}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /students/i }));
    expect(screen.getAllByText(/surname missing/i).length).toBeGreaterThan(0);

    await user.click(screen.getByText(/maya carter/i));
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({ parentFirstName: "Jordan", parentLastName: "" }),
      );
    });
  });

  it("won't save a second parent with only half a name", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    const toastError = vi.mocked(toast.error);

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /add second parent/i }),
    );
    await user.type(within(dialog).getAllByLabelText(/^first name/i)[1], "Jamie");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    expect(toastError).toHaveBeenCalledWith(
      "Please fill in all required fields",
      expect.objectContaining({
        description: expect.stringContaining("Second parent's full name"),
      }),
    );
    expect(updateStudentAction).not.toHaveBeenCalled();
  });

  it("surfaces a failed update as a toast error and keeps the dialog open", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    const toastError = vi.mocked(toast.error);
    updateStudentAction.mockRejectedValue(
      new ExpectedError(
        "This parent email is already registered to another family.",
      ),
    );

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "This parent email is already registered to another family.",
      );
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("edits a student's own details and updates the detail view", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      id: "student-1",
      familyId: "family-1",
      firstName: "Maya",
      lastName: "Carterson",
      gradeLevel: "10",
      email: "maya@example.com",
      phone: "",
      parentFirstName: "Jordan",
      parentLastName: "Carter",
      parentName: "Jordan Carter",
      parentEmail: "parent@example.com",
      parentPhone: "(555) 123-4567",
      parentTwoFirstName: "",
      parentTwoLastName: "",
      parentTwoName: "",
      parentTwoEmail: "",
      parentTwoPhone: "",
      tuitionAmount: "500",
      familyAddress: "",
      familyStructuredAddress: null,
      billingWarning: null,
    });

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    const lastNameInput = within(dialog).getByLabelText(/^last name/i);
    await user.clear(lastNameInput);
    await user.type(lastNameInput, "Carterson");

    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({
          studentId: "student-1",
          lastName: "Carterson",
        }),
      );
    });

    expect(await screen.findByText(/maya carterson/i)).toBeInTheDocument();
  });

  const savedAddress = { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" };
  const updatedMaya = {
    id: "student-1",
    familyId: "family-1",
    firstName: "Maya",
    lastName: "Carter",
    gradeLevel: "10",
    email: "maya@example.com",
    phone: "",
    parentFirstName: "Jordan",
    parentLastName: "Carter",
    parentName: "Jordan Carter",
    parentEmail: "parent@example.com",
    parentPhone: "(555) 123-4567",
    parentTwoFirstName: "",
    parentTwoLastName: "",
    parentTwoName: "",
    parentTwoEmail: "",
    parentTwoPhone: "",
    tuitionAmount: "500",
    billingWarning: null,
  };

  it("edits the family's address, the one printed on receipts", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      ...updatedMaya,
      familyAddress: "Ερμού 1, 105 63 Αθήνα",
      familyStructuredAddress: savedAddress,
    });

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^street$/i), "Ερμού");
    await user.type(within(dialog).getByLabelText(/^no\.$/i), "1");
    await user.type(within(dialog).getByLabelText(/postal code/i), "105 63");
    await user.type(within(dialog).getByLabelText(/city/i), "Αθήνα");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({
          familyAddress: { street: "Ερμού", number: "1", postalCode: "105 63", city: "Αθήνα" },
        }),
      );
    });

    // Reopening the form shows the saved address.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    const reopened = screen.getByRole("dialog");
    expect(within(reopened).getByLabelText(/^street$/i)).toHaveValue("Ερμού");
    expect(within(reopened).getByLabelText(/postal code/i)).toHaveValue("10563");
  });

  it("leaves the family's address alone when it wasn't touched", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      ...updatedMaya,
      familyAddress: undefined,
      familyStructuredAddress: undefined,
    });

    await openMayaDetail(user, {
      ...baseProps,
      initialFamilies: [
        { ...baseProps.initialFamilies[0], address: "Ερμού 1, 105 63 Αθήνα", structuredAddress: savedAddress },
      ],
    });
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({ familyAddress: undefined }),
      );
    });
  });

  it("pre-fills an old one-line address split into fields, saved only once confirmed", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      ...updatedMaya,
      familyAddress: "Ερμού 1, 105 63 Αθήνα",
      familyStructuredAddress: savedAddress,
    });
    const legacyProps = {
      ...baseProps,
      initialFamilies: [
        {
          ...baseProps.initialFamilies[0],
          address: "Ερμού 1, 10563 Αθήνα",
          structuredAddress: null,
          addressLegacy: "Ερμού 1, 10563 Αθήνα",
        },
      ],
    };

    await openMayaDetail(user, legacyProps);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(/^street$/i)).toHaveValue("Ερμού");
    expect(within(dialog).getByLabelText(/^no\.$/i)).toHaveValue("1");
    expect(within(dialog).getByLabelText(/postal code/i)).toHaveValue("10563");
    expect(within(dialog).getByLabelText(/city/i)).toHaveValue("Αθήνα");
    expect(within(dialog).getByText(/split from the old address/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /looks right/i }));
    expect(within(dialog).queryByText(/split from the old address/i)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({ familyAddress: savedAddress }),
      );
    });
  });

  it("edits a student's own phone number", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      id: "student-1",
      familyId: "family-1",
      firstName: "Maya",
      lastName: "Carter",
      gradeLevel: "10",
      email: "maya@example.com",
      phone: "(555) 987-6543",
      parentFirstName: "Jordan",
      parentLastName: "Carter",
      parentName: "Jordan Carter",
      parentEmail: "parent@example.com",
      parentPhone: "(555) 123-4567",
      parentTwoFirstName: "",
      parentTwoLastName: "",
      parentTwoName: "",
      parentTwoEmail: "",
      parentTwoPhone: "",
      tuitionAmount: "420",
      familyAddress: "",
      familyStructuredAddress: null,
      billingWarning: null,
    });

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(/^phone/i),
      "(555) 987-6543",
    );

    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({
          studentId: "student-1",
          phone: "(555) 987-6543",
        }),
      );
    });
  });

  it("adds a second parent and tuition details via the edit dialog", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      id: "student-1",
      familyId: "family-1",
      firstName: "Maya",
      lastName: "Carter",
      gradeLevel: "10",
      email: "maya@example.com",
      phone: "",
      parentFirstName: "Jordan",
      parentLastName: "Carter",
      parentName: "Jordan Carter",
      parentEmail: "parent@example.com",
      parentPhone: "(555) 123-4567",
      parentTwoFirstName: "Jamie",
      parentTwoLastName: "Carter",
      parentTwoName: "Jamie Carter",
      parentTwoEmail: "jamie@example.com",
      parentTwoPhone: "(555) 999-1111",
      tuitionAmount: "450",
      familyAddress: "",
      familyStructuredAddress: null,
      billingWarning: null,
    });

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    // Only the student's own "First name" until the second parent is added.
    expect(within(dialog).getAllByLabelText(/^first name/i)).toHaveLength(1);

    await user.click(
      within(dialog).getByRole("button", { name: /add second parent/i }),
    );
    // Same bare labels as the student's own name fields; the second parent's
    // render after them.
    const firstNameInputs = within(dialog).getAllByLabelText(/^first name/i);
    const lastNameInputs = within(dialog).getAllByLabelText(/^last name/i);
    expect(firstNameInputs).toHaveLength(2);
    await user.type(firstNameInputs[1], "Jamie");
    await user.type(lastNameInputs[1], "Carter");
    // "Email" is ambiguous - the student's own email field uses the same
    // bare label as the second parent's. The second parent's fields render
    // after it in the form, so it's the second match.
    const emailInputs = within(dialog).getAllByLabelText(/^email$/i);
    await user.type(emailInputs[emailInputs.length - 1], "jamie@example.com");
    await user.type(
      within(dialog).getByLabelText(/^phone$/i),
      "(555) 999-1111",
    );

    const tuitionAmountInput = within(dialog).getByLabelText(/monthly tuition/i);
    await user.clear(tuitionAmountInput);
    await user.type(tuitionAmountInput, "450");

    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalledWith(
        expect.objectContaining({
          studentId: "student-1",
          parentTwoFirstName: "Jamie",
          parentTwoLastName: "Carter",
          parentTwoEmail: "jamie@example.com",
          parentTwoPhone: "(555) 999-1111",
          tuitionAmount: "450",
        }),
      );
    });
  });

  it("shows a shared-parent note for a sibling family and syncs the sibling's cached info", async () => {
    const user = userEvent.setup();
    const updateStudentAction = vi.mocked(actions.updateStudentAction);
    updateStudentAction.mockResolvedValue({
      id: "student-1",
      familyId: "family-1",
      firstName: "Maya",
      lastName: "Carter",
      gradeLevel: "10",
      email: "maya@example.com",
      phone: "",
      parentFirstName: "Jordan",
      parentLastName: "Carter-Smith",
      parentName: "Jordan Carter-Smith",
      parentEmail: "parent@example.com",
      parentPhone: "(555) 123-4567",
      parentTwoFirstName: "",
      parentTwoLastName: "",
      parentTwoName: "",
      parentTwoEmail: "",
      parentTwoPhone: "",
      tuitionAmount: "420",
      familyAddress: "",
      familyStructuredAddress: null,
      billingWarning: null,
    });

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /^\s*edit\s*$/i }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/shared with 1 other sibling/i),
    ).toBeInTheDocument();

    const parentLastNameInput = within(dialog).getByLabelText(/parent last name/i);
    await user.clear(parentLastNameInput);
    await user.type(parentLastNameInput, "Carter-Smith");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updateStudentAction).toHaveBeenCalled();
    });

    // Back to the list, then into Emma's detail - her cached parent info
    // should already reflect the edit made from Maya's view, with no reload.
    await user.click(screen.getByRole("button", { name: /back to students/i }));
    await user.click(screen.getByText(/emma carter/i));

    expect(await screen.findByText(/jordan carter-smith/i)).toBeInTheDocument();
  });

  it("manages class enrollment from the student detail view", async () => {
    const user = userEvent.setup();
    const enrollStudentInClassAction = vi.mocked(
      actions.enrollStudentInClassAction,
    );
    const unenrollStudentFromClassAction = vi.mocked(
      actions.unenrollStudentFromClassAction,
    );
    enrollStudentInClassAction.mockResolvedValue({ billingWarning: null });
    unenrollStudentFromClassAction.mockResolvedValue(undefined);

    await openMayaDetail(user);
    await user.click(screen.getByRole("button", { name: /manage classes/i }));

    const dialog = screen.getByRole("dialog");
    const algebraCheckbox = within(dialog).getByRole("checkbox", {
      name: "Algebra II",
    });
    const geometryCheckbox = within(dialog).getByRole("checkbox", {
      name: "Geometry",
    });
    expect(algebraCheckbox).toBeChecked();
    expect(geometryCheckbox).not.toBeChecked();

    await user.click(geometryCheckbox);
    await waitFor(() => {
      expect(enrollStudentInClassAction).toHaveBeenCalledWith(
        "student-1",
        "class-2",
      );
    });

    await user.click(algebraCheckbox);
    await waitFor(() => {
      expect(unenrollStudentFromClassAction).toHaveBeenCalledWith(
        "student-1",
        "class-1",
      );
    });
  });

  it("falls back to the snapshotted class name for a deleted class's attendance record", async () => {
    const user = userEvent.setup();

    render(
      <TeacherDashboard
        {...baseProps}
        initialAttendance={[
          {
            studentId: "student-1",
            classId: null,
            className: "Old Chemistry",
            attendanceDate: "2026-01-05",
            status: "present",
          },
        ]}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /students/i }));
    await user.click(screen.getByText(/maya carter/i));

    expect(screen.getByText("Old Chemistry")).toBeInTheDocument();
  });

  it("prefers the live class name over the snapshot when the class still exists", async () => {
    const user = userEvent.setup();

    render(
      <TeacherDashboard
        {...baseProps}
        initialAttendance={[
          {
            studentId: "student-1",
            classId: "class-1",
            className: "stale snapshot, should be ignored",
            attendanceDate: "2026-01-05",
            status: "present",
          },
        ]}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /students/i }));
    await user.click(screen.getByText(/maya carter/i));

    // "Attendance" also matches the sidebar tab label - find the panel
    // heading specifically (the one with a .rounded-lg card ancestor).
    const attendancePanel = screen
      .getAllByText("Attendance")
      .map((el) => el.closest(".rounded-lg"))
      .find((el): el is HTMLElement => el !== null) as HTMLElement;
    expect(within(attendancePanel).getByText("Algebra II")).toBeInTheDocument();
    expect(
      screen.queryByText("stale snapshot, should be ignored"),
    ).not.toBeInTheDocument();
  });

  it("resets a student's account after confirming, and does nothing if cancelled", async () => {
    const user = userEvent.setup();
    const resetStudentAccountAction = vi.mocked(
      actions.resetStudentAccountAction,
    );
    resetStudentAccountAction.mockResolvedValue({ id: "student-1" });
    const confirmSpy = vi.spyOn(window, "confirm");

    await openMayaDetail(user);

    const resetButton = screen.getByRole("button", {
      name: /reset maya carter's account/i,
    });

    confirmSpy.mockReturnValueOnce(false);
    await user.click(resetButton);
    expect(resetStudentAccountAction).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    await user.click(resetButton);
    await waitFor(() => {
      expect(resetStudentAccountAction).toHaveBeenCalledWith("student-1");
    });

    // The button disappears once hasAccount flips to false locally.
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /reset maya carter's account/i }),
      ).not.toBeInTheDocument();
    });

    confirmSpy.mockRestore();
  });

  it("resets a parent's account and clears it for every sibling sharing that login", async () => {
    const user = userEvent.setup();
    const resetParentAccountAction = vi.mocked(
      actions.resetParentAccountAction,
    );
    resetParentAccountAction.mockResolvedValue({
      familyId: "family-1",
      parentSlot: "primary",
    });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

    await openMayaDetail(user);
    await user.click(
      screen.getByRole("button", { name: /reset jordan carter's account/i }),
    );

    await waitFor(() => {
      expect(resetParentAccountAction).toHaveBeenCalledWith({
        studentId: "student-1",
        parentSlot: "primary",
      });
    });

    // Emma shares the same family - her cached parent-account flag should
    // clear too, not just Maya's, even though only Maya's detail was open.
    await user.click(screen.getByRole("button", { name: /back to students/i }));
    await user.click(screen.getByText(/emma carter/i));
    expect(
      screen.queryByRole("button", { name: /reset jordan carter's account/i }),
    ).not.toBeInTheDocument();

    confirmSpy.mockRestore();
  });
});
