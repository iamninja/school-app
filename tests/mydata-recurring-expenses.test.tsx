import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { MyDataRecurringExpenses } from "@/components/mydata-recurring-expenses";
import * as actions from "@/app/protected/teacher/expense-mydata-actions";
import type { MyDataExpenseDocument, RecurringExpense } from "@/lib/types/database";

vi.mock("@/app/protected/teacher/expense-mydata-actions", () => ({
  cancelExpenseDocumentAction: vi.fn(),
  checkProofLinkAction: vi.fn(),
  sendExpenseDocumentAction: vi.fn(),
  deleteExpenseDocumentAction: vi.fn(),
  importExpensesFromMyDataAction: vi.fn(),
  listExpenseMonthsAction: vi.fn(),
  saveExpenseDraftAction: vi.fn(),
  skipExpenseMonthAction: vi.fn(),
  updateRecurringExpenseAction: vi.fn(),
}));

vi.mock("@/lib/push/athens-time", () => ({ athensToday: () => "2026-12-03" }));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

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

const sentAugust: MyDataExpenseDocument = {
  id: "doc-aug",
  recurring_expense_id: "rent",
  period: "2026-08-01",
  seq: 1,
  status: "sent",
  amount: 400,
  payment_date: "2026-08-03",
  proof_reference: null,
  proof_url: "https://drive.google.com/file/aug",
  notes: null,
  series: "S",
  aa: "202608",
  mark: "400000000000001",
  uid: null,
  environment: "production",
  error: null,
  cancellation_mark: null,
  submitted_at: null,
  imported: true,
  lines: [],
};

