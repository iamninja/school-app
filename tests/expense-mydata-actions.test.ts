import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import { requestTransmittedDocs } from "@/lib/mydata/client";
import { cancelExpenseDocument, submitExpenseDocument } from "@/lib/mydata/submit-expense";
import {
  cancelExpenseDocumentAction,
  checkProofLinkAction,
  deleteExpenseDocumentAction,
  importExpensesFromMyDataAction,
  sendExpenseDocumentAction,
  listExpenseMonthsAction,
  saveExpenseDraftAction,
  skipExpenseMonthAction,
  updateRecurringExpenseAction,
} from "@/app/protected/teacher/expense-mydata-actions";
import { parseExpenseLines, periodFromAa, planExpenseImport, type FoundExpenseDocument } from "@/lib/mydata/expense-import";
import type { MyDataExpenseDocument, RecurringExpense } from "@/lib/types/database";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/require-teacher", () => ({ requireTeacher: vi.fn() }));
vi.mock("@/lib/mydata/client", () => ({
  requestTransmittedDocs: vi.fn(),
  getActiveMyDataEnvironment: vi.fn(async () => "sandbox"),
}));
vi.mock("@/lib/mydata/submit-expense", () => ({
  submitExpenseDocument: vi.fn(),
  cancelExpenseDocument: vi.fn(),
}));

const rent: RecurringExpense = {
  id: "rent",
  kind: "rent",
  label: "Ενοίκιο",
  invoice_type: "16.1",
  expense_category: "category2_5",
  e3_code: "E3_585_014",
  counterpart_afm: null,
  counterpart_name: null,
  default_amount: 400,
  starts_on: "2026-08-01",
  active: true,
};
const efka: RecurringExpense = { ...rent, id: "efka", kind: "efka", label: "e-ΕΦΚΑ", invoice_type: "14.5", e3_code: "E3_585_007" };

function doc(overrides: Partial<MyDataExpenseDocument>): MyDataExpenseDocument {
  return {
    id: "doc-1",
    recurring_expense_id: "rent",
    period: "2026-08-01",
    seq: 1,
    status: "draft",
    amount: 400,
    payment_date: "2026-08-03",
    proof_reference: "REF1",
    proof_url: null,
    notes: null,
    series: null,
    aa: null,
    mark: null,
    uid: null,
    environment: null,
    error: null,
    cancellation_mark: null,
    submitted_at: null,
    imported: false,
    lines: [],
    ...overrides,
  };
}

function found(overrides: Partial<FoundExpenseDocument>): FoundExpenseDocument {
  return {
    mark: "400000000000001",
    uid: "UID1",
    invoiceType: "16.1",
    issueDate: "2026-08-03",
    totalGrossValue: 400,
    series: "S",
    aa: "202608",
    cancelledByMark: null,
    rawXml: "<invoice/>",
    ...overrides,
  };
}

