import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { PortalHomeworkCard } from "@/components/portal-homework-card";
import { athensToday } from "@/lib/push/athens-time";
import type { HomeworkSummary } from "@/lib/types/database";

function daysAgo(days: number): string {
  const [y, m, d] = athensToday().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

const LABELS = {
  title: "Εργασίες για το σπίτι",
  history: "Ιστορικό",
  historyTitle: "Παλαιότερες εργασίες",
  empty: "Δεν υπάρχουν εργασίες ακόμα.",
  noRecent: "Δεν υπάρχουν πρόσφατες εργασίες.",
};

function homework(id: string, dueDate: string, pinned = false): HomeworkSummary {
  return {
    id,
    className: "Άλγεβρα",
    note: `note ${id}`,
    dueDate,
    createdAt: `${dueDate}T10:00:00Z`,
    pinned,
  };
}

function renderCard(items: HomeworkSummary[]) {
  render(
    <PortalHomeworkCard
      homework={items}
      labels={LABELS}
      renderRow={(item) => <p>{item.note}</p>}
    />,
  );
}

describe("PortalHomeworkCard", () => {
  it("shows pinned and recent homework, and puts old homework behind the history button", () => {
    renderCard([
      homework("recent", daysAgo(2)),
      homework("old", daysAgo(30)),
      homework("pinned", daysAgo(40), true),
    ]);
    expect(screen.getByText("note recent")).toBeInTheDocument();
    expect(screen.getByText("note pinned")).toBeInTheDocument();
    expect(screen.queryByText("note old")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ιστορικό" })).toBeInTheDocument();
  });

  it("has no history button when nothing is old", () => {
    renderCard([homework("recent", daysAgo(1))]);
    expect(screen.queryByRole("button", { name: "Ιστορικό" })).not.toBeInTheDocument();
  });

  it("says there is nothing recent when every item is old", () => {
    renderCard([homework("old", daysAgo(30))]);
    expect(screen.getByText(LABELS.noRecent)).toBeInTheDocument();
  });

  it("says there is no homework when the list is empty", () => {
    renderCard([]);
    expect(screen.getByText(LABELS.empty)).toBeInTheDocument();
  });
});
