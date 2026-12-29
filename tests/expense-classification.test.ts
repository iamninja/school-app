import { describe, expect, it } from "vitest";

import type { ExpenseClassification, RequestedInvoice } from "@/lib/mydata/client";
import {
  classifySupplierDocuments,
  markBefore,
  needsAttention,
} from "@/lib/mydata/expense-classification";

function invoice(values: Partial<RequestedInvoice> = {}): RequestedInvoice {
  return {
    uid: "U",
    mark: "10",
    issuerVatNumber: "111111111",
    counterpartVatNumber: "222222222",
    issueDate: "2026-10-01",
    series: "A",
    aa: "1",
    invoiceType: "2.1",
    currency: "EUR",
    totalNetValue: 10,
    totalVatAmount: 2.4,
    totalGrossValue: 12.4,
    paymentMethods: [],
    qrCodeUrl: null,
    downloadingInvoiceUrl: null,
    cancelledByMark: null,
    ...values,
  };
}

function sent(values: Partial<ExpenseClassification> = {}): ExpenseClassification {
  return {
    invoiceMark: "10",
    classificationMark: "20",
    transactionMode: null,
    ...values,
  };
}

function status(
  doc: RequestedInvoice,
  classifications: ExpenseClassification[] = [],
  e3: string[] = [],
) {
  const [result] = classifySupplierDocuments([doc], classifications, e3);
  return result;
}

describe("classifySupplierDocuments", () => {
  it("needs characterization when neither source has it", () => {
    expect(status(invoice(), [sent({ invoiceMark: "11" })], ["12"]).status).toBe(
      "needed",
    );
  });

  it("is characterized when it is in the E3, even with no submission found", () => {
    // Characterizations made on the myDATA site only show up in the E3.
    const onSite = status(invoice(), [], ["10"]);
    expect(onSite.status).toBe("characterized");
    expect(needsAttention(onSite)).toBe(false);
    expect(status(invoice(), [sent()], ["10"]).status).toBe("characterized");
  });

  it("asks to check a characterization that was sent but isn't in the E3", () => {
    const doc = status(invoice(), [sent()]);
    expect(doc.status).toBe("check");
    expect(doc.statusNote).toBeTruthy();
    expect(needsAttention(doc)).toBe(true);
  });

  it("recognises rejected, differing and cancelled documents", () => {
    expect(status(invoice(), [sent({ transactionMode: 1 })]).status).toBe("rejected");
    expect(status(invoice(), [sent({ transactionMode: 2 })], ["10"]).status).toBe("check");
    expect(status(invoice({ cancelledByMark: "30" })).status).toBe("cancelled");
  });

  it("goes by the latest characterization, whatever order they arrive in", () => {
    const rejected = sent({ classificationMark: "99", transactionMode: 1 });
    const later = sent({ classificationMark: "100" });
    for (const list of [[rejected, later], [later, rejected]]) {
      expect(status(invoice(), list, ["10"]).status).toBe("characterized");
    }
  });

  it("doesn't ask for delivery notes, but does for credit notes", () => {
    expect(status(invoice({ invoiceType: "9.3" })).status).toBe("not_needed");
    expect(status(invoice({ invoiceType: "5.1" })).status).toBe("needed");
    expect(status(invoice({ invoiceType: null })).status).toBe("needed");
  });

  it("lists the newest first", () => {
    const result = classifySupplierDocuments(
      [
        invoice({ mark: "1", issueDate: "2026-09-01" }),
        invoice({ mark: "2", issueDate: "2026-10-01" }),
      ],
      [],
      [],
    );
    expect(result.map((doc) => doc.mark)).toEqual(["2", "1"]);
  });
});

describe("markBefore", () => {
  it("is one below the smallest MARK, compared as numbers", () => {
    expect(markBefore([{ mark: "1000" }, { mark: "999" }])).toBe("998");
    expect(markBefore([{ mark: "400001970004561" }])).toBe("400001970004560");
  });

  it("falls back to 0 without a usable MARK", () => {
    expect(markBefore([])).toBe("0");
    expect(markBefore([{ mark: "" }])).toBe("0");
  });
});