describe("MyDataRecurringExpenses", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists every month from August 2026 with its status, flagging overdue ones", () => {
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [sentAugust] }} />);

    expect(screen.getByRole("button", { name: "Ενοίκιο, August 2026: Sent" })).toBeInTheDocument();
    // September is in Q3, due 31/10/2026: overdue on 3 December.
    expect(screen.getByRole("button", { name: "Ενοίκιο, September 2026: Missing, overdue" })).toBeInTheDocument();
    // November is in Q4, due 31/01/2027.
    expect(screen.getByRole("button", { name: "Ενοίκιο, November 2026: Missing" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ενοίκιο, December 2026: Missing" })).toBeInTheDocument();
    expect(screen.getByText(/1 past the deadline/)).toBeInTheDocument();
  });

  it("shows a sent month's MARK and proof link", async () => {
    const user = userEvent.setup();
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [sentAugust] }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, August 2026: Sent" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/MARK 400000000000001/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Proof of payment" })).toHaveAttribute(
      "href",
      "https://drive.google.com/file/aug",
    );
    expect(within(dialog).queryByLabelText("Amount (€)")).not.toBeInTheDocument();
  });

  it("saves a draft for a missing month, pre-filled with the usual amount", async () => {
    const user = userEvent.setup();
    vi.mocked(actions.saveExpenseDraftAction).mockResolvedValue({
      ...sentAugust,
      id: "doc-nov",
      period: "2026-11-01",
      status: "draft",
      mark: null,
    });
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [] }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, November 2026: Missing" }));

    expect(screen.getByLabelText("Amount (€)")).toHaveValue("400");
    await user.type(screen.getByLabelText("Proof link (e.g. Google Drive)"), "https://drive.google.com/nov");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() =>
      expect(actions.saveExpenseDraftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          recurringExpenseId: "rent",
          period: "2026-11-01",
          seq: 1,
          lines: [{ label: "Ενοίκιο", e3Code: "E3_585_014", amount: 400 }],
          paymentDate: "2026-11-01",
          proofUrl: "https://drive.google.com/nov",
        }),
      ),
    );
    // The dialog stays open on the saved draft, ready to send.
    expect(await screen.findByRole("button", { name: /Send to myDATA/ })).toBeInTheDocument();
  });

  it("marks a month as having no payment", async () => {
    const user = userEvent.setup();
    vi.mocked(actions.skipExpenseMonthAction).mockResolvedValue({
      ...sentAugust,
      id: "doc-oct",
      period: "2026-10-01",
      status: "skipped",
      mark: null,
      amount: null,
    });
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [] }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, October 2026: Missing" }));
    await user.click(screen.getByRole("button", { name: "No payment this month" }));

    expect(actions.skipExpenseMonthAction).toHaveBeenCalledWith("rent", "2026-10-01");
    expect(await screen.findByRole("button", { name: "Ενοίκιο, October 2026: Skipped" })).toBeInTheDocument();
  });

  it("shows the import result", async () => {
    const user = userEvent.setup();
    vi.mocked(actions.importExpensesFromMyDataAction).mockResolvedValue({
      imported: 1,
      moved: 0,
      alreadyOnFile: 0,
      ignored: 0,
      data: { recurring: [rent], documents: [sentAugust] },
    });
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [] }} />);
    await user.click(screen.getByRole("button", { name: /Import from myDATA/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("myDATA: imported 1 document"));
    expect(screen.getByRole("button", { name: "Ενοίκιο, August 2026: Sent" })).toBeInTheDocument();
  });

  it("starts a new month from the latest document's lines (rent and χαρτόσημο)", async () => {
    const user = userEvent.setup();
    const october = {
      ...sentAugust,
      id: "doc-oct",
      period: "2026-10-01",
      amount: 238.28,
      lines: [
        { label: "Ενοίκιο", e3_code: "E3_585_014", amount: 230 },
        { label: "Χαρτόσημο", e3_code: "E3_585_016", amount: 8.28 },
      ],
    };
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [sentAugust, october] }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, November 2026: Missing" }));

    const amounts = screen.getAllByLabelText("Amount (€)");
    expect(amounts.map((input) => (input as HTMLInputElement).value)).toEqual(["230", "8.28"]);
    expect(screen.getAllByLabelText("Description").map((input) => (input as HTMLInputElement).value)).toEqual([
      "Ενοίκιο",
      "Χαρτόσημο",
    ]);
    expect(screen.getByText(/Total/)).toHaveTextContent("238,28");
  });

  it("sends a saved draft after a confirmation that names the environment", async () => {
    const user = userEvent.setup();
    const draft = {
      ...sentAugust,
      id: "doc-nov",
      period: "2026-11-01",
      status: "draft" as const,
      mark: null,
      aa: null,
      environment: null,
      lines: [{ label: "Ενοίκιο", e3_code: "E3_585_014", amount: 400 }],
    };
    vi.mocked(actions.sendExpenseDocumentAction).mockResolvedValue({
      data: { recurring: [rent], documents: [{ ...draft, status: "sent", mark: "400000000000777", environment: "sandbox" }], environment: "sandbox" },
      error: null,
    });
    render(
      <MyDataRecurringExpenses
        initialData={{ recurring: [{ ...rent, counterpart_afm: "111111111" }], documents: [draft], environment: "sandbox" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, November 2026: Draft" }));
    await user.click(screen.getByRole("button", { name: /Send to myDATA/ }));

    const panel = screen.getByRole("group", { name: "Send this to myDATA?" });
    expect(within(panel).getByText(/sandbox: a test/)).toBeInTheDocument();
    expect(within(panel).getByText("111111111")).toBeInTheDocument();
    expect(within(panel).getByText("202611")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Send to myDATA" }));

    expect(actions.sendExpenseDocumentAction).toHaveBeenCalledWith("doc-nov");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Sent to myDATA"));
    expect(screen.getByText(/Sandbox \(test\) MARK/)).toBeInTheDocument();
  });

  it("cancels a sent document only after confirming", async () => {
    const user = userEvent.setup();
    const sent = { ...sentAugust, environment: "sandbox" as const, imported: false };
    vi.mocked(actions.cancelExpenseDocumentAction).mockResolvedValue({
      recurring: [rent],
      documents: [{ ...sent, status: "cancelled", cancellation_mark: "400000000000999" }],
      environment: "sandbox",
    });
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [sent], environment: "sandbox" }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, August 2026: Sent" }));
    await user.click(screen.getByRole("button", { name: "Cancel in myDATA" }));
    expect(actions.cancelExpenseDocumentAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel it in myDATA" }));

    expect(actions.cancelExpenseDocumentAction).toHaveBeenCalledWith("doc-aug");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Cancelled in myDATA"));
  });

  it("previews each line's myDATA comment and checks the proof link", async () => {
    const user = userEvent.setup();
    vi.mocked(actions.checkProofLinkAction).mockResolvedValue({ status: "private" });
    render(<MyDataRecurringExpenses initialData={{ recurring: [rent], documents: [] }} />);
    await user.click(screen.getByRole("button", { name: "Ενοίκιο, November 2026: Missing" }));

    expect(screen.getByText("Ενοίκιο Νοεμβρίου 2026")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Bank reference"), "F1");
    expect(screen.getByText("Ενοίκιο Νοεμβρίου 2026 - F1")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Proof link (e.g. Google Drive)"), "https://drive.google.com/file/d/x/view");
    expect(await screen.findByText(/Private Google Drive file/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(actions.checkProofLinkAction).toHaveBeenLastCalledWith("https://drive.google.com/file/d/x/view");
  });
});
