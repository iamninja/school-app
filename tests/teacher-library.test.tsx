/// <reference types="vitest/globals" />

import { render, screen } from "@testing-library/react";
import { vi } from "vitest";

import { TeacherLibrary } from "@/components/teacher-library";
import { listLibraryAction } from "@/app/protected/teacher/library-actions";
import type { LibraryFile } from "@/lib/library/catalog";

vi.mock("@/app/protected/teacher/library-actions", () => ({
  listLibraryAction: vi.fn(),
  setLibraryReleaseAction: vi.fn(),
  deleteLibraryFilesAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function file(overrides: Partial<LibraryFile> = {}): LibraryFile {
  return {
    id: "f1",
    class_key: "g12",
    subject_key: "math",
    name: "worksheet-limits",
    variant: "main",
    type_key: "worksheet",
    subject_label: "Μαθηματικά",
    type_label: "Φυλλάδιο",
    title: "Όρια",
    doc_date: "2026-12-01",
    pages: 4,
    chapters: [{ key: "limits", title: "Όρια", order: 1, from: 1, to: 4 }],
    release_on: null,
    thumb_url: null,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(listLibraryAction).mockResolvedValue({
    files: [file(), file({ id: "f2", variant: "solutions" })],
    today: "2026-12-19",
    storageReady: true,
  });
});

describe("TeacherLibrary", () => {
  it("on the console, offers ticking documents for the bulk bar", async () => {
    render(<TeacherLibrary />);
    expect(await screen.findByText(/Tick documents to release/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Όρια" })).toBeInTheDocument();
  });

  it("on the phone (bulk off), keeps each file's own menu but drops ticking and the bulk bar", async () => {
    render(<TeacherLibrary bulk={false} />);
    expect(await screen.findByRole("button", { name: "Change Όρια" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change Όρια (solutions)" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/Tick documents to release/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Select all shown/ })).not.toBeInTheDocument();
  });
});
