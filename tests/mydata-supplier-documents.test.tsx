import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { listMyDataDocumentsAction } from "@/app/protected/teacher/mydata-documents-actions";
import { MyDataSupplierDocuments } from "@/components/mydata-supplier-documents";
import type { SupplierDocument } from "@/lib/mydata/expense-classification";
import type { Expense } from "@/lib/types/database";

vi.mock("@/app/protected/teacher/mydata-documents-actions", () => ({
  listMyDataDocumentsAction: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

function supplierDocument(values: Partial<SupplierDocument>): SupplierDocument {
  return {
    uid: "U",
    mark: "1",
    issuerVatNumber: "111111111",
    counterpartVatNumber: "222222222",
    issueDate: "2026-10-01",
    series: "A",
    aa: "1",
    invoiceType: "2.1",
    currency: "EUR",
    totalNetValue: 10,
    totalVatAmount: 2.4,
    totalGrossValue: 12.4,
    paymentMethods: [],
    qrCodeUrl: null,
    downloadingInvoiceUrl: null,
    cancelledByMark: null,
    status: "needed",
    statusNote: null,
    ...values,
  };
}

const expense: Expense = {
  id: "expense-1",
  expense_date: "2026-08-21",
  supplier_name: "Βιβλιοπωλείο",
  supplier_afm: "111111111",
  description: "Βιβλία",
  amount: 45.5,
  vat_amount: null,
  category: null,
  payment_method: null,
  notes: null,
  created_at: "2026-08-21T00:00:00Z",
};

async function check(documents: SupplierDocument[], expenses: Expense[] = []) {
  const user = userEvent.setup();
  vi.mocked(listMyDataDocumentsAction).mockResolvedValue(documents);
  render(<MyDataSupplierDocuments expenses={expenses} />);
  await user.click(screen.getByRole("button", { name: /check mydata/i }));
  await screen.findByRole("button", { name: /^All \(/ });
  return user;
}

describe("MyDataSupplierDocuments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens on what needs attention, with everything one click away", async () => {
    const user = await check([
      supplierDocument({ mark: "101" }),
      supplierDocument({ mark: "102", status: "check", statusNote: "Only in the E3" }),
      supplierDocument({ mark: "103", status: "characterized" }),
    ]);

    expect(
      screen.getByRole("button", { name: "Needs characterization (2)" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("101")).toBeInTheDocument();
    expect(screen.getByText("Only in the E3")).toBeInTheDocument();
    expect(screen.queryByText("103")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All (3)" }));
    expect(screen.getByText("103")).toBeInTheDocument();
    expect(screen.getByText("Characterized")).toBeInTheDocument();
  });

  it("says so when nothing needs characterization", async () => {
    await check([supplierDocument({ status: "characterized" })]);
    expect(
      screen.getByText("Nothing needs characterization in this period."),
    ).toBeInTheDocument();
  });

  it("names a supplier from the logged expenses, else shows the ΑΦΜ", async () => {
    await check(
      [
        supplierDocument({ mark: "101" }),
        supplierDocument({ mark: "102", issuerVatNumber: "333333333" }),
      ],
      [expense],
    );
    expect(screen.getByText("Βιβλιοπωλείο")).toBeInTheDocument();
    expect(screen.getByText("111111111")).toBeInTheDocument();
    expect(screen.getByText("333333333")).toBeInTheDocument();
  });

  it("clears the old list when a later check fails", async () => {
    const user = await check([supplierDocument({ mark: "101" })]);
    vi.mocked(listMyDataDocumentsAction).mockRejectedValue(new Error("down"));
    await user.click(screen.getByRole("button", { name: /check mydata/i }));
    await waitFor(() =>
      expect(screen.queryByText("101")).not.toBeInTheDocument(),
    );
  });
});