describe("planExpenseImport", () => {
  it("fills the month's open draft, keeping its proof, rather than adding a row", () => {
    const plan = planExpenseImport([found({})], [rent], [doc({})]);
    expect(plan.changes).toEqual([
      expect.objectContaining({ kind: "update", id: "doc-1", values: expect.objectContaining({ status: "sent", mark: "400000000000001", imported: true, environment: "production" }) }),
    ]);
    expect(plan.changes[0].values).not.toHaveProperty("proof_reference");
  });

  it("adds a new row with the next seq when the month is already sent", () => {
    const plan = planExpenseImport(
      [found({ mark: "400000000000002", issueDate: "2026-08-20" })],
      [rent],
      [doc({ status: "sent", mark: "400000000000001" })],
    );
    expect(plan.changes).toEqual([
      { kind: "insert", values: expect.objectContaining({ recurring_expense_id: "rent", period: "2026-08-01", seq: 2 }) },
    ]);
  });

  it("ignores MARKs already on file and other document types, and gives two in one month distinct seqs", () => {
    const plan = planExpenseImport(
      [
        found({ mark: "400000000000001" }),
        found({ mark: "400000000000009", invoiceType: "1.1" }),
        found({ mark: "400000000000003", invoiceType: "14.5", issueDate: "2026-09-30" }),
        found({ mark: "400000000000004", invoiceType: "14.5", issueDate: "2026-09-10" }),
      ],
      [rent, efka],
      [doc({ status: "sent", mark: "400000000000001" })],
    );
    expect(plan.alreadyOnFile).toBe(1);
    expect(plan.ignored).toBe(1);
    expect(plan.changes.map((c) => (c.values as Record<string, unknown>).seq)).toEqual([1, 2]);
    expect(plan.changes.map((c) => (c.values as Record<string, unknown>).mark)).toEqual(["400000000000004", "400000000000003"]);
  });

  it("reads the month (and seq) from the AA", () => {
    expect(periodFromAa("202608")).toEqual({ period: "2026-08-01", seq: null });
    expect(periodFromAa("20260802")).toEqual({ period: "2026-08-01", seq: 2 });
    expect(periodFromAa("1")).toBeNull();
    expect(periodFromAa("202613")).toBeNull();
    expect(periodFromAa(null)).toBeNull();
  });

  it("files a payment made in the next month under the month in its AA", () => {
    const plan = planExpenseImport([found({ aa: "202608", issueDate: "2026-09-14" })], [rent], []);
    expect(plan.changes).toEqual([
      { kind: "insert", values: expect.objectContaining({ period: "2026-08-01", seq: 1, payment_date: "2026-09-14" }) },
    ]);
  });

  it("uses NN from a YYYYMMNN AA as the seq, and the issue date when the AA isn't a month", () => {
    const plan = planExpenseImport(
      [found({ mark: "400000000000002", aa: "20260802" }), found({ mark: "400000000000003", aa: "7", issueDate: "2026-10-05" })],
      [rent],
      [],
    );
    expect(plan.changes.map((c) => [(c.values as Record<string, unknown>).period, (c.values as Record<string, unknown>).seq])).toEqual([
      ["2026-08-01", 2],
      ["2026-10-01", 1],
    ]);
  });

  it("moves documents already on file to the month in their AA, shifting a chain of months", () => {
    // What the first live import did: by payment date, Aug and Sep landed in Sep and Oct.
    const existing = [
      doc({ id: "sep", period: "2026-09-01", status: "sent", mark: "400000000000001", aa: "202608", imported: true }),
      doc({ id: "oct", period: "2026-10-01", status: "sent", mark: "400000000000002", aa: "202609", imported: true }),
    ];
    const plan = planExpenseImport(
      [
        found({ mark: "400000000000002", aa: "202609", issueDate: "2026-10-14" }),
        found({ mark: "400000000000001", aa: "202608", issueDate: "2026-09-14" }),
      ],
      [rent],
      existing,
    );
    expect(plan.alreadyOnFile).toBe(2);
    expect(plan.changes).toEqual([
      { kind: "move", id: "sep", values: { period: "2026-08-01", seq: 1 } },
      { kind: "move", id: "oct", values: { period: "2026-09-01", seq: 1 } },
    ]);
  });

  it("leaves a document on file alone when its month already matches its AA", () => {
    const plan = planExpenseImport(
      [found({ aa: "202608", issueDate: "2026-09-02" })],
      [rent],
      [doc({ status: "sent", mark: "400000000000001", aa: "202608" })],
    );
    expect(plan.changes).toEqual([]);
    expect(plan.alreadyOnFile).toBe(1);
  });

  const rentXml = (first: string, second: string) => `<invoice>
      <invoiceDetails>
        <lineNumber>1</lineNumber>
        <netValue>230</netValue>
        <lineComments>${first}</lineComments>
        <expensesClassification>
          <ecls:classificationType>E3_585_014</ecls:classificationType>
          <ecls:amount>230.00</ecls:amount>
        </expensesClassification>
      </invoiceDetails>
      <invoiceDetails>
        <lineNumber>2</lineNumber>
        <netValue>8.28</netValue>
        <lineComments>${second}</lineComments>
        <expensesClassification>
          <ecls:classificationType>E3_585_016</ecls:classificationType>
          <ecls:amount>8.28</ecls:amount>
        </expensesClassification>
      </invoiceDetails>
      <invoiceSummary><expensesClassification><ecls:classificationType>E3_585_014</ecls:classificationType></expensesClassification></invoiceSummary>
    </invoice>`;

  it("reads each line's amount, E3 code and label from the document's XML", () => {
    expect(parseExpenseLines(rentXml("Ενοίκιο Οκτωβρίου - REF1", "Χαρτόσημο - REF1"), rent)).toEqual([
      { label: "Ενοίκιο", e3_code: "E3_585_014", amount: 230 },
      { label: "Χαρτόσημο", e3_code: "E3_585_016", amount: 8.28 },
    ]);
    // A comment that is only a bank reference falls back to the expense's label.
    expect(parseExpenseLines(rentXml("REF1", "REF1"), rent).map((l) => l.label)).toEqual(["Ενοίκιο", "Λοιπά"]);
    expect(
      parseExpenseLines(rentXml("Κοινόχρηστα Αυγούστου 2026 - EB1", "x"), rent)[0].label,
    ).toBe("Κοινόχρηστα");
  });

  it("stores the lines on new rows and fills them on rows already on file", () => {
    const xml = rentXml("Ενοίκιο Οκτωβρίου - REF1", "Χαρτόσημο - REF1");
    const fresh = planExpenseImport([found({ rawXml: xml })], [rent], []);
    expect(fresh.changes[0].values).toMatchObject({ lines: [expect.objectContaining({ amount: 230 }), expect.objectContaining({ amount: 8.28 })] });

    const onFile = planExpenseImport(
      [found({ rawXml: xml, aa: "202608" })],
      [rent],
      [doc({ status: "sent", mark: "400000000000001", aa: "202608" })],
    );
    expect(onFile.changes).toEqual([{ kind: "fill", id: "doc-1", values: { lines: expect.any(Array) } }]);
  });

  it("takes an empty counterpart ΑΦΜ from the issuer, and leaves a set one alone", () => {
    const withIssuer = found({ issuerVatNumber: "111111111" });
    expect(planExpenseImport([withIssuer], [rent], []).issuers).toEqual([{ id: "rent", counterpartAfm: "111111111" }]);
    expect(planExpenseImport([withIssuer], [{ ...rent, counterpart_afm: "111111111" }], []).issuers).toEqual([]);
  });

  it("imports a cancelled document as cancelled", () => {
    const plan = planExpenseImport([found({ cancelledByMark: "400000000000099" })], [rent], []);
    expect(plan.changes[0].values).toMatchObject({ status: "cancelled", cancellation_mark: "400000000000099" });
  });
});

