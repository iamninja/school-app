import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/protected/teacher/viva-status-actions", () => ({
  getVivaStatusAction: vi.fn(),
  testVivaConnectionAction: vi.fn(),
}));

import * as actions from "@/app/protected/teacher/viva-status-actions";
import { TeacherVivaStatus } from "@/components/teacher-viva-status";

const STATUS = {
  configured: true,
  environment: "live" as const,
  merchantIdMasked: "••••90ab",
  sourceCode: "1234",
  missing: [],
  webhookUrl: "https://modus.example/api/viva/webhook",
  lastWebhook: null,
  lastFailure: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(actions.getVivaStatusAction).mockResolvedValue(STATUS);
});

describe("TeacherVivaStatus", () => {
  it("shows the environment, masked merchant, source and webhook URL", async () => {
    render(<TeacherVivaStatus />);

    expect(await screen.findByText("Live - real payments")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("••••90ab")).toBeInTheDocument();
    expect(screen.getByText("1234")).toBeInTheDocument();
    expect(screen.getByText("https://modus.example/api/viva/webhook")).toBeInTheDocument();
    expect(screen.getByText("Never received")).toBeInTheDocument();
  });

  it("lists missing variables and disables the test when not configured", async () => {
    vi.mocked(actions.getVivaStatusAction).mockResolvedValue({
      ...STATUS,
      configured: false,
      environment: null,
      missing: ["VIVA_API_KEY", "VIVA_SOURCE_CODE"],
    });
    render(<TeacherVivaStatus />);

    expect(await screen.findByText("Not configured")).toBeInTheDocument();
    expect(screen.getByText("Missing: VIVA_API_KEY, VIVA_SOURCE_CODE")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /test connection/i })).toBeDisabled();
  });

  it("runs the connection test and shows the result", async () => {
    const user = userEvent.setup();
    vi.mocked(actions.testVivaConnectionAction).mockResolvedValue({ ok: false, error: "Viva refused the token request (HTTP 401)" });
    render(<TeacherVivaStatus />);

    await user.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByText("Viva refused the token request (HTTP 401)")).toBeInTheDocument();
    expect(actions.testVivaConnectionAction).toHaveBeenCalledTimes(1);
  });
});
