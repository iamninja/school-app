import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import {
  archiveClassAction,
  createClassAction,
  createStudentAction,
  deleteClassAction,
  enrollStudentInClassAction,
  getAttendanceAction,
  resetParentAccountAction,
  resetStudentAccountAction,
  restoreClassAction,
  restoreStudentAction,
  setAttendanceAction,
  setScheduleSlotAction,
  setScheduleSlotStudentsAction,
  unenrollStudentFromClassAction,
  updateClassAction,
  updateStudentAction,
  withdrawStudentAction,
} from "@/app/protected/teacher/actions";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/auth/require-teacher", () => ({
  requireTeacher: vi.fn(),
}));

const baseNewFamilyInput = {
  familyMode: "new" as const,
  firstName: "Maya",
  lastName: "Carter",
  gradeLevel: "10",
  email: "maya@example.com",
  parentFirstName: "Jordan",
  parentLastName: "Carter",
  parentEmail: "parent@example.com",
  parentPhone: "(555) 123-4567",
  tuitionAmount: "420",
  assignedClassIds: [] as string[],
};

describe("teacher actions - createStudentAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("creates a new family and returns the composed student", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        families: { data: { id: "family-1" }, error: null },
        students: { data: { id: "student-1" }, error: null },
        family_parents: { data: null, error: null },
      }) as never,
    );

    const result = await createStudentAction(baseNewFamilyInput);

    expect(result.id).toBe("student-1");
    expect(result.familyId).toBe("family-1");
    expect(result.parentName).toBe("Jordan Carter");
    expect(result.parentFirstName).toBe("Jordan");
    expect(result.parentLastName).toBe("Carter");
  });

  it("writes first_name/last_name (never the generated name) for new parents", async () => {
    const client = createMockSupabaseClient({
      families: { data: { id: "family-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      family_parents: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createStudentAction({
      ...baseNewFamilyInput,
      parentFirstName: "  Μαρία  Ελένη ",
      parentLastName: " Παπαδοπούλου",
      parentTwoFirstName: "Νίκος",
      parentTwoLastName: "Παπαδόπουλος",
    });

    const parents = client.from.mock.results[client.from.mock.calls.findIndex(([t]) => t === "family_parents")].value;
    const rows = parents.insert.mock.calls[0][0];
    expect(rows).toEqual([
      expect.objectContaining({ first_name: "Μαρία Ελένη", last_name: "Παπαδοπούλου", is_primary: true }),
      expect.objectContaining({ first_name: "Νίκος", last_name: "Παπαδόπουλος", is_primary: false }),
    ]);
    for (const row of rows) expect(row).not.toHaveProperty("name");
  });

  it("rejects a new family whose parent lacks a first or last name, before writing anything", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createStudentAction({ ...baseNewFamilyInput, parentLastName: "  " }),
    ).rejects.toThrow("Enter the parent's first and last name");
    await expect(
      createStudentAction({ ...baseNewFamilyInput, parentTwoFirstName: "Jamie" }),
    ).rejects.toThrow("Enter both the second parent's first and last name");
    expect(client.from).not.toHaveBeenCalled();
  });

  it("stores the household address on a new family", async () => {
    const client = createMockSupabaseClient({
      families: { data: { id: "family-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      family_parents: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await createStudentAction({
      ...baseNewFamilyInput,
      familyAddress: { street: " Ερμού", number: "1 ", postalCode: "105 63", city: "Αθήνα" },
    });

    const families = client.from.mock.results[client.from.mock.calls.findIndex(([t]) => t === "families")].value;
    expect(families.insert).toHaveBeenCalledWith({ teacher_id: expect.any(String), ...{
        address_street: "Ερμού",
        address_number: "1",
        address_postal_code: "10563",
        address_city: "Αθήνα",
        address_legacy: null,
      } });
    expect(result.familyAddress).toBe("Ερμού 1, 105 63 Αθήνα");
    expect(result.familyStructuredAddress).toEqual({
      street: "Ερμού",
      number: "1",
      postalCode: "10563",
      city: "Αθήνα",
    });
  });

  it("refuses a new family's address without a valid ΤΚ", async () => {
    const client = createMockSupabaseClient({
      families: { data: { id: "family-1" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createStudentAction({
        ...baseNewFamilyInput,
        familyAddress: { street: "Ερμού", number: "1", postalCode: "1056", city: "Αθήνα" },
      }),
    ).rejects.toThrow(/5 ψηφία/);
    expect(client.from).not.toHaveBeenCalledWith("families");
  });

  it("looks up an existing family and skips parent fields", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        families: { data: { id: "family-2" }, error: null },
        students: { data: { id: "student-2" }, error: null },
      }) as never,
    );

    const result = await createStudentAction({
      ...baseNewFamilyInput,
      familyMode: "existing",
      familyId: "family-2",
    });

    expect(result.familyId).toBe("family-2");
    expect(result.parentName).toBe("");
  });

  it("throws when the existing family isn't found", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        families: { data: null, error: null },
      }) as never,
    );

    await expect(
      createStudentAction({
        ...baseNewFamilyInput,
        familyMode: "existing",
        familyId: "family-missing",
      }),
    ).rejects.toThrow("Family not found");
  });

  it("surfaces a duplicate parent email as a friendly ExpectedError", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        families: { data: { id: "family-1" }, error: null },
        students: { data: { id: "student-1" }, error: null },
        family_parents: {
          data: null,
          error: { code: "23505", message: "duplicate key value" },
        },
      }) as never,
    );

    await expect(createStudentAction(baseNewFamilyInput)).rejects.toThrow(
      ExpectedError,
    );
    await expect(createStudentAction(baseNewFamilyInput)).rejects.toThrow(
      /Use "Existing family" instead/,
    );
  });

  it("warns when creating a student with tuition set while assigned to a per-lesson class", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        families: { data: { id: "family-1" }, error: null },
        students: [
          { data: { id: "student-1" }, error: null },
          { data: { tuition_amount: 420, withdrawn_at: null }, error: null },
        ],
        family_parents: { data: null, error: null },
        student_class_assignments: {
          data: [
            { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
          ],
          error: null,
        },
      }) as never,
    );

    const result = await createStudentAction({
      ...baseNewFamilyInput,
      tuitionAmount: "420",
      assignedClassIds: ["class-1"],
    });

    expect(result.billingWarning).toMatch(/also billed per lesson in Private tutoring/i);
  });
});

