import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { IrisPayBox } from "@/components/iris-pay-box";

describe("IrisPayBox", () => {
  it("shows the ΑΦΜ, the payment description and that the receipt is issued by hand", () => {
    render(<IrisPayBox afm="123456789" reference="Οικογένεια Παπαδόπουλος" />);

    expect(screen.getByRole("heading", { name: "Ή πληρωμή με IRIS" })).toBeInTheDocument();
    expect(screen.getByText("123456789")).toBeInTheDocument();
    expect(screen.getByText("Οικογένεια Παπαδόπουλος")).toBeInTheDocument();
    expect(screen.getByText(/μόλις επιβεβαιωθεί η πληρωμή/)).toBeInTheDocument();
  });

  it("omits the description row when there is no surname", () => {
    render(<IrisPayBox afm="123456789" reference={null} />);
    expect(screen.queryByText("Αιτιολογία")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("copies the ΑΦΜ and confirms it", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<IrisPayBox afm="123456789" reference="Οικογένεια Παπαδόπουλος" />);
    await user.click(screen.getByRole("button", { name: "Αντιγραφή: ΑΦΜ" }));

    expect(writeText).toHaveBeenCalledWith("123456789");
    expect(screen.getByText("Αντιγράφηκε")).toBeInTheDocument();
  });
});
