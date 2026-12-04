import { describe, expect, it } from "vitest";

import {
  buildMonthGrid,
  documentAa,
  expensesShown,
  quarterDeadline,
} from "@/lib/mydata/expense-months";
import type {
  ExpenseDocumentStatus,
  MyDataExpenseDocument,
  RecurringExpense,
} from "@/lib/types/database";

function expense(overrides: Partial<RecurringExpense> = {}): RecurringExpense {
  return {
    id: "rent",
    kind: "rent",
    label: "Ενοίκιο",
    invoice_type: "14.5",
    expense_category: "category2_5",
    e3_code: "E3_585_005",
    counterpart_afm: null,
    counterpart_name: null,
    default_amount: 300,
    starts_on: "2026-08-01",
    active: true,
    ...overrides,
  };
}

let docCounter = 0;
function doc(
  recurringExpenseId: string,
  period: string,
  status: ExpenseDocumentStatus,
  seq = 1,
): MyDataExpenseDocument {
  docCounter += 1;
  return {
    id: `doc-${docCounter}`,
    recurring_expense_id: recurringExpenseId,
    period,
    seq,
    status,
    amount: 300,
    payment_date: null,
    proof_reference: null,
    proof_url: null,
    notes: null,
    series: null,
    aa: null,
    mark: null,
    uid: null,
    environment: null,
    error: null,
    cancellation_mark: null,
    submitted_at: null,
    imported: false,
    lines: [],
  };
}

const TODAY = "2026-12-03";

describe("buildMonthGrid", () => {
  it("runs from the earliest starts_on to the current month, newest first", () => {
    const rows = buildMonthGrid([expense()], [], TODAY);
    expect(rows.map((r) => r.period)).toEqual([
      "2026-12-01",
      "2026-11-01",
      "2026-10-01",
      "2026-09-01",
      "2026-08-01",
    ]);
    expect(rows[0].quarter).toBe("Q4 2026");
    expect(rows[4].quarter).toBe("Q3 2026");
  });

  it("returns an empty array with no expenses", () => {
    expect(buildMonthGrid([], [], TODAY)).toEqual([]);
  });

  it("gives null cells before an expense's starts_on", () => {
    const rent = expense();
    const efka = expense({ id: "efka", kind: "efka", starts_on: "2026-10-15" });
    const rows = buildMonthGrid([rent, efka], [], TODAY);
    const byPeriod = Object.fromEntries(rows.map((r) => [r.period, r.cells]));
    expect(byPeriod["2026-08-01"][1]).toBeNull();
    expect(byPeriod["2026-09-01"][1]).toBeNull();
    expect(byPeriod["2026-10-01"][1]?.recurringExpenseId).toBe("efka");
    expect(byPeriod["2026-08-01"][0]?.recurringExpenseId).toBe("rent");
  });

  it("treats skipped as neither missing nor overdue", () => {
    const rows = buildMonthGrid([expense()], [doc("rent", "2026-08-01", "skipped")], TODAY);
    const aug = rows.find((r) => r.period === "2026-08-01")!.cells[0]!;
    expect(aug.status).toBe("skipped");
    expect(aug.overdue).toBe(false);
  });

  it("includes a second payment in documents and a failed seq 2 fails the cell", () => {
    const seq2 = doc("rent", "2026-09-01", "failed", 2);
    const seq1 = doc("rent", "2026-09-01", "sent", 1);
    const rows = buildMonthGrid([expense()], [seq2, seq1], TODAY);
    const sep = rows.find((r) => r.period === "2026-09-01")!.cells[0]!;
    expect(sep.documents.map((d) => d.seq)).toEqual([1, 2]);
    expect(sep.status).toBe("failed");
  });

  it("orders statuses failed > draft > sent > skipped", () => {
    const grid = (statuses: ExpenseDocumentStatus[]) =>
      buildMonthGrid(
        [expense()],
        statuses.map((s, i) => doc("rent", "2026-11-01", s, i + 1)),
        TODAY,
      ).find((r) => r.period === "2026-11-01")!.cells[0]!.status;
    expect(grid(["sent", "draft"])).toBe("draft");
    expect(grid(["skipped", "sent"])).toBe("sent");
    expect(grid(["sent", "cancelled"])).toBe("sent");
  });

  it("treats a cancelled-only month as missing but still lists the document", () => {
    const rows = buildMonthGrid([expense()], [doc("rent", "2026-10-01", "cancelled")], TODAY);
    const oct = rows.find((r) => r.period === "2026-10-01")!.cells[0]!;
    expect(oct.status).toBe("missing");
    expect(oct.documents).toHaveLength(1);
  });

  it("flags overdue only after the quarter deadline", () => {
    const rows = buildMonthGrid([expense()], [], TODAY);
    const aug = rows.find((r) => r.period === "2026-08-01")!;
    const nov = rows.find((r) => r.period === "2026-11-01")!;
    expect(aug.deadline).toBe("2026-10-31");
    expect(aug.cells[0]).toMatchObject({ status: "missing", overdue: true });
    expect(nov.deadline).toBe("2027-01-31");
    expect(nov.cells[0]).toMatchObject({ status: "missing", overdue: false });
  });

  it("does not flag a sent month as overdue", () => {
    const rows = buildMonthGrid([expense()], [doc("rent", "2026-08-01", "sent")], TODAY);
    expect(rows.find((r) => r.period === "2026-08-01")!.cells[0]!.overdue).toBe(false);
  });
});

describe("quarterDeadline", () => {
  it("is the last day of the month after the quarter ends", () => {
    expect(quarterDeadline("2027-01-01")).toBe("2027-04-30");
    expect(quarterDeadline("2027-03-01")).toBe("2027-04-30");
    expect(quarterDeadline("2027-05-01")).toBe("2027-07-31");
    expect(quarterDeadline("2026-08-01")).toBe("2026-10-31");
    expect(quarterDeadline("2026-09-01")).toBe("2026-10-31");
    expect(quarterDeadline("2026-10-01")).toBe("2027-01-31");
    expect(quarterDeadline("2026-12-01")).toBe("2027-01-31");
  });
});

describe("expensesShown", () => {
  it("hides inactive expenses unless they have documents, keeping input order", () => {
    const rent = expense();
    const old = expense({ id: "old", active: false });
    const efka = expense({ id: "efka", kind: "efka" });
    expect(expensesShown([rent, old, efka], []).map((e) => e.id)).toEqual(["rent", "efka"]);
    expect(
      expensesShown([rent, old, efka], [doc("old", "2026-08-01", "sent")]).map((e) => e.id),
    ).toEqual(["rent", "old", "efka"]);
  });
});

describe("documentAa", () => {
  it("uses YYYYMM for the first payment and appends seq for extras", () => {
    expect(documentAa("2026-08-01", 1)).toBe("202608");
    expect(documentAa("2026-08-01", 2)).toBe("20260802");
    expect(documentAa("2026-12-01", 12)).toBe("20261212");
  });
});