describe("teacher actions - updateStudentAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  const baseUpdateInput = {
    studentId: "student-1",
    firstName: "Maya",
    lastName: "Carter",
    gradeLevel: "10",
    email: "maya@example.com",
    tuitionAmount: "420",
    parentFirstName: "Jordan",
    parentLastName: "Carter",
    parentEmail: "parent@example.com",
    parentPhone: "(555) 123-4567",
  };

  it("saves the family address for every sibling, and clears it when blanked", async () => {
    const client = createMockSupabaseClient({
      students: [
        { data: { id: "student-1", family_id: "family-1" }, error: null },
        { data: null, error: null },
      ],
      families: { data: null, error: null },
      family_parents: [
        { data: [{ id: "parent-1", is_primary: true }], error: null },
        { data: null, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await updateStudentAction({
      ...baseUpdateInput,
      familyAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
    });

    const families = client.from.mock.results[client.from.mock.calls.findIndex(([t]) => t === "families")].value;
    expect(families.update).toHaveBeenCalledWith({
      address_street: "Ερμού",
      address_number: "1",
      address_postal_code: "10563",
      address_city: "Αθήνα",
      address_legacy: null,
    });
    expect(families.eq).toHaveBeenCalledWith("id", "family-1");
    expect(result.familyAddress).toBe("Ερμού 1, 105 63 Αθήνα");

    const blankClient = createMockSupabaseClient({
      students: [
        { data: { id: "student-1", family_id: "family-1" }, error: null },
        { data: null, error: null },
      ],
      families: { data: null, error: null },
      family_parents: [
        { data: [{ id: "parent-1", is_primary: true }], error: null },
        { data: null, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(blankClient as never);
    const blanked = await updateStudentAction({
      ...baseUpdateInput,
      familyAddress: { street: " ", number: "", postalCode: "", city: "" },
    });
    const cleared = blankClient.from.mock.results[blankClient.from.mock.calls.findIndex(([t]) => t === "families")].value;
    expect(cleared.update).toHaveBeenCalledWith({
      address_street: null,
      address_number: null,
      address_postal_code: null,
      address_city: null,
      address_legacy: null,
    });
    expect(blanked.familyAddress).toBe("");
  });

  it("doesn't touch the family address when the caller doesn't send one", async () => {
    const client = createMockSupabaseClient({
      students: [
        { data: { id: "student-1", family_id: "family-1" }, error: null },
        { data: null, error: null },
      ],
      family_parents: [
        { data: [{ id: "parent-1", is_primary: true }], error: null },
        { data: null, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await updateStudentAction(baseUpdateInput);

    expect(client.from).not.toHaveBeenCalledWith("families");
  });

  it("updates the student and both existing parent records", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", family_id: "family-1" }, error: null },
          { data: null, error: null },
        ],
        family_parents: [
          {
            data: [
              { id: "parent-1", is_primary: true },
              { id: "parent-2", is_primary: false },
            ],
            error: null,
          },
          { data: null, error: null },
        ],
      }) as never,
    );

    const result = await updateStudentAction({
      ...baseUpdateInput,
      parentTwoFirstName: "Jamie",
      parentTwoLastName: "Carter",
      parentTwoEmail: "jamie@example.com",
      parentTwoPhone: "(555) 999-1111",
    });

    expect(result.id).toBe("student-1");
    expect(result.familyId).toBe("family-1");
    expect(result.firstName).toBe("Maya");
    expect(result.parentTwoName).toBe("Jamie Carter");
  });

  it("adds a second parent next to an existing one without sending a null id", async () => {
    const client = createMockSupabaseClient({
      students: [
        { data: { id: "student-1", family_id: "family-1" }, error: null },
        { data: null, error: null },
      ],
      family_parents: [
        { data: [{ id: "parent-1", is_primary: true }], error: null },
        { data: null, error: null },
        { data: null, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await updateStudentAction({
      ...baseUpdateInput,
      parentTwoFirstName: "Jamie",
      parentTwoLastName: "Carter",
      parentTwoEmail: "jamie@example.com",
    });

    const parentCalls = client.from.mock.calls
      .map((call, index) => ({ table: call[0], chain: client.from.mock.results[index].value }))
      .filter((call) => call.table === "family_parents");
    // The existing parent is upserted by id; the new one is a plain insert
    // with no id key at all, so the column default fills it in.
    const upserted = parentCalls.flatMap((call) => call.chain.upsert.mock.calls.map((args: unknown[]) => args[0]));
    const inserted = parentCalls.flatMap((call) => call.chain.insert.mock.calls.map((args: unknown[]) => args[0]));
    expect(upserted).toEqual([[expect.objectContaining({ id: "parent-1", is_primary: true })]]);
    expect(inserted).toEqual([[expect.objectContaining({ first_name: "Jamie", last_name: "Carter", is_primary: false })]]);
    expect(inserted[0][0]).not.toHaveProperty("id");
  });

  it("inserts a primary parent row when none existed yet", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", family_id: "family-1" }, error: null },
          { data: null, error: null },
        ],
        family_parents: [
          { data: [], error: null },
          { data: null, error: null },
        ],
      }) as never,
    );

    const result = await updateStudentAction(baseUpdateInput);

    expect(result.parentName).toBe("Jordan Carter");
  });

  it("surfaces a duplicate parent email as a friendly ExpectedError", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", family_id: "family-1" }, error: null },
          { data: null, error: null },
        ],
        family_parents: [
          { data: [], error: null },
          {
            data: null,
            error: { code: "23505", message: "duplicate key value" },
          },
        ],
      }) as never,
    );

    await expect(updateStudentAction(baseUpdateInput)).rejects.toThrow(
      ExpectedError,
    );
  });

  it("throws when the student isn't owned by this teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: null, error: null },
      }) as never,
    );

    await expect(updateStudentAction(baseUpdateInput)).rejects.toThrow(
      "Student not found",
    );
  });

  it("warns when the student's tuition is set while enrolled in a per-lesson class", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", family_id: "family-1" }, error: null },
          { data: null, error: null },
          { data: { tuition_amount: 420, withdrawn_at: null }, error: null },
        ],
        family_parents: [
          { data: [], error: null },
          { data: null, error: null },
        ],
        student_class_assignments: {
          data: [
            { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
          ],
          error: null,
        },
      }) as never,
    );

    const result = await updateStudentAction(baseUpdateInput);

    expect(result.billingWarning).toMatch(/also billed per lesson in Private tutoring/i);
  });

  it("returns no warning when the student isn't in any per-lesson class", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", family_id: "family-1" }, error: null },
          { data: null, error: null },
          { data: { tuition_amount: 420, withdrawn_at: null }, error: null },
        ],
        family_parents: [
          { data: [], error: null },
          { data: null, error: null },
        ],
        student_class_assignments: {
          data: [{ classes: { name: "Algebra II", billing_type: "monthly" } }],
          error: null,
        },
      }) as never,
    );

    const result = await updateStudentAction(baseUpdateInput);

    expect(result.billingWarning).toBeNull();
  });
});

