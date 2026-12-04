import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExpectedError } from "@/lib/expected-error";
import {
  assertMyDataProductionAllowed,
  cancelInvoice,
  getActiveMyDataEnvironment,
  sendInvoiceXml,
} from "@/lib/mydata/client";
import { cancelExpenseDocument, submitExpenseDocument } from "@/lib/mydata/submit-expense";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/mydata/client", () => ({
  assertMyDataProductionAllowed: vi.fn(),
  cancelInvoice: vi.fn(),
  getActiveMyDataEnvironment: vi.fn(),
  sendInvoiceXml: vi.fn(),
}));

const rent = {
  id: "rent",
  label: "Ενοίκιο",
  invoice_type: "16.1",
  expense_category: "category2_5",
  e3_code: "E3_585_014",
  counterpart_afm: "111111111",
};

const draft = {
  id: "doc-1",
  recurring_expense_id: "rent",
  period: "2026-11-01",
  seq: 1,
  status: "draft",
  amount: "238.28",
  payment_date: "2026-11-02",
  proof_reference: "REF1",
  mark: null,
  environment: null,
  lines: [
    { label: "Ενοίκιο", e3_code: "E3_585_014", amount: 230 },
    { label: "Χαρτόσημο", e3_code: "E3_585_016", amount: 8.28 },
  ],
};

function client(doc: Record<string, unknown> = draft, expense: Record<string, unknown> = rent) {
  return createMockSupabaseClient({
    mydata_expense_documents: [{ data: doc, error: null }, { data: null, error: null }],
    recurring_expenses: { data: expense, error: null },
    business_profile: { data: { afm: "123456789" }, error: null },
    mydata_submission_log: { data: null, error: null },
  });
}

/** The values of every update() call on a table. */
function updates(mock: ReturnType<typeof client>, table: string) {
  return mock.from.mock.calls.flatMap((call, index) =>
    call[0] === table
      ? (mock.from.mock.results[index].value as { update: { mock: { calls: unknown[][] } } }).update.mock.calls.map(
          (c) => c[0],
        )
      : [],
  );
}

function inserts(mock: ReturnType<typeof client>, table: string) {
  return mock.from.mock.calls.flatMap((call, index) =>
    call[0] === table
      ? (mock.from.mock.results[index].value as { insert: { mock: { calls: unknown[][] } } }).insert.mock.calls.map(
          (c) => c[0],
        )
      : [],
  );
}

describe("submitExpenseDocument", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getActiveMyDataEnvironment).mockResolvedValue("sandbox");
  });

  it("sends the rent's two lines and records the MARK", async () => {
    const mock = client();
    vi.mocked(sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "400001",
      uid: "UID",
      qrUrl: null,
      raw: "<ok/>",
      warning: null,
    });
    await submitExpenseDocument(mock as never, "doc-1");

    const [xml, environment] = vi.mocked(sendInvoiceXml).mock.calls[0];
    expect(environment).toBe("sandbox");
    expect(xml).toContain("<issuer>");
    expect(xml).toContain("<aa>202611</aa>");
    expect(xml).toContain("<totalGrossValue>238.28</totalGrossValue>");
    expect(updates(mock, "mydata_expense_documents")).toEqual([
      expect.objectContaining({ status: "sent", mark: "400001", environment: "sandbox", series: "123456789", aa: "202611" }),
    ]);
    expect(inserts(mock, "mydata_submission_log")).toEqual([
      expect.objectContaining({ expense_document_id: "doc-1", kind: "submit", success: true, mark: "400001" }),
    ]);
  });

  it("marks the document failed and surfaces AADE's rejection", async () => {
    const mock = client();
    vi.mocked(sendInvoiceXml).mockResolvedValue({ ok: false, error: "myDATA rejected the receipt: 313", raw: "<err/>" });
    await expect(submitExpenseDocument(mock as never, "doc-1")).rejects.toThrow("313");
    expect(updates(mock, "mydata_expense_documents")).toEqual([
      expect.objectContaining({ status: "failed", error: "myDATA rejected the document: 313" }),
    ]);
  });

  it("refuses a sent document, lines that don't add up, and rent without an issuer", async () => {
    await expect(
      submitExpenseDocument(client({ ...draft, status: "sent", mark: "400001" }) as never, "doc-1"),
    ).rejects.toThrow("Only a draft");
    await expect(submitExpenseDocument(client({ ...draft, amount: "230.00" }) as never, "doc-1")).rejects.toThrow(
      "don't add up",
    );
    await expect(
      submitExpenseDocument(client(draft, { ...rent, counterpart_afm: null }) as never, "doc-1"),
    ).rejects.toThrow("Setup");
    expect(sendInvoiceXml).not.toHaveBeenCalled();
  });

  it("checks the production guard before sending", async () => {
    vi.mocked(getActiveMyDataEnvironment).mockResolvedValue("production");
    vi.mocked(assertMyDataProductionAllowed).mockImplementation(() => {
      throw new ExpectedError("myDATA production is disabled in this environment");
    });
    const mock = client();
    await expect(submitExpenseDocument(mock as never, "doc-1")).rejects.toThrow("disabled");
    expect(sendInvoiceXml).not.toHaveBeenCalled();
    expect(updates(mock, "mydata_expense_documents")).toEqual([]);
  });
});

describe("cancelExpenseDocument", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(assertMyDataProductionAllowed).mockImplementation(() => undefined);
  });

  const sent = { ...draft, status: "sent", mark: "400001", environment: "sandbox" };

  it("records the cancellation MARK", async () => {
    const mock = client(sent);
    vi.mocked(cancelInvoice).mockResolvedValue({ ok: true, cancellationMark: "400009", raw: "<ok/>" });
    await cancelExpenseDocument(mock as never, "doc-1");
    expect(cancelInvoice).toHaveBeenCalledWith("400001", "sandbox");
    expect(updates(mock, "mydata_expense_documents")).toEqual([
      expect.objectContaining({ status: "cancelled", cancellation_mark: "400009" }),
    ]);
    expect(inserts(mock, "mydata_submission_log")).toEqual([
      expect.objectContaining({ kind: "cancel", success: true, mark: "400009" }),
    ]);
  });

  it("refuses a document from the other environment, and leaves it alone when AADE refuses", async () => {
    await expect(
      cancelExpenseDocument(client({ ...sent, environment: "production" }) as never, "doc-1"),
    ).rejects.toThrow("production environment");
    expect(cancelInvoice).not.toHaveBeenCalled();

    const mock = client(sent);
    vi.mocked(cancelInvoice).mockResolvedValue({ ok: false, error: "myDATA refused the cancellation: x", raw: "" });
    await expect(cancelExpenseDocument(mock as never, "doc-1")).rejects.toThrow("refused");
    expect(updates(mock, "mydata_expense_documents")).toEqual([]);
  });

  it("only cancels sent documents", async () => {
    await expect(cancelExpenseDocument(client(draft) as never, "doc-1")).rejects.toThrow("Only a document sent");
  });
});
