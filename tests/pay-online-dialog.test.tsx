import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PayOnlineDialog } from "@/components/pay-online-dialog";
import type { PaymentOptions } from "@/lib/viva/payment-options";

const BASE: PaymentOptions = {
  balanceDue: 80,
  monthlyAmount: 80,
  prepay: [],
  customMin: 1,
  customMax: 2000,
  needsAddress: false,
  needsName: false,
};

function setup(options: Partial<PaymentOptions>) {
  const startPayment = vi.fn(async () => ({
    success: false as const,
    error: "stop here",
  }));
  render(
    <PayOnlineDialog
      defaultOpen
      loadOptions={async () => ({ success: true, data: { ...BASE, ...options } })}
      startPayment={startPayment}
    />,
  );
  return { startPayment, user: userEvent.setup() };
}

describe("PayOnlineDialog - customer details for the receipt", () => {
  it("doesn't ask for anything the family's file already has", async () => {
    const { startPayment, user } = setup({});
    await user.click(await screen.findByRole("button", { name: /Πληρωμή 80,00/ }));

    expect(screen.queryByLabelText(/Διεύθυνση/)).not.toBeInTheDocument();
    expect(startPayment).toHaveBeenCalledWith({ kind: "balance" }, undefined);
  });

  it("requires the address when the family has none, then sends it", async () => {
    const { startPayment, user } = setup({ needsAddress: true });
    const pay = await screen.findByRole("button", { name: /Πληρωμή 80,00/ });
    expect(pay).toBeDisabled();

    await user.type(screen.getByLabelText(/Διεύθυνση/), "Ερμού 1, 10563 Αθήνα");
    expect(pay).toBeEnabled();
    await user.click(pay);

    await waitFor(() =>
      expect(startPayment).toHaveBeenCalledWith(
        { kind: "balance" },
        { address: "Ερμού 1, 10563 Αθήνα", name: undefined },
      ),
    );
  });

  it("requires the name when no payer name is on file", async () => {
    const { startPayment, user } = setup({ needsName: true });
    const pay = await screen.findByRole("button", { name: /Πληρωμή 80,00/ });
    expect(pay).toBeDisabled();

    await user.type(screen.getByLabelText("Ονοματεπώνυμο"), "Γιώργος Παπαδόπουλος");
    await user.click(pay);

    await waitFor(() =>
      expect(startPayment).toHaveBeenCalledWith(
        { kind: "balance" },
        { name: "Γιώργος Παπαδόπουλος", address: undefined },
      ),
    );
  });
});