describe("teacher actions - setAttendanceAction for a one-off lesson", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  const EVENT = {
    id: "event-1",
    event_date: "2026-10-28",
    start_time: "16:00",
    end_time: null,
    student_id: "student-1",
  };

  it("files the mark under the lesson, with no class, from the teacher's own event", async () => {
    const client = createMockSupabaseClient({
      calendar_events: { data: EVENT, error: null },
      attendance_records: { data: { id: "record-1" }, error: null },
      family_balance_transactions: { data: { amount: "25.00" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setAttendanceAction({
      classId: "",
      className: "ignored",
      eventId: "event-1",
      studentId: "student-1",
      attendanceDate: "2026-10-28",
      status: "present",
    });

    expect(result).toEqual({ studentId: "student-1", status: "present", chargedAmount: 25 });
    const eventChain = client.from.mock.results[0].value;
    expect(eventChain.eq).toHaveBeenCalledWith("teacher_id", "teacher-1");
    expect(eventChain.eq).toHaveBeenCalledWith("event_type", "ad_hoc_lesson");
    const attendanceChain = client.from.mock.results[1].value;
    expect(attendanceChain.upsert).toHaveBeenCalledWith(
      {
        teacher_id: "teacher-1",
        class_id: null,
        calendar_event_id: "event-1",
        class_name: "Ιδιαίτερο μάθημα",
        student_id: "student-1",
        attendance_date: "2026-10-28",
        status: "present",
      },
      { onConflict: "calendar_event_id,student_id" },
    );
  });

  it("refuses a student or date that isn't the lesson's", async () => {
    const client = createMockSupabaseClient({
      calendar_events: { data: EVENT, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setAttendanceAction({
        classId: "",
        className: "",
        eventId: "event-1",
        studentId: "someone-else",
        attendanceDate: "2026-10-28",
        status: "present",
      }),
    ).rejects.toThrow(ExpectedError);
    expect(client.from).toHaveBeenCalledTimes(1);
  });

  it("clears the lesson's mark by event and student", async () => {
    const client = createMockSupabaseClient({
      calendar_events: { data: EVENT, error: null },
      attendance_records: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await setAttendanceAction({
      classId: "",
      className: "",
      eventId: "event-1",
      studentId: "student-1",
      attendanceDate: "2026-10-28",
      status: "",
    });

    const chain = client.from.mock.results[1].value;
    expect(chain.delete).toHaveBeenCalled();
    expect(chain.match).toHaveBeenCalledWith({
      teacher_id: "teacher-1",
      calendar_event_id: "event-1",
      student_id: "student-1",
    });
  });
});

describe("teacher actions - setAttendanceAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("deletes the record when status is cleared", async () => {
    const client = createMockSupabaseClient({
      classes: { data: { id: "class-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      attendance_records: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setAttendanceAction({
      classId: "class-1",
      className: "Algebra II",
      studentId: "student-1",
      attendanceDate: "2026-08-16",
      status: "",
    });

    expect(result).toEqual({
      studentId: "student-1",
      status: "",
      chargedAmount: null,
    });
    const chain = client.from.mock.results[2].value;
    expect(chain.delete).toHaveBeenCalled();
    expect(chain.upsert).not.toHaveBeenCalled();
  });

  it("upserts the record when a status is set", async () => {
    const client = createMockSupabaseClient({
      classes: { data: { id: "class-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      attendance_records: { data: { id: "record-1" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setAttendanceAction({
      classId: "class-1",
      className: "Algebra II",
      studentId: "student-1",
      attendanceDate: "2026-08-16",
      status: "present",
    });

    expect(result).toEqual({
      studentId: "student-1",
      status: "present",
      chargedAmount: null,
    });
    const chain = client.from.mock.results[2].value;
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "present",
        class_id: "class-1",
        // class_name is a snapshot, not a live join - if this regresses
        // (dropped, renamed, or left undefined), a deleted class's
        // attendance history would show a blank/broken name instead of
        // surviving via attendance_records.class_id ON DELETE SET NULL.
        class_name: "Algebra II",
      }),
      expect.objectContaining({
        onConflict: "teacher_id,class_id,student_id,attendance_date",
      }),
    );
    expect(chain.delete).not.toHaveBeenCalled();
  });

  it("upserts a 'split' (1+1) status the same as any other status", async () => {
    const client = createMockSupabaseClient({
      classes: { data: { id: "class-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      attendance_records: { data: { id: "record-1" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setAttendanceAction({
      classId: "class-1",
      className: "Algebra II",
      studentId: "student-1",
      attendanceDate: "2026-08-16",
      status: "split",
    });

    expect(result).toEqual({
      studentId: "student-1",
      status: "split",
      chargedAmount: null,
    });
    const chain = client.from.mock.results[2].value;
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "split" }),
      expect.anything(),
    );
  });

  it("reads back the actual posted charge, not a client-computed guess", async () => {
    const client = createMockSupabaseClient({
      classes: { data: { id: "class-1" }, error: null },
      students: { data: { id: "student-1" }, error: null },
      attendance_records: { data: { id: "record-1" }, error: null },
      // What post_lesson_charge_row() actually posted for this mark.
      family_balance_transactions: { data: { amount: 20 }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setAttendanceAction({
      classId: "class-1",
      className: "Algebra II",
      studentId: "student-1",
      attendanceDate: "2026-08-16",
      status: "present",
    });

    expect(result.chargedAmount).toBe(20);
  });

  it("refuses to write attendance for a class this teacher doesn't own", async () => {
    const client = createMockSupabaseClient({
      classes: { data: null, error: null },
      students: { data: { id: "student-1" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setAttendanceAction({
        classId: "someone-elses-class",
        className: "Algebra II",
        studentId: "student-1",
        attendanceDate: "2026-08-16",
        status: "present",
      }),
    ).rejects.toThrow("Class not found");
  });

  it("refuses to write attendance for a student this teacher doesn't own", async () => {
    const client = createMockSupabaseClient({
      classes: { data: { id: "class-1" }, error: null },
      students: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setAttendanceAction({
        classId: "class-1",
        className: "Algebra II",
        studentId: "someone-elses-student",
        attendanceDate: "2026-08-16",
        status: "present",
      }),
    ).rejects.toThrow("Student not found");
  });
});

describe("teacher actions - getAttendanceAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("returns the actual posted charge alongside status, not a computed guess", async () => {
    const client = createMockSupabaseClient({
      attendance_records: {
        data: [
          {
            student_id: "student-1",
            status: "present",
            family_balance_transactions: [{ amount: 20 }],
          },
          {
            student_id: "student-2",
            status: "absent",
            family_balance_transactions: [],
          },
        ],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const rows = await getAttendanceAction({
      classId: "class-1",
      attendanceDate: "2026-08-16",
    });

    expect(rows).toEqual([
      { student_id: "student-1", status: "present", chargedAmount: 20 },
      { student_id: "student-2", status: "absent", chargedAmount: null },
    ]);
  });
});

describe("teacher actions - setScheduleSlotAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects marking the day's last slot as two-hour", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setScheduleSlotAction({
        day: "Fri",
        time: "23:00",
        classId: "class-1",
        isTwoHour: true,
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a two-hour slot whose next row is already taken by another class", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: {
        data: { class_id: "other-class" },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setScheduleSlotAction({
        day: "Wed",
        time: "16:00",
        classId: "class-1",
        isTwoHour: true,
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("upserts is_two_hour when the next row is free", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: [
        { data: null, error: null }, // next-row availability check
        { data: [], error: null }, // assertNoOverlap's sibling-window check
        {
          data: { day: "Wed", time: "16:00", class_id: "class-1", is_two_hour: true },
          error: null,
        }, // the upsert itself
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await setScheduleSlotAction({
      day: "Wed",
      time: "16:00",
      classId: "class-1",
      isTwoHour: true,
    });

    expect(result).toEqual({
      day: "Wed",
      time: "16:00",
      classId: "class-1",
      isTwoHour: true,
    });
    const upsertChain = client.from.mock.results[2].value;
    expect(upsertChain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ is_two_hour: true }),
      expect.anything(),
    );
  });
});

describe("teacher actions - withdraw/restore round trip", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("sets withdrawn_at then clears it", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: null, error: null },
          { data: null, error: null },
        ],
      }) as never,
    );

    const withdrawn = await withdrawStudentAction("student-1");
    expect(withdrawn.withdrawnAt).not.toBeNull();

    const restored = await restoreStudentAction("student-1");
    expect(restored.withdrawnAt).toBeNull();
  });
});

describe("teacher actions - createClassAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("creates a class with a grade and passes it through in the insert payload", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: {
          id: "class-1",
          name: "Algebra II",
          hours_per_week: 3,
          grade: "lyk_a",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await createClassAction({
      name: "Algebra II",
      hoursPerWeek: 3,
      grade: "lyk_a",
    });

    expect(result.grade).toBe("lyk_a");
    expect(client.from.mock.results[0].value.insert).toHaveBeenCalledWith(
      expect.objectContaining({ grade: "lyk_a" }),
    );
  });

  it("stores a null grade when none is given", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: { id: "class-1", name: "Algebra II", hours_per_week: 3, grade: null },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createClassAction({ name: "Algebra II", hoursPerWeek: 3 });

    expect(client.from.mock.results[0].value.insert).toHaveBeenCalledWith(
      expect.objectContaining({ grade: null }),
    );
  });

  it("passes billing_type and lesson_rate through for a per-lesson class", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: {
          id: "class-1",
          name: "Private tutoring",
          hours_per_week: 2,
          grade: null,
          billing_type: "per_lesson",
          lesson_rate: 20,
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await createClassAction({
      name: "Private tutoring",
      hoursPerWeek: 2,
      billingType: "per_lesson",
      lessonRate: 20,
    });

    expect(result.billingType).toBe("per_lesson");
    expect(result.lessonRate).toBe(20);
    expect(client.from.mock.results[0].value.insert).toHaveBeenCalledWith(
      expect.objectContaining({ billing_type: "per_lesson", lesson_rate: 20 }),
    );
  });

  it("defaults to monthly billing with a null rate when none is given", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: {
          id: "class-1",
          name: "Algebra II",
          hours_per_week: 3,
          grade: null,
          billing_type: "monthly",
          lesson_rate: null,
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createClassAction({ name: "Algebra II", hoursPerWeek: 3 });

    expect(client.from.mock.results[0].value.insert).toHaveBeenCalledWith(
      expect.objectContaining({ billing_type: "monthly", lesson_rate: null }),
    );
  });

  it("rejects a per-lesson class with no positive rate", async () => {
    const client = createMockSupabaseClient({ classes: { data: null, error: null } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createClassAction({
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "per_lesson",
      }),
    ).rejects.toBeInstanceOf(ExpectedError);

    await expect(
      createClassAction({
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "per_lesson",
        lessonRate: 0,
      }),
    ).rejects.toBeInstanceOf(ExpectedError);

    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("teacher actions - updateClassAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("updates the class and returns the new values", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        classes: {
          data: {
            id: "class-1",
            name: "Algebra I",
            hours_per_week: 4,
            grade: null,
            start_date: null,
            finish_date: null,
            billing_type: "monthly",
            lesson_rate: null,
          },
          error: null,
        },
      }) as never,
    );

    const result = await updateClassAction({
      classId: "class-1",
      name: "Algebra I",
      hoursPerWeek: 4,
    });

    expect(result).toEqual({
      id: "class-1",
      name: "Algebra I",
      hoursPerWeek: 4,
      grade: null,
      startDate: null,
      finishDate: null,
      billingType: "monthly",
      lessonRate: null,
      billingWarning: null,
    });
  });

  it("updates the class's grade and passes it through in the update payload", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: {
          id: "class-1",
          name: "Algebra I",
          hours_per_week: 4,
          grade: "epal_grad",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await updateClassAction({
      classId: "class-1",
      name: "Algebra I",
      hoursPerWeek: 4,
      grade: "epal_grad",
    });

    expect(result.grade).toBe("epal_grad");
    expect(client.from.mock.results[0].value.update).toHaveBeenCalledWith(
      expect.objectContaining({ grade: "epal_grad" }),
    );
  });

  it("switching back to monthly clears a stale lesson_rate", async () => {
    const client = createMockSupabaseClient({
      classes: {
        data: {
          id: "class-1",
          name: "Algebra I",
          hours_per_week: 4,
          billing_type: "monthly",
          lesson_rate: null,
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await updateClassAction({
      classId: "class-1",
      name: "Algebra I",
      hoursPerWeek: 4,
      billingType: "monthly",
      lessonRate: 20, // stale value from when it was per-lesson - must be nulled
    });

    expect(client.from.mock.results[0].value.update).toHaveBeenCalledWith(
      expect.objectContaining({ billing_type: "monthly", lesson_rate: null }),
    );
  });

  it("rejects a per-lesson class with no positive rate", async () => {
    const client = createMockSupabaseClient({ classes: { data: null, error: null } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      updateClassAction({
        classId: "class-1",
        name: "Algebra I",
        hoursPerWeek: 4,
        billingType: "per_lesson",
        lessonRate: -5,
      }),
    ).rejects.toBeInstanceOf(ExpectedError);

    expect(client.from).not.toHaveBeenCalled();
  });

  describe("billing mismatch warning", () => {
    it("warns when switching to per_lesson while an active student still has a monthly tuition set", async () => {
      const client = createMockSupabaseClient({
        classes: {
          data: {
            id: "class-1",
            name: "Private tutoring",
            hours_per_week: 2,
            billing_type: "per_lesson",
            lesson_rate: 20,
          },
          error: null,
        },
        student_class_assignments: [
          {
            // The initial per-class lookup: who's assigned, with tuition set.
            data: [
              {
                student_id: "student-1",
                students: {
                  first_name: "Giannis",
                  last_name: "Verify",
                  tuition_amount: 120,
                  withdrawn_at: null,
                },
              },
            ],
            error: null,
          },
          {
            // The "does this student have another monthly class" follow-up
            // check - empty, so nothing excuses the tuition amount.
            data: [],
            error: null,
          },
        ],
      });
      vi.mocked(createClient).mockResolvedValue(client as never);

      const result = await updateClassAction({
        classId: "class-1",
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "per_lesson",
        lessonRate: 20,
      });

      expect(result.billingWarning).toMatch(/still has a monthly tuition set/i);
      expect(result.billingWarning).toContain("Giannis Verify");
    });

    it("does not warn when the student has tuition set for a separate monthly class", async () => {
      const client = createMockSupabaseClient({
        classes: {
          data: {
            id: "class-1",
            name: "Private tutoring",
            hours_per_week: 2,
            billing_type: "per_lesson",
            lesson_rate: 20,
          },
          error: null,
        },
        student_class_assignments: [
          {
            data: [
              {
                student_id: "student-1",
                students: {
                  first_name: "Giannis",
                  last_name: "Verify",
                  tuition_amount: 120,
                  withdrawn_at: null,
                },
              },
            ],
            error: null,
          },
          {
            // The student is also in "Algebra II", a monthly class - the
            // tuition amount is legitimately for that, not this one.
            data: [
              { student_id: "student-1", classes: { billing_type: "monthly" } },
            ],
            error: null,
          },
        ],
      });
      vi.mocked(createClient).mockResolvedValue(client as never);

      const result = await updateClassAction({
        classId: "class-1",
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "per_lesson",
        lessonRate: 20,
      });

      expect(result.billingWarning).toBeNull();
    });

    it("warns when switching to monthly while an active student has no tuition set", async () => {
      const client = createMockSupabaseClient({
        classes: {
          data: {
            id: "class-1",
            name: "Private tutoring",
            hours_per_week: 2,
            billing_type: "monthly",
            lesson_rate: null,
          },
          error: null,
        },
        student_class_assignments: {
          data: [
            {
              students: {
                first_name: "Giannis",
                last_name: "Verify",
                tuition_amount: null,
                withdrawn_at: null,
              },
            },
          ],
          error: null,
        },
      });
      vi.mocked(createClient).mockResolvedValue(client as never);

      const result = await updateClassAction({
        classId: "class-1",
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "monthly",
      });

      expect(result.billingWarning).toMatch(/no monthly tuition set/i);
      expect(result.billingWarning).toContain("Giannis Verify");
    });

    it("returns no warning when every active student's tuition already matches the new billing mode", async () => {
      const client = createMockSupabaseClient({
        classes: {
          data: {
            id: "class-1",
            name: "Private tutoring",
            hours_per_week: 2,
            billing_type: "per_lesson",
            lesson_rate: 20,
          },
          error: null,
        },
        student_class_assignments: {
          data: [
            {
              students: {
                first_name: "Giannis",
                last_name: "Verify",
                tuition_amount: null,
                withdrawn_at: null,
              },
            },
          ],
          error: null,
        },
      });
      vi.mocked(createClient).mockResolvedValue(client as never);

      const result = await updateClassAction({
        classId: "class-1",
        name: "Private tutoring",
        hoursPerWeek: 2,
        billingType: "per_lesson",
        lessonRate: 20,
      });

      expect(result.billingWarning).toBeNull();
    });
  });
});

describe("teacher actions - archive/restore class round trip", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("sets archived_at then clears it", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        classes: [
          { data: null, error: null },
          { data: null, error: null },
        ],
      }) as never,
    );

    const archived = await archiveClassAction("class-1");
    expect(archived.archivedAt).not.toBeNull();

    const restored = await restoreClassAction("class-1");
    expect(restored.archivedAt).toBeNull();
  });
});

