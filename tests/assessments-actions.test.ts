import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import {
  createAssessmentAction,
  updateAssessmentAction,
  addStudentToAssessmentAction,
  editAssessmentAssignmentScheduleAction,
  markAssessmentTakenAction,
  markAllAssessmentTakenAction,
  undoAssessmentTakenAction,
  enterAssessmentMarkAction,
  clearAssessmentMarkAction,
  checkGradedPaperLinkAction,
} from "@/app/protected/teacher/assessments-actions";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/auth/require-teacher", () => ({
  requireTeacher: vi.fn(),
}));

const CLASS_ROW = { id: "class-1", name: "Class A" };
const ASSESSMENT_ROW = {
  id: "assessment-1",
  kind: "mock_exam",
  title: "Midterm",
  max_score: 20,
  duration_minutes: 90,
  scheduled_date: "2026-09-20",
  scheduled_time: "09:00",
  deadline_at: null,
  class_id: "class-1",
  class_name: "Class A",
};
const SHORT_ASSESSMENT_INPUT = {
  kind: "short_assessment" as const,
  title: "Pop quiz",
  maxScore: 20,
  durationMinutes: 30,
};
const MOCK_EXAM_INPUT = {
  kind: "mock_exam" as const,
  title: "Midterm",
  maxScore: 20,
  durationMinutes: 90,
  scheduledDate: "2026-09-20",
  scheduledTime: "09:00",
};

