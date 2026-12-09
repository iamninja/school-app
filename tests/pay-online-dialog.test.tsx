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
  needsFirstName: false,
  needsLastName: false,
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

    expect(screen.queryByLabelText("Οδός")).not.toBeInTheDocument();
    expect(startPayment).toHaveBeenCalledWith({ kind: "balance" }, undefined);
  });

  it("requires the address when the family has none, then sends it", async () => {
    const { startPayment, user } = setup({ needsAddress: true });
    const pay = await screen.findByRole("button", { name: /Πληρωμή 80,00/ });
    expect(pay).toBeDisabled();

    await user.type(screen.getByLabelText("Οδός"), "Ερμού");
    await user.type(screen.getByLabelText("Αριθμός"), "1");
    await user.type(screen.getByLabelText("ΤΚ"), "1056");
    expect(pay).toBeDisabled();
    // Says what's missing once the parent has started typing.
    expect(screen.getByText(/5 ψηφία/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("ΤΚ"), "3");
    await user.type(screen.getByLabelText(/Πόλη/), "Αθήνα");
    expect(pay).toBeEnabled();
    await user.click(pay);

    await waitFor(() =>
      expect(startPayment).toHaveBeenCalledWith(
        { kind: "balance" },
        {
          address: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
          firstName: undefined,
          lastName: undefined,
        },
      ),
    );
  });

  it("requires both name parts when no payer name is on file", async () => {
    const { startPayment, user } = setup({ needsFirstName: true, needsLastName: true });
    const pay = await screen.findByRole("button", { name: /Πληρωμή 80,00/ });
    expect(pay).toBeDisabled();

    await user.type(screen.getByLabelText("Όνομα"), "Γιώργος");
    expect(pay).toBeDisabled();
    await user.type(screen.getByLabelText("Επώνυμο"), "Παπαδόπουλος");
    await user.click(pay);

    await waitFor(() =>
      expect(startPayment).toHaveBeenCalledWith(
        { kind: "balance" },
        { firstName: "Γιώργος", lastName: "Παπαδόπουλος", address: undefined },
      ),
    );
  });

  it("asks only for the missing surname when the first name is on file", async () => {
    const { startPayment, user } = setup({ needsLastName: true });
    const pay = await screen.findByRole("button", { name: /Πληρωμή 80,00/ });

    expect(screen.queryByLabelText("Όνομα")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Επώνυμο"), "Βγενοπούλου");
    await user.click(pay);

    await waitFor(() =>
      expect(startPayment).toHaveBeenCalledWith(
        { kind: "balance" },
        { firstName: undefined, lastName: "Βγενοπούλου", address: undefined },
      ),
    );
  });
});