describe("teacher actions - deleteClassAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("deletes the class with no history guard", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        classes: { data: null, error: null },
      }) as never,
    );

    await expect(deleteClassAction("class-1")).resolves.toBeUndefined();
  });

  it("throws when the delete is rejected (e.g. not owned by this teacher)", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        classes: {
          data: null,
          error: { code: "42501", message: "permission denied" },
        },
      }) as never,
    );

    await expect(deleteClassAction("class-1")).rejects.toThrow();
  });

  it("removes the class's stored PDFs after the class is gone", async () => {
    const client = createMockSupabaseClient({
      class_files: { data: [{ storage_path: "teacher-1/class-1/a.pdf" }], error: null },
      classes: { data: null, error: null },
    });
    const remove = vi.fn(async () => ({ data: [], error: null }));
    client.storage = { from: vi.fn(() => ({ remove })) };
    vi.mocked(createClient).mockResolvedValue(client as never);

    await deleteClassAction("class-1");

    expect(remove).toHaveBeenCalledWith(["teacher-1/class-1/a.pdf"]);
  });

  it("keeps the PDFs when the class delete fails", async () => {
    const client = createMockSupabaseClient({
      class_files: { data: [{ storage_path: "teacher-1/class-1/a.pdf" }], error: null },
      classes: { data: null, error: { code: "42501", message: "permission denied" } },
    });
    const remove = vi.fn(async () => ({ data: [], error: null }));
    client.storage = { from: vi.fn(() => ({ remove })) };
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(deleteClassAction("class-1")).rejects.toThrow();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("teacher actions - enrollment", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("enrolls a student in a class", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1" }, error: null },
        classes: { data: { id: "class-1" }, error: null },
        student_class_assignments: { data: null, error: null },
      }) as never,
    );

    await expect(
      enrollStudentInClassAction("student-1", "class-1"),
    ).resolves.toEqual({ billingWarning: null });
  });

  it("unenrolls a student from a class", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1" }, error: null },
        classes: { data: { id: "class-1" }, error: null },
        student_class_assignments: { data: null, error: null },
      }) as never,
    );

    await expect(
      unenrollStudentFromClassAction("student-1", "class-1"),
    ).resolves.toBeUndefined();
  });

  it("throws when the class doesn't belong to this teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1" }, error: null },
        classes: { data: null, error: null },
      }) as never,
    );

    await expect(
      enrollStudentInClassAction("student-1", "class-1"),
    ).rejects.toThrow("Class not found");
  });

  it("throws when the student doesn't belong to this teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: null, error: null },
      }) as never,
    );

    await expect(
      enrollStudentInClassAction("student-1", "class-1"),
    ).rejects.toThrow("Student not found");
  });

  describe("student-side billing mismatch warning", () => {
    it("warns when enrolling a student who already has a monthly tuition into a per-lesson class", async () => {
      vi.mocked(createClient).mockResolvedValue(
        createMockSupabaseClient({
          students: {
            data: { id: "student-1", tuition_amount: 120, withdrawn_at: null },
            error: null,
          },
          classes: { data: { id: "class-1" }, error: null },
          student_class_assignments: {
            data: [
              { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
            ],
            error: null,
          },
        }) as never,
      );

      const result = await enrollStudentInClassAction("student-1", "class-1");

      expect(result.billingWarning).toMatch(/also billed per lesson in Private tutoring/i);
    });

    it("warns when enrolling a student with no tuition into a monthly class", async () => {
      vi.mocked(createClient).mockResolvedValue(
        createMockSupabaseClient({
          students: {
            data: { id: "student-1", tuition_amount: null, withdrawn_at: null },
            error: null,
          },
          classes: { data: { id: "class-1" }, error: null },
          student_class_assignments: {
            data: [{ classes: { name: "Algebra II", billing_type: "monthly" } }],
            error: null,
          },
        }) as never,
      );

      const result = await enrollStudentInClassAction("student-1", "class-1");

      expect(result.billingWarning).toMatch(/enrolled in Algebra II.*no monthly tuition set/i);
    });

    it("returns no warning when tuition already matches the assigned classes", async () => {
      vi.mocked(createClient).mockResolvedValue(
        createMockSupabaseClient({
          students: {
            data: { id: "student-1", tuition_amount: null, withdrawn_at: null },
            error: null,
          },
          classes: { data: { id: "class-1" }, error: null },
          student_class_assignments: {
            data: [
              { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
            ],
            error: null,
          },
        }) as never,
      );

      const result = await enrollStudentInClassAction("student-1", "class-1");

      expect(result.billingWarning).toBeNull();
    });

    it("does not warn when the student is legitimately in both a monthly and a per-lesson class", async () => {
      vi.mocked(createClient).mockResolvedValue(
        createMockSupabaseClient({
          students: {
            data: { id: "student-1", tuition_amount: 120, withdrawn_at: null },
            error: null,
          },
          classes: { data: { id: "class-1" }, error: null },
          student_class_assignments: {
            data: [
              { classes: { name: "Algebra II", billing_type: "monthly" } },
              { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
            ],
            error: null,
          },
        }) as never,
      );

      const result = await enrollStudentInClassAction("student-1", "class-1");

      expect(result.billingWarning).toBeNull();
    });

    it("never warns about a withdrawn student", async () => {
      vi.mocked(createClient).mockResolvedValue(
        createMockSupabaseClient({
          students: {
            data: {
              id: "student-1",
              tuition_amount: 120,
              withdrawn_at: "2026-09-01T00:00:00Z",
            },
            error: null,
          },
          classes: { data: { id: "class-1" }, error: null },
          student_class_assignments: {
            data: [
              { classes: { name: "Private tutoring", billing_type: "per_lesson" } },
            ],
            error: null,
          },
        }) as never,
      );

      const result = await enrollStudentInClassAction("student-1", "class-1");

      expect(result.billingWarning).toBeNull();
    });
  });
});

describe("teacher actions - auth gate", () => {
  it("throws when there's no authenticated user", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}, null) as never,
    );

    await expect(
      createClassAction({ name: "Algebra", hoursPerWeek: 2 }),
    ).rejects.toThrow("Not authenticated");
  });

  it("propagates a requireTeacher rejection", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}) as never,
    );
    vi.mocked(requireTeacher).mockRejectedValue(
      new Error("Not authorized as a teacher"),
    );

    await expect(
      createClassAction({ name: "Algebra", hoursPerWeek: 2 }),
    ).rejects.toThrow("Not authorized as a teacher");
  });
});