describe("createAssessmentAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects when neither a class nor students are given", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({ ...SHORT_ASSESSMENT_INPUT }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects when both a class and students are given", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        classId: "class-1",
        studentIds: ["student-1"],
      }),
    ).rejects.toThrow(ExpectedError);
  });

  // Audit finding L5, 2026-09-05: no cap existed before this fed a bulk
  // .in() lookup and a bulk insert.
  it("rejects more than 200 studentIds at once", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        studentIds: Array.from({ length: 201 }, (_, i) => `student-${i}`),
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a mock_exam with no scheduled date", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        kind: "mock_exam",
        title: "Midterm",
        maxScore: 20,
        durationMinutes: 90,
        studentIds: ["student-1"],
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a short_assessment duration over 60 minutes", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        durationMinutes: 90,
        studentIds: ["student-1"],
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a mock_exam duration under 60 minutes", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...MOCK_EXAM_INPUT,
        durationMinutes: 45,
        studentIds: ["student-1"],
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a classId that doesn't belong to this teacher", async () => {
    const client = createMockSupabaseClient({
      classes: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({ ...SHORT_ASSESSMENT_INPUT, classId: "not-mine" }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects a class with no enrolled students", async () => {
    const client = createMockSupabaseClient({
      classes: { data: CLASS_ROW, error: null },
      student_class_assignments: { data: [], error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({ ...SHORT_ASSESSMENT_INPUT, classId: "class-1" }),
    ).rejects.toThrow(ExpectedError);
  });

  it("snapshots the class roster into one assignment per enrolled student, defaulting each from the assessment's template", async () => {
    const client = createMockSupabaseClient({
      classes: { data: CLASS_ROW, error: null },
      student_class_assignments: {
        data: [{ student_id: "student-1" }, { student_id: "student-2" }],
        error: null,
      },
      assessments: { data: ASSESSMENT_ROW, error: null },
      assessment_assignments: {
        data: [
          { id: "a1", student_id: "student-1", students: { first_name: "Ada", last_name: "L" } },
          { id: "a2", student_id: "student-2", students: { first_name: "Bea", last_name: "M" } },
        ],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await createAssessmentAction({
      ...MOCK_EXAM_INPUT,
      classId: "class-1",
    });

    expect(result.assignments).toHaveLength(2);

    const assignmentInsert = client.from.mock.results.find(
      (r, i) => client.from.mock.calls[i][0] === "assessment_assignments",
    )?.value.insert.mock.calls[0][0];
    expect(assignmentInsert).toHaveLength(2);
    expect(assignmentInsert[0]).toMatchObject({
      student_id: "student-1",
      effective_scheduled_date: "2026-09-20",
      effective_scheduled_time: "09:00",
    });
  });

  it("rejects an individual-student assignment when one student doesn't belong to this teacher", async () => {
    const client = createMockSupabaseClient({
      students: { data: [{ id: "student-1" }], error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        studentIds: ["student-1", "student-2"],
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects an invalid grade", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        studentIds: ["student-1"],
        grade: "not-a-real-grade",
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("passes a valid grade through to the inserted row", async () => {
    const client = createMockSupabaseClient({
      students: { data: [{ id: "student-1" }], error: null },
      assessments: { data: ASSESSMENT_ROW, error: null },
      assessment_assignments: {
        data: [
          { id: "a1", student_id: "student-1", students: { first_name: "Ada", last_name: "L" } },
        ],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createAssessmentAction({
      ...SHORT_ASSESSMENT_INPUT,
      studentIds: ["student-1"],
      grade: "lyk_b",
    });

    const insertedRow = client.from.mock.results.find(
      (r, i) => client.from.mock.calls[i][0] === "assessments",
    )?.value.insert.mock.calls[0][0];
    expect(insertedRow.grade).toBe("lyk_b");
  });
});

describe("updateAssessmentAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects changing an assessment's kind", async () => {
    const client = createMockSupabaseClient({
      assessments: { data: { id: "assessment-1", kind: "short_assessment" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      updateAssessmentAction("assessment-1", { ...MOCK_EXAM_INPUT }),
    ).rejects.toThrow(ExpectedError);
  });

  it("rejects an assessment that doesn't belong to this teacher", async () => {
    const client = createMockSupabaseClient({
      assessments: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      updateAssessmentAction("not-mine", { ...SHORT_ASSESSMENT_INPUT }),
    ).rejects.toThrow(ExpectedError);
  });
});

describe("addStudentToAssessmentAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("defaults the new assignment's schedule from the assessment's current template", async () => {
    const client = createMockSupabaseClient({
      assessments: { data: ASSESSMENT_ROW, error: null },
      students: { data: { id: "student-3" }, error: null },
      assessment_assignments: {
        data: {
          id: "a3",
          student_id: "student-3",
          students: { first_name: "Cara", last_name: "N" },
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await addStudentToAssessmentAction("assessment-1", "student-3");

    const insertedRow = client.from.mock.results.find(
      (r, i) => client.from.mock.calls[i][0] === "assessment_assignments",
    )?.value.insert.mock.calls[0][0];
    expect(insertedRow).toMatchObject({
      effective_scheduled_date: ASSESSMENT_ROW.scheduled_date,
      effective_scheduled_time: ASSESSMENT_ROW.scheduled_time,
    });
  });

  it("turns a unique-constraint violation into a readable ExpectedError", async () => {
    const client = createMockSupabaseClient({
      assessments: { data: ASSESSMENT_ROW, error: null },
      students: { data: { id: "student-1" }, error: null },
      assessment_assignments: {
        data: null,
        error: { code: "23505", message: "duplicate key" },
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      addStudentToAssessmentAction("assessment-1", "student-1"),
    ).rejects.toThrow(ExpectedError);
  });
});

describe("editAssessmentAssignmentScheduleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects a scheduled date missing for a mock_exam assignment", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: { data: { id: "a1", kind: "mock_exam" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      editAssessmentAssignmentScheduleAction("a1", {
        deadlineAt: "2026-09-20T00:00:00Z",
      }),
    ).rejects.toThrow(ExpectedError);
  });
});

describe("markAssessmentTakenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects marking an assignment taken twice", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: { data: { id: "a1", status: "taken" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(markAssessmentTakenAction("a1")).rejects.toThrow(
      ExpectedError,
    );
  });
});

describe("undoAssessmentTakenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("puts a taken assignment back to registered with no taken_at", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: [
        { data: { id: "a1", status: "taken" }, error: null },
        {
          data: { id: "a1", kind: "mock_exam", status: "registered", taken_at: null, students: null },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const row = await undoAssessmentTakenAction("a1");
    expect(row.status).toBe("registered");
    const update = client.from.mock.results[1].value.update;
    expect(update).toHaveBeenCalledWith({ status: "registered", taken_at: null });
  });

  it("refuses to undo a marked assignment", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: { data: { id: "a1", status: "marked" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(undoAssessmentTakenAction("a1")).rejects.toThrow("Clear the mark first");
  });

  it("refuses to undo an assignment that was never taken", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: { data: { id: "a1", status: "registered" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(undoAssessmentTakenAction("a1")).rejects.toThrow(ExpectedError);
  });
});

describe("markAllAssessmentTakenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("marks only the still-registered students of one assessment, scoped to the teacher", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: {
        data: [
          { id: "a1", kind: "mock_exam", status: "taken", taken_at: "2026-10-30T10:00:00Z", students: { first_name: "Νίκη", last_name: "Α" } },
          { id: "a2", kind: "mock_exam", status: "taken", taken_at: "2026-10-30T10:00:00Z", students: null },
        ],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const rows = await markAllAssessmentTakenAction("assessment-1");
    expect(rows.map((row) => row.id)).toEqual(["a1", "a2"]);
    expect(rows[0].studentName).toBe("Νίκη Α");
    const chain = client.from.mock.results[0].value;
    expect(chain.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "taken", taken_at: expect.any(String) }),
    );
    expect(chain.eq).toHaveBeenCalledWith("assessment_id", "assessment-1");
    expect(chain.eq).toHaveBeenCalledWith("teacher_id", "teacher-1");
    expect(chain.eq).toHaveBeenCalledWith("status", "registered");
  });
});

describe("enterAssessmentMarkAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects a score above the assessment's max_score", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: {
        data: {
          id: "a1",
          taken_at: null,
          assessment_id: "assessment-1",
          assessments: { max_score: 20 },
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      enterAssessmentMarkAction("a1", { score: 25 }),
    ).rejects.toThrow(ExpectedError);
  });

  it("sets taken_at when grading an assignment that was never marked taken", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: [
        {
          data: {
            id: "a1",
            taken_at: null,
            assessment_id: "assessment-1",
            assessments: { max_score: 20 },
          },
          error: null,
        },
        {
          data: { id: "a1", status: "marked", score: 18, taken_at: "2026-09-10T00:00:00.000Z" },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await enterAssessmentMarkAction("a1", {
      score: 18,
      takenAt: "2026-09-10T00:00:00.000Z",
    });

    const updateCall = client.from.mock.results.at(-1)?.value.update.mock.calls[0][0];
    expect(updateCall.taken_at).toBe("2026-09-10T00:00:00.000Z");
  });

  it("saves a gradedPaperUrl alongside the mark", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: [
        {
          data: {
            id: "a1",
            taken_at: "2026-09-10T00:00:00.000Z",
            assessment_id: "assessment-1",
            assessments: { max_score: 20 },
          },
          error: null,
        },
        {
          data: { id: "a1", status: "marked", score: 18, taken_at: "2026-09-10T00:00:00.000Z" },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await enterAssessmentMarkAction("a1", {
      score: 18,
      gradedPaperUrl: "https://drive.google.com/file/d/abc123/view",
    });

    const updateCall = client.from.mock.results.at(-1)?.value.update.mock.calls[0][0];
    expect(updateCall.graded_paper_url).toBe(
      "https://drive.google.com/file/d/abc123/view",
    );
  });

  it("does not require a gradedPaperUrl to save a mark", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: [
        {
          data: {
            id: "a1",
            taken_at: "2026-09-10T00:00:00.000Z",
            assessment_id: "assessment-1",
            assessments: { max_score: 20 },
          },
          error: null,
        },
        {
          data: { id: "a1", status: "marked", score: 18, taken_at: "2026-09-10T00:00:00.000Z" },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await enterAssessmentMarkAction("a1", { score: 18 });

    const updateCall = client.from.mock.results.at(-1)?.value.update.mock.calls[0][0];
    expect(updateCall.graded_paper_url).toBeNull();
  });

  it("rejects a gradedPaperUrl that isn't a valid http(s) link", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: {
        data: {
          id: "a1",
          taken_at: null,
          assessment_id: "assessment-1",
          assessments: { max_score: 20 },
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      enterAssessmentMarkAction("a1", {
        score: 18,
        gradedPaperUrl: "not a url",
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("never overwrites an existing taken_at when re-grading", async () => {
    const originalTakenAt = "2026-09-01T00:00:00.000Z";
    const client = createMockSupabaseClient({
      assessment_assignments: [
        {
          data: {
            id: "a1",
            taken_at: originalTakenAt,
            assessment_id: "assessment-1",
            assessments: { max_score: 20 },
          },
          error: null,
        },
        {
          data: { id: "a1", status: "marked", score: 19, taken_at: originalTakenAt },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    // Even though a different takenAt is supplied, the already-set value wins.
    await enterAssessmentMarkAction("a1", {
      score: 19,
      takenAt: "2026-09-15T00:00:00.000Z",
    });

    const updateCall = client.from.mock.results.at(-1)?.value.update.mock.calls[0][0];
    expect(updateCall.taken_at).toBe(originalTakenAt);
  });
});

describe("clearAssessmentMarkAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("rejects clearing a mark that hasn't been entered", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: { data: { id: "a1", status: "taken" }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(clearAssessmentMarkAction("a1")).rejects.toThrow(
      ExpectedError,
    );
  });

  it("reverts status to 'taken' without touching taken_at", async () => {
    const client = createMockSupabaseClient({
      assessment_assignments: [
        { data: { id: "a1", status: "marked" }, error: null },
        {
          data: {
            id: "a1",
            status: "taken",
            score: null,
            teacher_comment: null,
            graded_paper_url: null,
          },
          error: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await clearAssessmentMarkAction("a1");

    const updateCall = client.from.mock.results.at(-1)?.value.update.mock.calls[0][0];
    expect(updateCall).not.toHaveProperty("taken_at");
    expect(updateCall.status).toBe("taken");
    expect(updateCall.score).toBeNull();
    expect(updateCall.graded_paper_url).toBeNull();
  });
});

describe("checkGradedPaperLinkAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects an invalid URL without making a network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkGradedPaperLinkAction("not a url");

    expect(result).toEqual({
      ok: false,
      reason: "Enter a valid link starting with http:// or https://",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a link that resolves to a private/local hostname", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkGradedPaperLinkAction("http://localhost:3000/x");

    expect(result).toEqual({
      ok: false,
      reason: "This link isn't reachable from the internet",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a link that resolves cleanly on a non-Google host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        url: "https://example.com/paper.pdf",
        ok: true,
        status: 200,
      })),
    );

    const result = await checkGradedPaperLinkAction("https://example.com/paper.pdf");

    expect(result).toEqual({ ok: true });
  });

  it("rejects a Drive link that bounces to a Google sign-in wall", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        url: "https://accounts.google.com/ServiceLogin?continue=...",
        ok: false,
        status: 200,
      })),
    );

    const result = await checkGradedPaperLinkAction(
      "https://drive.google.com/file/d/abc123/view",
    );

    expect(result.ok).toBe(false);
    expect((result as { ok: false; reason: string }).reason).toMatch(
      /isn't shared/,
    );
  });

  it("rejects a link that returns an error status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        url: "https://example.com/gone.pdf",
        ok: false,
        status: 404,
      })),
    );

    const result = await checkGradedPaperLinkAction("https://example.com/gone.pdf");

    expect(result).toEqual({
      ok: false,
      reason: "This link returned an error (404)",
    });
  });

  it("rejects a link the server can't reach", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network error");
      }),
    );

    const result = await checkGradedPaperLinkAction("https://example.com/unreachable");

    expect(result).toEqual({
      ok: false,
      reason: "Couldn't reach this link - double-check the URL",
    });
  });
});

describe("assessment ύλη from the books", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  const BOOK_ROW = {
    id: "book",
    name: "book-g9-math",
    subject_key: "math",
    subject_label: "Μαθηματικά",
    title: "Μαθηματικά",
    chapters: [{ key: "eq", title: "Εξισώσεις", from: 10, to: 30 }],
    exercises: [{ section: "3.1", title: "Η εξίσωση αx+β=0", page: 12 }],
  };

  const writtenRow = (client: ReturnType<typeof createMockSupabaseClient>, method: "insert" | "update") =>
    client.from.mock.results
      .filter((_, i) => client.from.mock.calls[i][0] === "assessments")
      .map((r) => r.value[method].mock.calls[0]?.[0])
      .find(Boolean);

  it("stores the picks with label, title and page from the book, dropping unknown ones", async () => {
    const client = createMockSupabaseClient({
      library_files: { data: [BOOK_ROW], error: null },
      students: { data: [{ id: "student-1" }], error: null },
      assessments: { data: ASSESSMENT_ROW, error: null },
      assessment_assignments: {
        data: [{ id: "a1", student_id: "student-1", students: { first_name: "Ada", last_name: "L" } }],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createAssessmentAction({
      ...SHORT_ASSESSMENT_INPUT,
      studentIds: ["student-1"],
      syllabus: [
        { fileId: "book", kind: "section", key: "3.1" },
        { fileId: "book", kind: "chapter", key: "eq" },
        { fileId: "book", kind: "section", key: "8.8" },
      ],
    });

    expect(writtenRow(client, "insert").syllabus).toEqual([
      { file_id: "book", kind: "chapter", key: "eq", label: "Εξισώσεις", title: null, page: 10 },
      { file_id: "book", kind: "section", key: "3.1", label: "3.1", title: "Η εξίσωση αx+β=0", page: 12 },
    ]);
  });

  it("stores an empty ύλη when none is picked", async () => {
    const client = createMockSupabaseClient({
      students: { data: [{ id: "student-1" }], error: null },
      assessments: { data: ASSESSMENT_ROW, error: null },
      assessment_assignments: { data: [], error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createAssessmentAction({ ...SHORT_ASSESSMENT_INPUT, studentIds: ["student-1"] });
    expect(writtenRow(client, "insert").syllabus).toEqual([]);
  });

  it("refuses more than 50 picks", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createAssessmentAction({
        ...SHORT_ASSESSMENT_INPUT,
        studentIds: ["student-1"],
        syllabus: Array.from({ length: 51 }, (_, i) => ({ fileId: "book", kind: "section" as const, key: `${i}` })),
      }),
    ).rejects.toThrow(ExpectedError);
  });

  it("replaces the stored ύλη on update when one is sent, and keeps it when none is", async () => {
    const sent = createMockSupabaseClient({
      library_files: { data: [BOOK_ROW], error: null },
      assessments: [
        { data: { id: "assessment-1", kind: "short_assessment" }, error: null },
        { data: ASSESSMENT_ROW, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(sent as never);
    await updateAssessmentAction("assessment-1", {
      ...SHORT_ASSESSMENT_INPUT,
      syllabus: [{ fileId: "book", kind: "section", key: "3.1" }],
    });
    expect(writtenRow(sent, "update").syllabus).toHaveLength(1);

    const kept = createMockSupabaseClient({
      assessments: [
        { data: { id: "assessment-1", kind: "short_assessment" }, error: null },
        { data: ASSESSMENT_ROW, error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(kept as never);
    await updateAssessmentAction("assessment-1", { ...SHORT_ASSESSMENT_INPUT });
    expect(writtenRow(kept, "update")).not.toHaveProperty("syllabus");
  });
});
