import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { TeacherBusinessSettings } from "@/components/teacher-business-settings";
import * as businessActions from "@/app/protected/teacher/business-settings-actions";

vi.mock("@/app/protected/teacher/business-settings-actions", () => ({
  getBusinessSettingsAction: vi.fn(),
  updateBusinessProfileAction: vi.fn(),
  updateIntegrationSettingsAction: vi.fn(),
  setCredentialAction: vi.fn(),
  deleteCredentialAction: vi.fn(),
  checkMyDataMarkAction: vi.fn(),
}));

// The Viva status card loads its own data; covered in teacher-viva-status.test.tsx.
vi.mock("@/components/teacher-viva-status", () => ({
  TeacherVivaStatus: () => null,
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const profile = {
  id: 1,
  business_name: "Modus",
  afm: "123456789",
  doy: "Α ΑΘΗΝΩΝ",
  activity_code: "85.59",
  address: "Οδός 1",
  street_number: null,
  city: "Αθήνα",
  postal_code: "12345",
  phone: "2100000000",
  updated_at: "2026-08-20T00:00:00Z",
};

describe("TeacherBusinessSettings demo receipt preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("previews the demo receipt with the current saved business details", async () => {
    const user = userEvent.setup();
    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /preview demo receipt/i }),
    );

    expect(
      screen.getByText(/ΔΕΙΓΜΑ — ΔΕΝ ΑΠΟΤΕΛΕΙ ΠΡΑΓΜΑΤΙΚΟ ΠΑΡΑΣΤΑΤΙΚΟ/),
    ).toBeInTheDocument();
    // "Modus" appears twice: the logo wordmark and the business name line.
    expect(screen.getAllByText("Modus")).toHaveLength(2);
    expect(screen.getByText(/ΑΦΜ: 123456789/)).toBeInTheDocument();
  });

  it("splits a street number off an old one-line street for checking", () => {
    render(
      <TeacherBusinessSettings
        initialProfile={{ ...profile, address: "Ερμού 12", street_number: null }}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    expect(screen.getByLabelText(/^street$/i)).toHaveValue("Ερμού");
    expect(screen.getByLabelText(/street number/i)).toHaveValue("12");
  });

  it("shows a saved street number as it is", () => {
    render(
      <TeacherBusinessSettings
        initialProfile={{ ...profile, address: "Οδός 1", street_number: "5Α" }}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    expect(screen.getByLabelText(/^street$/i)).toHaveValue("Οδός 1");
    expect(screen.getByLabelText(/street number/i)).toHaveValue("5Α");
  });

  it("reflects unsaved edits to the business name in the preview", async () => {
    const user = userEvent.setup();
    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    const nameInput = screen.getByLabelText(/business name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Edited Name");
    await user.click(
      screen.getByRole("button", { name: /preview demo receipt/i }),
    );

    expect(screen.getByText("Edited Name")).toBeInTheDocument();
    expect(businessActions.updateBusinessProfileAction).not.toHaveBeenCalled();
  });

  it("returns to the Business tab from the preview", async () => {
    const user = userEvent.setup();
    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /preview demo receipt/i }),
    );
    await user.click(screen.getByRole("button", { name: /back to business/i }));

    expect(screen.getByText("Business details")).toBeInTheDocument();
  });
});

describe("TeacherBusinessSettings - check a myDATA MARK", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the raw AADE response after checking a MARK", async () => {
    const user = userEvent.setup();
    vi.mocked(businessActions.checkMyDataMarkAction).mockResolvedValue({
      ok: true,
      mark: "400015102490640",
      uid: "some-uid",
      qrUrl: null,
      raw: "<RequestedDoc>only a stub, not a real AADE response</RequestedDoc>",
      warning: null,
      verification: { found: false, invoiceType: null, grossValue: null },
    });

    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    await user.type(
      screen.getByPlaceholderText("MARK"),
      "400015102490640",
    );
    await user.click(screen.getByRole("button", { name: "Check" }));

    expect(businessActions.checkMyDataMarkAction).toHaveBeenCalledWith(
      "400015102490640",
      "production",
    );
    expect(
      await screen.findByText(/not found in aade/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "<RequestedDoc>only a stub, not a real AADE response</RequestedDoc>",
      ),
    ).toBeInTheDocument();
  });

  it("refuses to check without a MARK entered", async () => {
    const user = userEvent.setup();
    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[]}
        initialCredentialStatuses={{}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Check" }));

    expect(businessActions.checkMyDataMarkAction).not.toHaveBeenCalled();
  });
});

describe("TeacherBusinessSettings removing a credential", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderWithProductionKey() {
    render(
      <TeacherBusinessSettings
        initialProfile={profile}
        initialIntegrations={[
          {
            provider: "aade_mydata",
            active_environment: "sandbox",
            enabled: true,
            updated_at: "2026-08-20T00:00:00Z",
          },
        ]}
        initialCredentialStatuses={{
          "aade_mydata:user_id:production": {
            hasValue: true,
            lastFour: "1234",
            updatedAt: "2026-08-20T00:00:00Z",
            lastUsedAt: null,
          },
        }}
      />,
    );
  }

  it("asks in the page, not with a browser dialog, then removes on confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    vi.mocked(businessActions.deleteCredentialAction).mockResolvedValue({
      hasValue: false,
      lastFour: null,
      updatedAt: null,
      lastUsedAt: null,
    });
    const user = userEvent.setup();
    renderWithProductionKey();

    await user.click(screen.getByRole("button", { name: /remove .* for production/i }));
    expect(businessActions.deleteCredentialAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^remove$/i }));
    expect(businessActions.deleteCredentialAction).toHaveBeenCalledWith(
      "aade_mydata",
      "user_id",
      "production",
    );
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("does nothing when cancelled", async () => {
    const user = userEvent.setup();
    renderWithProductionKey();

    await user.click(screen.getByRole("button", { name: /remove .* for production/i }));
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));

    expect(businessActions.deleteCredentialAction).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /remove .* for production/i }),
    ).toBeInTheDocument();
  });
});