describe("recurring expense actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("refuse anyone who isn't the teacher", async () => {
    vi.mocked(createClient).mockResolvedValue(createMockSupabaseClient({}) as never);
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Forbidden"));
    await expect(listExpenseMonthsAction()).rejects.toThrow("Forbidden");
    await expect(skipExpenseMonthAction("rent", "2026-08-01")).rejects.toThrow("Forbidden");
  });

  it("list converts amounts to numbers", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        recurring_expenses: { data: [{ ...rent, default_amount: "400.00" }], error: null },
        mydata_expense_documents: { data: [{ ...doc({}), amount: "400.00" }], error: null },
      }) as never,
    );
    const result = await listExpenseMonthsAction();
    expect(result.recurring[0].default_amount).toBe(400);
    expect(result.documents[0].amount).toBe(400);
  });

  it("only accept https proof links", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({ mydata_expense_documents: { data: null, error: null } }) as never,
    );
    const base = { recurringExpenseId: "rent", period: "2026-08-01", lines: [{ label: "Ενοίκιο", e3Code: "E3_585_014", amount: 400 }], paymentDate: "2026-08-03" };
    await expect(saveExpenseDraftAction({ ...base, proofUrl: "http://drive.google.com/x" })).rejects.toThrow(ExpectedError);
    await expect(saveExpenseDraftAction({ ...base, proofUrl: "javascript:alert(1)" })).rejects.toThrow(ExpectedError);
  });

  it("check the lines and refuse a payment date in the future", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({ mydata_expense_documents: { data: null, error: null } }) as never,
    );
    const base = { recurringExpenseId: "rent", period: "2026-08-01", paymentDate: "2026-08-03" };
    await expect(saveExpenseDraftAction({ ...base, lines: [] })).rejects.toThrow("at least one line");
    await expect(
      saveExpenseDraftAction({ ...base, lines: [{ label: "Ενοίκιο", e3Code: "E3_999_999", amount: 1 }] }),
    ).rejects.toThrow("E3 code");
    await expect(
      saveExpenseDraftAction({ ...base, lines: [{ label: " ", e3Code: "E3_585_014", amount: 1 }] }),
    ).rejects.toThrow("description");
    await expect(
      saveExpenseDraftAction({ ...base, lines: [{ label: "Ενοίκιο", e3Code: "E3_585_014", amount: 0 }] }),
    ).rejects.toThrow("greater than zero");
    await expect(
      saveExpenseDraftAction({ ...base, paymentDate: "2099-01-01", lines: [{ label: "Ενοίκιο", e3Code: "E3_585_014", amount: 1 }] }),
    ).rejects.toThrow("future");
  });

  it("save a draft with the cleaned-up fields", async () => {
    const client = createMockSupabaseClient({
      mydata_expense_documents: [
        { data: null, error: null },
        { data: doc({ proof_url: "https://drive.google.com/x" }), error: null },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    await saveExpenseDraftAction({
      recurringExpenseId: "rent",
      period: "2026-08-01",
      lines: [
        { label: " Ενοίκιο ", e3Code: "E3_585_014", amount: 230.004 },
        { label: "Χαρτόσημο", e3Code: "E3_585_016", amount: 8.28 },
      ],
      paymentDate: "2026-08-03",
      proofReference: "  REF1 ",
      proofUrl: " https://drive.google.com/x ",
    });
    const builder = client.from.mock.results[1].value;
    expect(builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "draft",
        amount: 238.28,
        lines: [
          { label: "Ενοίκιο", e3_code: "E3_585_014", amount: 230 },
          { label: "Χαρτόσημο", e3_code: "E3_585_016", amount: 8.28 },
        ],
        proof_reference: "REF1",
        proof_url: "https://drive.google.com/x",
        seq: 1,
      }),
    );
  });

  it("won't edit or skip a month already in myDATA", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        mydata_expense_documents: { data: doc({ status: "sent", mark: "400000000000001" }), error: null },
      }) as never,
    );
    await expect(skipExpenseMonthAction("rent", "2026-08-01")).rejects.toThrow(/already in myDATA/);
    await expect(
      saveExpenseDraftAction({
        recurringExpenseId: "rent",
        period: "2026-08-01",
        lines: [{ label: "Ενοίκιο", e3Code: "E3_585_014", amount: 1 }],
        paymentDate: "2026-08-03",
      }),
    ).rejects.toThrow(/already in myDATA/);
    await expect(deleteExpenseDocumentAction("doc-1")).rejects.toThrow(/already in myDATA/);
  });

  it("validate the counterpart ΑΦΜ and the usual amount", async () => {
    vi.mocked(createClient).mockResolvedValue(createMockSupabaseClient({}) as never);
    await expect(updateRecurringExpenseAction("rent", { counterpartAfm: "12345" })).rejects.toThrow("9 digits");
    await expect(updateRecurringExpenseAction("rent", { defaultAmount: -5 })).rejects.toThrow(ExpectedError);
  });

  it("import surfaces a myDATA failure and writes nothing", async () => {
    const client = createMockSupabaseClient({
      recurring_expenses: { data: [rent], error: null },
      mydata_expense_documents: { data: [], error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(requestTransmittedDocs).mockResolvedValue({ ok: false, error: "myDATA rejected the credentials", raw: "" });
    await expect(importExpensesFromMyDataAction()).rejects.toThrow("myDATA rejected the credentials");
    expect(requestTransmittedDocs).toHaveBeenCalledWith(
      expect.objectContaining({ dateFrom: "01/08/2026", environment: "production" }),
    );
  });

  it("import writes the planned rows", async () => {
    const client = createMockSupabaseClient({
      recurring_expenses: { data: [rent], error: null },
      mydata_expense_documents: { data: [], error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(requestTransmittedDocs).mockResolvedValue({
      ok: true,
      documents: [
        {
          ...found({}),
          uid: "UID1",
          issuerVatNumber: null,
          counterpartVatNumber: null,
          currency: "EUR",
          totalNetValue: 400,
          totalVatAmount: 0,
          paymentMethods: [],
          qrCodeUrl: null,
          downloadingInvoiceUrl: null,
        },
      ],
    } as never);
    const result = await importExpensesFromMyDataAction();
    expect(result.imported).toBe(1);
    const inserts = client.from.mock.results.flatMap(
      (r) => (r.value as { insert: { mock: { calls: unknown[][] } } }).insert.mock.calls,
    );
    expect(inserts).toEqual([[expect.objectContaining({ mark: "400000000000001", period: "2026-08-01", seq: 1 })]]);
  });

  it("import parks a moved document on a spare seq before moving it", async () => {
    const client = createMockSupabaseClient({
      recurring_expenses: { data: [rent], error: null },
      mydata_expense_documents: {
        data: [doc({ id: "sep", period: "2026-09-01", status: "sent", mark: "400000000000001", aa: "202608", imported: true })],
        error: null,
      },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(requestTransmittedDocs).mockResolvedValue({
      ok: true,
      documents: [{ ...found({ aa: "202608", issueDate: "2026-09-14" }) }],
    } as never);
    const result = await importExpensesFromMyDataAction();
    expect(result).toMatchObject({ imported: 0, moved: 1, alreadyOnFile: 1 });
    const updates = client.from.mock.results.flatMap(
      (r) => (r.value as { update: { mock: { calls: unknown[][] } } }).update.mock.calls.map((call) => call[0]),
    );
    expect(updates).toEqual([
      expect.objectContaining({ seq: 99 }),
      expect.objectContaining({ period: "2026-08-01", seq: 1 }),
    ]);
  });

  it("send returns AADE's rejection with the reloaded months, and the environment", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        recurring_expenses: { data: [rent], error: null },
        mydata_expense_documents: { data: [doc({ status: "failed", error: "rejected" })], error: null },
      }) as never,
    );
    vi.mocked(submitExpenseDocument).mockRejectedValue(new ExpectedError("myDATA rejected the receipt: bad"));
    const result = await sendExpenseDocumentAction("doc-1");
    expect(result.error).toBe("myDATA rejected the receipt: bad");
    expect(result.data.documents[0].status).toBe("failed");
    expect(result.data.environment).toBe("sandbox");
  });

  it("send and cancel are teacher-only, and an unexpected error is not swallowed", async () => {
    vi.mocked(createClient).mockResolvedValue(createMockSupabaseClient({}) as never);
    vi.mocked(submitExpenseDocument).mockRejectedValue(new Error("boom"));
    await expect(sendExpenseDocumentAction("doc-1")).rejects.toThrow("boom");
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Forbidden"));
    await expect(sendExpenseDocumentAction("doc-1")).rejects.toThrow("Forbidden");
    await expect(cancelExpenseDocumentAction("doc-1")).rejects.toThrow("Forbidden");
    expect(cancelExpenseDocument).not.toHaveBeenCalled();
  });

  it("checks a proof link anonymously, and never fetches a non-Drive link", async () => {
    vi.mocked(createClient).mockResolvedValue(createMockSupabaseClient({}) as never);
    const fetchMock = vi.fn(async () => ({
      url: "https://accounts.google.com/v3/signin/identifier",
      status: 200,
      body: null,
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await checkProofLinkAction("https://example.com/statement.pdf")).toEqual({ status: "not_drive" });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await checkProofLinkAction(" https://drive.google.com/file/d/abc/view ")).toEqual({ status: "private" });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://drive.google.com/file/d/abc/view",
        expect.objectContaining({ credentials: "omit" }),
      );
      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await checkProofLinkAction("https://drive.google.com/file/d/abc/view")).toEqual({ status: "unreachable" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
