import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

vi.mock("@/app/protected/teacher/billing-actions", () => ({
  listFamilyOnlinePaymentsAction: vi.fn(),
  getVivaOrderLogAction: vi.fn(),
  getFamilyPaymentLinkAction: vi.fn(),
  createFamilyPaymentLinkAction: vi.fn(),
  deleteFamilyPaymentLinkAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import * as actions from "@/app/protected/teacher/billing-actions";
import {
  FamilyOnlinePayments,
  FamilyPaymentLink,
} from "@/components/teacher-online-payments";

const ORDER = {
  id: "order-1",
  created_at: "2026-11-30T20:40:24Z",
  paid_at: "2026-11-30T20:41:10Z",
  amount: 10,
  kind: "custom" as const,
  via: "portal" as const,
  environment: "demo" as const,
  status: "paid" as const,
  order_code: "5824615842172607",
  viva_transaction_id: "4f3deb40-23ae-402a-a685-d1e654d39d5f",
  last_error: null,
  receipt_id: "receipt-1",
  receiptLabel: "Α-8",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("FamilyOnlinePayments", () => {
  it("renders nothing for a family that never paid online", async () => {
    vi.mocked(actions.listFamilyOnlinePaymentsAction).mockResolvedValue([]);
    const { container } = render(<FamilyOnlinePayments familyId="family-1" />);
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });

  it("lists a payment and shows its log under Details", async () => {
    vi.mocked(actions.listFamilyOnlinePaymentsAction).mockResolvedValue([ORDER]);
    vi.mocked(actions.getVivaOrderLogAction).mockResolvedValue([
      {
        id: "log-1",
        created_at: "2026-11-30T20:41:09Z",
        kind: "settle",
        environment: "demo",
        order_code: ORDER.order_code,
        transaction_id: ORDER.viva_transaction_id,
        http_status: null,
        duration_ms: null,
        success: false,
        error: "Amount mismatch: Viva paid 9.99, order is for 10",
        request_body: { paidCents: 999, expectedCents: 1000 },
        response_body: null,
        response_text: null,
      },
    ]);
    const user = userEvent.setup();
    render(<FamilyOnlinePayments familyId="family-1" />);

    expect(await screen.findByText(/receipt Α-8/)).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Details" }));

    expect(await screen.findByText("Settle")).toBeInTheDocument();
    expect(screen.getByText(/Amount mismatch/)).toBeInTheDocument();
    expect(actions.getVivaOrderLogAction).toHaveBeenCalledWith("order-1");
  });
});

describe("FamilyPaymentLink", () => {
  it("is hidden when online payments are off", async () => {
    vi.mocked(actions.getFamilyPaymentLinkAction).mockResolvedValue({
      enabled: false,
      url: null,
    });
    const { container } = render(<FamilyPaymentLink familyId="family-1" />);
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });

  it("creates a link, then asks in the page before replacing it", async () => {
    vi.mocked(actions.getFamilyPaymentLinkAction).mockResolvedValue({
      enabled: true,
      url: null,
    });
    vi.mocked(actions.createFamilyPaymentLinkAction)
      .mockResolvedValueOnce("http://localhost:3000/pay/first")
      .mockResolvedValueOnce("http://localhost:3000/pay/second");
    const user = userEvent.setup();
    render(<FamilyPaymentLink familyId="family-1" />);

    await user.click(await screen.findByRole("button", { name: "Create payment link" }));
    expect(await screen.findByDisplayValue("http://localhost:3000/pay/first")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New link" }));
    expect(actions.createFamilyPaymentLinkAction).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/current link will stop working/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByDisplayValue("http://localhost:3000/pay/second")).toBeInTheDocument();
  });

  it("revokes only after confirming", async () => {
    vi.mocked(actions.getFamilyPaymentLinkAction).mockResolvedValue({
      enabled: true,
      url: "http://localhost:3000/pay/first",
    });
    vi.mocked(actions.deleteFamilyPaymentLinkAction).mockResolvedValue();
    const user = userEvent.setup();
    render(<FamilyPaymentLink familyId="family-1" />);

    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(actions.deleteFamilyPaymentLinkAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Revoke" }));

    expect(actions.deleteFamilyPaymentLinkAction).toHaveBeenCalledWith("family-1");
    expect(await screen.findByRole("button", { name: "Create payment link" })).toBeInTheDocument();
  });
});