function mockServiceRoleClient(deleteUserError: unknown = null) {
  const deleteUser = vi.fn().mockResolvedValue({ error: deleteUserError });
  vi.mocked(createServiceRoleClient).mockReturnValue({
    auth: { admin: { deleteUser } },
  } as never);
  return deleteUser;
}

describe("teacher actions - resetStudentAccountAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("deletes the auth user and returns the student id", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", user_id: "auth-1" }, error: null },
      }) as never,
    );
    const deleteUser = mockServiceRoleClient();

    const result = await resetStudentAccountAction("student-1");

    expect(deleteUser).toHaveBeenCalledWith("auth-1");
    expect(result).toEqual({ id: "student-1" });
  });

  it("throws a friendly error when the student has no account yet", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", user_id: null }, error: null },
      }) as never,
    );

    await expect(resetStudentAccountAction("student-1")).rejects.toThrow(
      ExpectedError,
    );
  });

  it("throws when the student isn't owned by this teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: null, error: null },
      }) as never,
    );

    await expect(resetStudentAccountAction("student-1")).rejects.toThrow(
      "Student not found",
    );
  });

  it("falls back to clearing a stale user_id if the auth user is already gone", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: [
          { data: { id: "student-1", user_id: "auth-1" }, error: null },
          { data: null, error: null },
        ],
      }) as never,
    );
    mockServiceRoleClient({ message: "User not found" });

    const result = await resetStudentAccountAction("student-1");

    expect(result).toEqual({ id: "student-1" });
  });
});

