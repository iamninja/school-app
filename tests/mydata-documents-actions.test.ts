import { describe, expect, it, vi, beforeEach } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import {
  requestDocs,
  requestE3ExpenseMarks,
  requestExpenseClassifications,
} from "@/lib/mydata/client";
import {
  listMyDataDocumentsAction,
  lookUpSupplierNamesAction,
} from "@/app/protected/teacher/mydata-documents-actions";
import { lookUpBusinessNames } from "@/lib/vies";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/auth/require-teacher", () => ({
  requireTeacher: vi.fn(),
}));

vi.mock("@/lib/mydata/client", () => ({
  requestDocs: vi.fn(),
  requestE3ExpenseMarks: vi.fn(),
  requestExpenseClassifications: vi.fn(),
}));

vi.mock("@/lib/vies", () => ({
  lookUpBusinessNames: vi.fn(async () => ({})),
}));

const sampleInvoice = {
  uid: "U1",
  mark: "500",
  issuerVatNumber: "123456789",
  counterpartVatNumber: "987654321",
  issueDate: "2026-08-24",
  series: "A",
  aa: "12",
  invoiceType: "2.1",
  currency: "EUR",
  totalNetValue: 7.5,
  totalVatAmount: 1.8,
  totalGrossValue: 9.3,
  paymentMethods: [{ type: 7, amount: 9.3 }],
  qrCodeUrl: null,
  downloadingInvoiceUrl: null,
  cancelledByMark: null,
};

const RANGE = { dateFrom: "2026-08-01", dateTo: "2026-08-24" };

function received(invoices = [sampleInvoice]) {
  return { ok: true as const, invoices, classifications: [] };
}

describe("listMyDataDocumentsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}, { id: "teacher-1" }) as never,
    );
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
    vi.mocked(requestDocs).mockResolvedValue(received());
    vi.mocked(requestExpenseClassifications).mockResolvedValue({
      ok: true,
      classifications: [],
    });
    vi.mocked(requestE3ExpenseMarks).mockResolvedValue({ ok: true, marks: [] });
  });

  it("refuses an unauthenticated caller before calling myDATA", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}, null) as never,
    );

    await expect(listMyDataDocumentsAction(RANGE)).rejects.toThrow(
      "Not authenticated",
    );
    expect(requestDocs).not.toHaveBeenCalled();
  });

  it("refuses a non-teacher before calling myDATA", async () => {
    vi.mocked(requireTeacher).mockRejectedValue(
      new Error("Not authorized as a teacher"),
    );

    await expect(listMyDataDocumentsAction(RANGE)).rejects.toThrow(
      "Not authorized as a teacher",
    );
    expect(requestDocs).not.toHaveBeenCalled();
  });

  it.each([
    [{ dateFrom: "", dateTo: "2026-08-24" }, "Pick both dates"],
    [{ dateFrom: "2026-08-01", dateTo: "" }, "Pick both dates"],
    [
      { dateFrom: "2026-08-25", dateTo: "2026-08-24" },
      "The first date must be before the last one",
    ],
  ])("refuses the range %o", async (range, message) => {
    await expect(listMyDataDocumentsAction(range)).rejects.toThrow(message);
    expect(requestDocs).not.toHaveBeenCalled();
  });

  it("asks production for the documents and both characterization sources", async () => {
    await listMyDataDocumentsAction(RANGE);

    expect(requestDocs).toHaveBeenCalledWith({
      mark: "0",
      dateFrom: "01/08/2026",
      dateTo: "24/08/2026",
      environment: "production",
    });
    // Exclusive bound: one below the oldest document.
    expect(requestExpenseClassifications).toHaveBeenCalledWith({
      mark: "499",
      environment: "production",
    });
    expect(requestE3ExpenseMarks).toHaveBeenCalledWith({
      dateFrom: "01/08/2026",
      dateTo: "24/08/2026",
      environment: "production",
    });
  });

  it("returns each document with its status", async () => {
    vi.mocked(requestDocs).mockResolvedValue(
      received([sampleInvoice, { ...sampleInvoice, mark: "501" }]),
    );
    vi.mocked(requestExpenseClassifications).mockResolvedValue({
      ok: true,
      classifications: [
        { invoiceMark: "501", classificationMark: "600", transactionMode: null },
      ],
    });
    vi.mocked(requestE3ExpenseMarks).mockResolvedValue({
      ok: true,
      marks: ["501"],
    });

    const result = await listMyDataDocumentsAction(RANGE);
    expect(result.map((doc) => [doc.mark, doc.status])).toEqual([
      ["500", "needed"],
      ["501", "characterized"],
    ]);
  });

  it("stops after the first read when there are no documents", async () => {
    vi.mocked(requestDocs).mockResolvedValue(received([]));

    expect(await listMyDataDocumentsAction(RANGE)).toEqual([]);
    expect(requestExpenseClassifications).not.toHaveBeenCalled();
    expect(requestE3ExpenseMarks).not.toHaveBeenCalled();
  });

  it("throws when any of the three reads fails, never a partial list", async () => {
    vi.mocked(requestE3ExpenseMarks).mockResolvedValueOnce({
      ok: false,
      error: "E3 down",
    });
    await expect(listMyDataDocumentsAction(RANGE)).rejects.toThrow("E3 down");

    vi.mocked(requestExpenseClassifications).mockResolvedValueOnce({
      ok: false,
      error: "Transmitted down",
    });
    await expect(listMyDataDocumentsAction(RANGE)).rejects.toThrow(
      "Transmitted down",
    );

    vi.mocked(requestDocs).mockResolvedValueOnce({
      ok: false,
      error: 'No "user_id" credential set for production',
    });
    await expect(listMyDataDocumentsAction(RANGE)).rejects.toThrow(
      'No "user_id" credential set for production',
    );
  });
});

describe("lookUpSupplierNamesAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}, { id: "teacher-1" }) as never,
    );
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("refuses a non-teacher before calling VIES", async () => {
    vi.mocked(requireTeacher).mockRejectedValue(
      new Error("Not authorized as a teacher"),
    );
    await expect(lookUpSupplierNamesAction(["111111111"])).rejects.toThrow(
      "Not authorized as a teacher",
    );
    expect(lookUpBusinessNames).not.toHaveBeenCalled();
  });

  it("looks up each well-formed ΑΦΜ once, up to the limit", async () => {
    await lookUpSupplierNamesAction([
      "111111111",
      "111111111",
      "../../x",
      "12345678",
    ]);
    expect(lookUpBusinessNames).toHaveBeenCalledWith(["111111111"]);

    const many = Array.from({ length: 60 }, (_, i) => String(100000000 + i));
    await lookUpSupplierNamesAction(many);
    expect(vi.mocked(lookUpBusinessNames).mock.calls[1][0]).toHaveLength(50);
  });
});
