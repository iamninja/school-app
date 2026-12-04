import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildExpenseInvoiceXml,
  expenseLineComment,
  NS_EXPENSES_CLASSIFICATION,
} from "@/lib/mydata/expense-xml";

type Input = Parameters<typeof buildExpenseInvoiceXml>[0];

const BUSINESS = { afm: "123456789" };

function fixture(name: string): string {
  return readFileSync(
    path.join(process.cwd(), "tests/fixtures", `mydata-expense-${name}.xml`),
    "utf8",
  );
}

function normalise(xml: string): string {
  return xml.replace(/\r\n/g, "\n").replace(/>\s+</g, "><").trim();
}

function rentInput(overrides: Partial<Input["doc"]> = {}): Input {
  return {
    doc: {
      period: "2026-10-01",
      seq: 1,
      payment_date: "2026-10-01",
      proof_reference: "REF123",
      amount: 238.28,
      lines: [
        { label: "Ενοίκιο", e3_code: "E3_585_014", amount: 230 },
        { label: "Χαρτόσημο", e3_code: "E3_585_016", amount: 8.28 },
      ],
      ...overrides,
    },
    expense: {
      invoice_type: "16.1",
      expense_category: "category2_5",
      counterpart_afm: "111111111",
    },
    business: BUSINESS,
  };
}

describe("buildExpenseInvoiceXml - matches hand-entered myAADE documents", () => {
  it("rent (16.1, two lines)", () => {
    expect(normalise(buildExpenseInvoiceXml(rentInput()))).toBe(
      normalise(fixture("rent")),
    );
  });

  it("κοινόχρηστα (13.3, no issuer)", () => {
    const xml = buildExpenseInvoiceXml({
      doc: {
        period: "2026-10-01",
        seq: 1,
        payment_date: "2026-10-05",
        proof_reference: "REF456",
        amount: 45.5,
        lines: [{ label: "Κοινόχρηστα", e3_code: "E3_585_016", amount: 45.5 }],
      },
      expense: {
        invoice_type: "13.3",
        expense_category: "category2_5",
        counterpart_afm: null,
      },
      business: BUSINESS,
    });
    expect(normalise(xml)).toBe(normalise(fixture("common-charges")));
    expect(xml).not.toContain("<issuer>");
  });

  it("e-ΕΦΚΑ (14.5, no proof reference)", () => {
    const xml = buildExpenseInvoiceXml({
      doc: {
        period: "2026-10-01",
        seq: 1,
        payment_date: "2026-10-31",
        proof_reference: null,
        amount: 250.67,
        lines: [
          { label: "Εισφορές e-ΕΦΚΑ", e3_code: "E3_585_007", amount: 250.67 },
        ],
      },
      expense: {
        invoice_type: "14.5",
        expense_category: "category2_5",
        counterpart_afm: "997072577",
      },
      business: BUSINESS,
    });
    expect(normalise(xml)).toBe(normalise(fixture("efka")));
  });
});

describe("buildExpenseInvoiceXml - details", () => {
  it("declares AADE's misspelled expenses namespace", () => {
    expect(NS_EXPENSES_CLASSIFICATION).toBe(
      "https://www.aade.gr/myDATA/expensesClassificaton/v1.0",
    );
    expect(buildExpenseInvoiceXml(rentInput())).toContain(
      `xmlns:ecls="${NS_EXPENSES_CLASSIFICATION}"`,
    );
  });

  it("uses a two-digit suffix in the aa for seq 2", () => {
    expect(buildExpenseInvoiceXml(rentInput({ seq: 2 }))).toContain(
      "<aa>20261002</aa>",
    );
  });

  it("groups summary classifications by E3 code in first-seen order", () => {
    const xml = buildExpenseInvoiceXml(
      rentInput({
        amount: 0.3,
        lines: [
          { label: "A", e3_code: "E3_585_014", amount: 0.1 },
          { label: "B", e3_code: "E3_585_016", amount: 0.1 },
          { label: "C", e3_code: "E3_585_014", amount: 0.1 },
        ],
      }),
    );
    const summary = xml.slice(xml.indexOf("<invoiceSummary>"));
    expect(summary).toContain("<totalNetValue>0.30</totalNetValue>");
    expect(summary).toContain("<totalGrossValue>0.30</totalGrossValue>");
    const types = [
      ...summary.matchAll(/<ecls:classificationType>(.*?)</g),
    ].map((m) => m[1]);
    expect(types).toEqual(["E3_585_014", "E3_585_016"]);
    const amounts = [...summary.matchAll(/<ecls:amount>(.*?)</g)].map(
      (m) => m[1],
    );
    expect(amounts).toEqual(["0.20", "0.10"]);
    expect(summary).not.toContain("<ecls:id>");
  });

  it("escapes label and reference", () => {
    const xml = buildExpenseInvoiceXml(
      rentInput({
        proof_reference: "A<B",
        amount: 230,
        lines: [{ label: "Rent & co", e3_code: "E3_585_014", amount: 230 }],
      }),
    );
    expect(xml).toContain(
      "<lineComments>Rent &amp; co Οκτωβρίου 2026 - A&lt;B</lineComments>",
    );
  });

  it("allows a null document amount", () => {
    expect(() =>
      buildExpenseInvoiceXml(rentInput({ amount: null })),
    ).not.toThrow();
  });
});

describe("expenseLineComment", () => {
  it("formats label, genitive month, year and reference", () => {
    expect(expenseLineComment("Ενοίκιο", "2026-05-01", " REF ")).toBe(
      "Ενοίκιο Μαΐου 2026 - REF",
    );
    expect(expenseLineComment("Ενοίκιο", "2026-01-01", "   ")).toBe(
      "Ενοίκιο Ιανουαρίου 2026",
    );
    expect(expenseLineComment("Ενοίκιο", "2026-12-01", null)).toBe(
      "Ενοίκιο Δεκεμβρίου 2026",
    );
  });

  it("truncates to 150 characters", () => {
    const comment = expenseLineComment("Ενοίκιο", "2026-10-01", "X".repeat(200));
    expect(comment).toHaveLength(150);
    expect(comment.startsWith("Ενοίκιο Οκτωβρίου 2026 - XXX")).toBe(true);
  });
});

describe("buildExpenseInvoiceXml - throws", () => {
  it("without a business ΑΦΜ", () => {
    expect(() =>
      buildExpenseInvoiceXml({ ...rentInput(), business: { afm: null } }),
    ).toThrow();
  });

  it("without a payment date", () => {
    expect(() =>
      buildExpenseInvoiceXml(rentInput({ payment_date: null })),
    ).toThrow();
  });

  it("without lines", () => {
    expect(() =>
      buildExpenseInvoiceXml(rentInput({ lines: [], amount: null })),
    ).toThrow();
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
    "for a line amount of %s",
    (bad) => {
      expect(() =>
        buildExpenseInvoiceXml(
          rentInput({
            amount: null,
            lines: [{ label: "Ενοίκιο", e3_code: "E3_585_014", amount: bad }],
          }),
        ),
      ).toThrow();
    },
  );

  it("when lines do not add up to the document amount", () => {
    expect(() => buildExpenseInvoiceXml(rentInput({ amount: 238.29 }))).toThrow();
  });
});