describe("teacher actions - resetParentAccountAction", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("resets the primary parent's account", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", family_id: "family-1" }, error: null },
        family_parents: {
          data: [
            { id: "parent-1", user_id: "auth-parent-1", is_primary: true },
            { id: "parent-2", user_id: null, is_primary: false },
          ],
          error: null,
        },
      }) as never,
    );
    const deleteUser = mockServiceRoleClient();

    const result = await resetParentAccountAction({
      studentId: "student-1",
      parentSlot: "primary",
    });

    expect(deleteUser).toHaveBeenCalledWith("auth-parent-1");
    expect(result).toEqual({ familyId: "family-1", parentSlot: "primary" });
  });

  it("resets the secondary parent's account", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", family_id: "family-1" }, error: null },
        family_parents: {
          data: [
            { id: "parent-1", user_id: "auth-parent-1", is_primary: true },
            { id: "parent-2", user_id: "auth-parent-2", is_primary: false },
          ],
          error: null,
        },
      }) as never,
    );
    const deleteUser = mockServiceRoleClient();

    const result = await resetParentAccountAction({
      studentId: "student-1",
      parentSlot: "secondary",
    });

    expect(deleteUser).toHaveBeenCalledWith("auth-parent-2");
    expect(result).toEqual({ familyId: "family-1", parentSlot: "secondary" });
  });

  it("throws a friendly error when the target parent has no account yet", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", family_id: "family-1" }, error: null },
        family_parents: {
          data: [{ id: "parent-1", user_id: null, is_primary: true }],
          error: null,
        },
      }) as never,
    );

    await expect(
      resetParentAccountAction({ studentId: "student-1", parentSlot: "primary" }),
    ).rejects.toThrow(ExpectedError);
  });

  it("throws when no secondary parent exists", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: { id: "student-1", family_id: "family-1" }, error: null },
        family_parents: {
          data: [{ id: "parent-1", user_id: "auth-parent-1", is_primary: true }],
          error: null,
        },
      }) as never,
    );

    await expect(
      resetParentAccountAction({ studentId: "student-1", parentSlot: "secondary" }),
    ).rejects.toThrow("Parent not found");
  });

  it("throws when the student isn't owned by this teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        students: { data: null, error: null },
      }) as never,
    );

    await expect(
      resetParentAccountAction({ studentId: "student-1", parentSlot: "primary" }),
    ).rejects.toThrow("Student not found");
  });
});

describe("teacher actions - split class hours", () => {
  beforeEach(() => {
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  const slot = { day: "Mon", time: "17:00", class_id: "class-1", is_two_hour: false, end_time: null, student_ids: null };
  const enrolled = { data: [{ student_id: "a" }, { student_id: "b" }, { student_id: "c" }], error: null };

  it("keeps a moved hour's students in the upsert, checked against the class", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: [
        { data: [], error: null },
        { data: { ...slot, day: "Wed", student_ids: ["c"] }, error: null },
      ],
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const saved = await setScheduleSlotAction({ day: "Wed", time: "17:00", classId: "class-1", studentIds: ["c"] });

    const upsert = client.from.mock.results
      .map((result) => result.value.upsert)
      .find((fn) => fn.mock.calls.length > 0);
    expect(upsert.mock.calls[0][0]).toEqual(expect.objectContaining({ student_ids: ["c"], end_time: null }));
    expect("studentIds" in saved ? saved.studentIds : undefined).toEqual(["c"]);
  });

  it("refuses an hour for someone outside the class", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: { data: [], error: null },
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      setScheduleSlotAction({ day: "Wed", time: "17:00", classId: "class-1", studentIds: ["x"] }),
    ).rejects.toThrow(ExpectedError);
  });

  it("splits a one-hour slot in place, and an all-ticked list means everyone", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: [
        { data: slot, error: null },
        { data: { ...slot, student_ids: ["a", "b"] }, error: null },
      ],
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const saved = await setScheduleSlotStudentsAction({ day: "Mon", time: "17:00", studentIds: ["b", "a"] });
    expect(saved).toHaveLength(1);
    const update = client.from.mock.results[2].value.update;
    expect(update).toHaveBeenCalledWith({ student_ids: ["a", "b"] });

    const again = createMockSupabaseClient({
      class_schedule_slots: [{ data: slot, error: null }, { data: slot, error: null }],
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(again as never);
    await setScheduleSlotStudentsAction({ day: "Mon", time: "17:00", studentIds: ["a", "b", "c"] });
    expect(again.from.mock.results[2].value.update).toHaveBeenCalledWith({ student_ids: null });
  });

  it("cuts a two-hour lesson in two and gives only the chosen hour the list", async () => {
    const two = { ...slot, time: "15:15", is_two_hour: true };
    const client = createMockSupabaseClient({
      class_schedule_slots: [
        { data: two, error: null },
        { data: { ...two, is_two_hour: false }, error: null },
        { data: { ...slot, time: "16:00", student_ids: ["a", "b"] }, error: null },
      ],
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const saved = await setScheduleSlotStudentsAction({ day: "Mon", time: "15:15", studentIds: ["a", "b"], hour: "second" });

    expect(saved.map((s) => s.time)).toEqual(["15:15", "16:00"]);
    const calls = client.from.mock.results.map((result) => result.value);
    expect(calls[2].update).toHaveBeenCalledWith({ is_two_hour: false, end_time: null, student_ids: null });
    expect(calls[3].upsert.mock.calls[0][0]).toEqual(
      expect.objectContaining({ time: "16:00", class_id: "class-1", is_two_hour: false, student_ids: ["a", "b"] }),
    );
  });

  it("asks which hour for a two-hour lesson", async () => {
    const client = createMockSupabaseClient({
      class_schedule_slots: { data: { ...slot, is_two_hour: true }, error: null },
      student_class_assignments: enrolled,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    await expect(
      setScheduleSlotStudentsAction({ day: "Mon", time: "15:15", studentIds: ["a"] }),
    ).rejects.toThrow("Pick which of the two hours");
  });
});
