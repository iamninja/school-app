import { describe, expect, it, vi, beforeEach } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { ExpectedError } from "@/lib/expected-error";
import {
  createReceiptAction,
  submitReceiptToMyDataAction,
  undoLatestReceiptAction,
  verifyReceiptWithMyDataAction,
} from "@/app/protected/teacher/receipt-actions";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/auth/require-teacher", () => ({
  requireTeacher: vi.fn(),
}));

vi.mock("@/lib/mydata/client", () => ({
  assertMyDataProductionAllowed: vi.fn(),
  assertOnlinePaymentMyDataProductionAllowed: vi.fn(),
  cancelInvoice: vi.fn(),
  getActiveMyDataEnvironment: vi.fn(),
  sendInvoiceXml: vi.fn(),
  verifyReceiptMark: vi.fn(),
}));

vi.mock("@/lib/mydata/invoice-xml", () => ({
  buildInvoiceXml: vi.fn(() => "<InvoicesDoc />"),
}));

vi.mock("@/lib/push/hooks", () => ({
  notifyAfterResponse: vi.fn(),
  runAfterResponse: vi.fn(),
}));
import { notifyAfterResponse } from "@/lib/push/hooks";

const businessProfile = { business_name: "Modus", afm: "123456789" };

const receiptRow = {
  id: "receipt-1",
  series: "Α",
  receipt_number: 1,
  issue_date: "2026-08-20",
  recipient_name: "Γιώργος Παπαδόπουλος",
  recipient_afm: null,
  recipient_address: null,
  family_id: null,
  total_amount: "150.00",
  vat_category: "exempt_article_22",
  notes: null,
  mydata_status: "not_submitted",
  mydata_mark: null,
  mydata_uid: null,
  mydata_error: null,
  mydata_submitted_at: null,
  emailed_at: null,
  created_at: "2026-08-20T00:00:00Z",
};

function findChain(
  client: ReturnType<typeof createMockSupabaseClient>,
  table: string,
) {
  const index = client.from.mock.calls.findIndex(([t]) => t === table);
  if (index === -1) {
    throw new Error(`"${table}" was never queried`);
  }
  return client.from.mock.results[index].value;
}

function clientWith(
  overrides: Parameters<typeof createMockSupabaseClient>[0] = {},
) {
  const client = createMockSupabaseClient({
    business_profile: { data: businessProfile, error: null },
    receipts: { data: receiptRow, error: null },
    receipt_line_items: { data: [], error: null },
    ...overrides,
  });
  // next_receipt_number is an RPC, not a table query.
  (client as unknown as { rpc: unknown }).rpc = vi.fn(async () => ({
    data: 1,
    error: null,
  }));
  return client;
}

describe("createReceiptAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("allocates the receipt number through the atomic RPC, never a client-side count", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      lineItems: [{ description: "Δίδακτρα Σεπτεμβρίου", amount: 150 }],
    });

    const rpc = (client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc;
    expect(rpc).toHaveBeenCalledWith("next_receipt_number", {
      p_series: "Α",
    });
  });

  it("refuses a receipt without the customer's address (ΠΟΛ.1002), before numbering it", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "   ", postalCode: "", city: "" },
        lineItems: [{ description: "Δίδακτρα", amount: 150 }],
      }),
    ).rejects.toThrow(ExpectedError);

    const rpc = (client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc;
    expect(rpc).not.toHaveBeenCalled();
  });

  it("prints the address as one formatted line on the receipt", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "  Ερμού ", number: " 1", postalCode: "105 63", city: "Αθήνα " },
      lineItems: [{ description: "Δίδακτρα", amount: 150 }],
    });

    expect(findChain(client, "receipts").insert).toHaveBeenCalledWith(
      expect.objectContaining({ recipient_address: "Ερμού 1, 105 63 Αθήνα" }),
    );
  });

  it("refuses an incomplete address (no ΤΚ) before numbering the receipt", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "Ερμού", number: "1", city: "Αθήνα" },
        lineItems: [{ description: "Δίδακτρα", amount: 150 }],
      }),
    ).rejects.toThrow(/ΤΚ/);

    const rpc = (client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc;
    expect(rpc).not.toHaveBeenCalled();
  });

  it("dates a receipt with no date by the Athens day, not the UTC one", async () => {
    // 00:30 in Athens on 5 December is still 4 December in UTC.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T22:30:00Z"));
    try {
      const client = clientWith();
      vi.mocked(createClient).mockResolvedValue(client as never);

      await createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
        lineItems: [{ description: "Δίδακτρα", amount: 150 }],
      });

      expect(findChain(client, "receipts").insert).toHaveBeenCalledWith(
        expect.objectContaining({ issue_date: "2026-12-05" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves the address to a family that has none, only when asked", async () => {
    const client = clientWith({ families: { data: null, error: null } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      familyId: "family-1",
      saveAddressToFamily: true,
      lineItems: [{ description: "Δίδακτρα", amount: 150 }],
    });

    const families = findChain(client, "families");
    expect(families.update).toHaveBeenCalledWith({
      address_street: "Ερμού",
      address_number: "1",
      address_postal_code: "10563",
      address_city: "Αθήνα",
      address_legacy: null,
    });
    expect(families.eq).toHaveBeenCalledWith("id", "family-1");
    // Never overwrites the household's structured address with a one-off
    // one (an old one-line address may be replaced).
    expect(families.is).toHaveBeenCalledWith("address_street", null);
  });

  it("leaves the family alone when not asked to save the address", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      familyId: "family-1",
      lineItems: [{ description: "Δίδακτρα", amount: 150 }],
    });

    expect(client.from).not.toHaveBeenCalledWith("families");
  });

  it("tells the family's parents a receipt exists - by number, never the amount", async () => {
    const client = clientWith({
      receipts: { data: { ...receiptRow, family_id: "family-1", receipt_number: 5 }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      familyId: "family-1",
      lineItems: [{ description: "Δίδακτρα", amount: 150 }],
    });

    expect(notifyAfterResponse).toHaveBeenCalledWith({
      event: "receipt",
      to: { kind: "family_parents", familyIds: ["family-1"] },
      values: { receipt: "Α-5" },
      tag: "receipt-receipt-1",
    });
  });

  it("doesn't notify anyone for a receipt with no family", async () => {
    vi.mocked(createClient).mockResolvedValue(clientWith() as never);
    await createReceiptAction({
      recipientName: "Πελάτης",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      lineItems: [{ description: "Μάθημα", amount: 20 }],
    });
    expect(notifyAfterResponse).not.toHaveBeenCalled();
  });

  it("sums the line items into total_amount", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      lineItems: [
        { description: "Δίδακτρα", amount: 150 },
        { description: "Εγγραφή", amount: 30.5 },
      ],
    });

    expect(findChain(client, "receipts").insert).toHaveBeenCalledWith(
      expect.objectContaining({ total_amount: 180.5 }),
    );
  });

  it("defaults counts_toward_balance to true when omitted", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      lineItems: [{ description: "Δίδακτρα Σεπτεμβρίου", amount: 150 }],
    });

    expect(findChain(client, "receipts").insert).toHaveBeenCalledWith(
      expect.objectContaining({ counts_toward_balance: true }),
    );
  });

  it("passes counts_toward_balance: false through to the insert", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      countsTowardBalance: false,
      lineItems: [{ description: "Εγγραφή", amount: 50 }],
    });

    expect(findChain(client, "receipts").insert).toHaveBeenCalledWith(
      expect.objectContaining({ counts_toward_balance: false }),
    );
  });

  it("writes one line-item row per line, in order", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await createReceiptAction({
      recipientName: "Γιώργος Παπαδόπουλος",
      recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
      lineItems: [
        { description: "Δίδακτρα", amount: 150 },
        { description: "Εγγραφή", amount: 30 },
      ],
    });

    expect(findChain(client, "receipt_line_items").insert).toHaveBeenCalledWith(
      [
        expect.objectContaining({ description: "Δίδακτρα", order_index: 0 }),
        expect.objectContaining({ description: "Εγγραφή", order_index: 1 }),
      ],
    );
  });

  it("refuses to issue a receipt before the business identity is filled in", async () => {
    const client = clientWith({
      business_profile: { data: { business_name: null, afm: null }, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
        lineItems: [{ description: "Δίδακτρα", amount: 150 }],
      }),
    ).rejects.toThrow(ExpectedError);

    // And crucially, no number was burned on the failed attempt.
    const rpc = (client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc;
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a receipt with no usable lines", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
        lineItems: [{ description: "", amount: 0 }],
      }),
    ).rejects.toThrow(/at least one line/i);
  });

  it("rejects a zero or negative amount", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "Γιώργος Παπαδόπουλος",
        recipientAddress: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" },
        lineItems: [{ description: "Δίδακτρα", amount: 0 }],
      }),
    ).rejects.toThrow(/greater than zero/i);
  });

  it("rejects an empty recipient name", async () => {
    const client = clientWith();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(
      createReceiptAction({
        recipientName: "   ",
        lineItems: [{ description: "Δίδακτρα", amount: 150 }],
      }),
    ).rejects.toThrow(/who the receipt is for/i);
  });
});

describe("undoLatestReceiptAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("deletes through undo_latest_receipt, never a direct delete", async () => {
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(undoLatestReceiptAction("receipt-1")).resolves.toBeUndefined();
    expect(client.rpc).toHaveBeenCalledWith("undo_latest_receipt", {
      p_receipt_id: "receipt-1",
    });
    expect(client.from).not.toHaveBeenCalledWith("receipts");
  });

  it("passes the database's refusal on as a plain message", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({}, { id: "teacher-1" }, {
        data: null,
        error: {
          message:
            "Only the latest receipt of a series can be deleted. Void this one instead.",
        },
      }) as never,
    );

    const promise = undoLatestReceiptAction("receipt-1");
    await expect(promise).rejects.toBeInstanceOf(ExpectedError);
    await expect(promise).rejects.toThrow(/void this one instead/i);
  });

  it("checks the teacher first", async () => {
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Not a teacher"));
    const client = createMockSupabaseClient({});
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(undoLatestReceiptAction("receipt-1")).rejects.toThrow(
      /not a teacher/i,
    );
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("submitReceiptToMyDataAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("refuses to re-send a receipt that already has a production MARK", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        receipts: {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001",
            mydata_environment: "production",
          },
          error: null,
        },
        receipt_line_items: { data: [], error: null },
      }) as never,
    );

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow(
      /would file it twice/i,
    );

    const mydata = await import("@/lib/mydata/client");
    expect(mydata.sendInvoiceXml).not.toHaveBeenCalled();
  });

  it("allows re-sending a receipt whose existing MARK is only a sandbox test, not a real filing", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("production");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "500009999999999",
      uid: "prod-uid",
      qrUrl: null,
      raw: "<ResponseDoc/>",
      warning: null,
    });

    const client = createMockSupabaseClient({
      receipts: [
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001",
            mydata_environment: "sandbox",
          },
          error: null,
        }, // fetch - only ever sandbox-marked
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "500009999999999",
            mydata_environment: "production",
          },
          error: null,
        }, // update + select
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await submitReceiptToMyDataAction("receipt-1");

    expect(mydata.sendInvoiceXml).toHaveBeenCalled();
    expect(result.mydata_mark).toBe("500009999999999");
    expect(result.mydata_environment).toBe("production");
  });

  it("requires the business ΑΦΜ before attempting to send", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        receipts: { data: receiptRow, error: null },
        receipt_line_items: { data: [], error: null },
        business_profile: { data: { business_name: "Modus", afm: null }, error: null },
      }) as never,
    );

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow(
      ExpectedError,
    );

    const mydata = await import("@/lib/mydata/client");
    expect(mydata.sendInvoiceXml).not.toHaveBeenCalled();
  });

  it("on success, records the MARK/environment on the receipt and logs the attempt", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "400001968145986",
      uid: "some-uid",
      qrUrl: null,
      raw: "<ResponseDoc/>",
      warning: null,
    });

    const client = createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null }, // fetch
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
          },
          error: null,
        }, // update + select
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const result = await submitReceiptToMyDataAction("receipt-1");

    expect(result.mydata_mark).toBe("400001968145986");
    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    expect(logChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        receipt_id: "receipt-1",
        environment: "sandbox",
        success: true,
        mark: "400001968145986",
        // Both halves of the exchange are kept verbatim: what we sent...
        request_xml: "<InvoicesDoc />",
        // ...and what AADE answered with.
        raw_response: "<ResponseDoc/>",
      }),
    );
  });

  it("persists a warning onto the receipt even though the submission itself succeeded", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("production");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "400015092872744",
      uid: "some-uid",
      qrUrl: null,
      raw: "<ResponseDoc/>",
      warning: "myDATA returned a MARK but also flagged: something odd",
    });

    const client = createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null },
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400015092872744",
            mydata_environment: "production",
            mydata_warning: "myDATA returned a MARK but also flagged: something odd",
          },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await submitReceiptToMyDataAction("receipt-1");

    const receiptsCallIndexes = client.from.mock.calls
      .map((call, i) => (call[0] === "receipts" ? i : -1))
      .filter((i) => i !== -1);
    const updateChain = client.from.mock.results[receiptsCallIndexes[1]].value;
    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        mydata_warning: "myDATA returned a MARK but also flagged: something odd",
      }),
    );
    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    expect(logChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        error: "myDATA returned a MARK but also flagged: something odd",
      }),
    );
  });

  it("truncates an oversized raw response before logging it, rather than storing it unbounded", async () => {
    const mydata = await import("@/lib/mydata/client");
    const hugeRaw = "<ResponseDoc>" + "x".repeat(20000) + "</ResponseDoc>";
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "400001968145986",
      uid: "some-uid",
      qrUrl: null,
      raw: hugeRaw,
      warning: null,
    });

    const client = createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null },
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
          },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await submitReceiptToMyDataAction("receipt-1");

    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    const loggedRaw = vi.mocked(logChain.insert).mock.calls[0][0].raw_response;
    expect(loggedRaw.length).toBe(10000);
  });

  it("on failure, saves the error and status without throwing an unhandled crash", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: false,
      error: "myDATA rejected the receipt: Payment Methods is mandatory",
      raw: "<ResponseDoc/>",
    });

    const client = createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null },
        {
          data: { ...receiptRow, mydata_status: "failed" },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow(
      /Payment Methods is mandatory/,
    );

    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    // The request is logged on the failure path too - a rejection is exactly
    // when you want to see what was sent.
    expect(logChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        request_xml: "<InvoicesDoc />",
        raw_response: "<ResponseDoc/>",
      }),
    );
    // And the teacher's other devices hear about the failure.
    expect(notifyAfterResponse).toHaveBeenCalledWith(
      expect.objectContaining({ event: "teacher_mydata_failed", to: { kind: "teachers" } }),
    );
  });

  it("truncates an oversized request before logging it, rather than storing it unbounded", async () => {
    const mydata = await import("@/lib/mydata/client");
    const invoiceXml = await import("@/lib/mydata/invoice-xml");
    vi.mocked(invoiceXml.buildInvoiceXml).mockReturnValueOnce(
      "<InvoicesDoc>" + "y".repeat(30000) + "</InvoicesDoc>",
    );
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: false,
      error: "rejected",
      raw: "<ResponseDoc/>",
    });

    const client = createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null },
        { data: { ...receiptRow, mydata_status: "failed" }, error: null },
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow();

    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    const loggedRequest = vi.mocked(logChain.insert).mock.calls[0][0].request_xml;
    expect(loggedRequest.length).toBe(20000);
  });
});

describe("submitReceiptToMyData (lib/mydata/submit-receipt)", () => {
  const sentClient = () =>
    createMockSupabaseClient({
      receipts: [
        { data: receiptRow, error: null },
        {
          data: { ...receiptRow, mydata_status: "submitted", mydata_mark: "1" },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      business_profile: { data: businessProfile, error: null },
      mydata_submission_log: { data: null, error: null },
    });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.assertMyDataProductionAllowed).mockImplementation(() => {});
    vi.mocked(mydata.assertOnlinePaymentMyDataProductionAllowed).mockImplementation(
      () => {},
    );
    vi.mocked(mydata.sendInvoiceXml).mockResolvedValue({
      ok: true,
      mark: "1",
      uid: null,
      qrUrl: null,
      raw: "<ResponseDoc/>",
      warning: null,
    });
  });

  it("reads the active environment once and sends to that same environment", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("sandbox");
    vi.mocked(createClient).mockResolvedValue(sentClient() as never);

    await submitReceiptToMyDataAction("receipt-1");

    expect(mydata.getActiveMyDataEnvironment).toHaveBeenCalledTimes(1);
    expect(mydata.sendInvoiceXml).toHaveBeenCalledWith("<InvoicesDoc />", "sandbox");
    expect(mydata.assertMyDataProductionAllowed).not.toHaveBeenCalled();
  });

  it("when production is refused, sends nothing and leaves the receipt and log untouched", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("production");
    vi.mocked(mydata.assertMyDataProductionAllowed).mockImplementation(() => {
      throw new ExpectedError("myDATA production is disabled in this environment");
    });
    const client = sentClient();
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow(
      /production is disabled/,
    );

    expect(mydata.sendInvoiceXml).not.toHaveBeenCalled();
    const tables = client.from.mock.calls.map(([t]) => t);
    expect(tables).not.toContain("mydata_submission_log");
    // Only the initial fetch touched receipts - no update.
    expect(tables.filter((t) => t === "receipts")).toHaveLength(1);
  });

  it("works with any Supabase client (e.g. the service role) and applies the online-payment rule", async () => {
    const mydata = await import("@/lib/mydata/client");
    const { submitReceiptToMyData } = await import("@/lib/mydata/submit-receipt");
    vi.mocked(mydata.getActiveMyDataEnvironment).mockResolvedValue("production");
    vi.mocked(mydata.assertOnlinePaymentMyDataProductionAllowed).mockImplementation(() => {
      throw new ExpectedError("Viva Wallet is not in live mode");
    });

    await expect(
      submitReceiptToMyData(sentClient() as never, "receipt-1", {
        source: "online_payment",
      }),
    ).rejects.toThrow(/Viva/);

    expect(mydata.sendInvoiceXml).not.toHaveBeenCalled();
    expect(requireTeacher).not.toHaveBeenCalled();
  });
});

describe("verifyReceiptWithMyDataAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("refuses to verify a receipt with no MARK yet", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        receipts: { data: receiptRow, error: null },
        receipt_line_items: { data: [], error: null },
      }) as never,
    );

    await expect(verifyReceiptWithMyDataAction("receipt-1")).rejects.toThrow(
      /send it first/i,
    );
  });

  it("always checks the environment the receipt was actually filed to, not whatever is currently active", async () => {
    // The whole point of storing mydata_environment: a sandbox -> production
    // cutover must not make an old sandbox MARK look "not found".
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.verifyReceiptMark).mockResolvedValue({
      ok: true,
      mark: "400001968145986",
      uid: null,
      qrUrl: null,
      raw: "<RequestedDoc/>",
      warning: null,
      verification: { found: true, invoiceType: "11.2", grossValue: "50.00" },
    });

    const client = createMockSupabaseClient({
      receipts: [
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
          },
          error: null,
        },
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
            mydata_last_verified_ok: true,
          },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await verifyReceiptWithMyDataAction("receipt-1");

    expect(mydata.verifyReceiptMark).toHaveBeenCalledWith(
      "400001968145986",
      "sandbox",
    );
  });

  it("marks a receipt unverified when AADE has no record of the MARK, and still logs it", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.verifyReceiptMark).mockResolvedValue({
      ok: true,
      mark: "400001968145986",
      uid: null,
      qrUrl: null,
      raw: "<RequestedDoc/>",
      warning: null,
      verification: { found: false, invoiceType: null, grossValue: null },
    });

    const client = createMockSupabaseClient({
      receipts: [
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
          },
          error: null,
        },
        {
          data: {
            ...receiptRow,
            mydata_status: "submitted",
            mydata_mark: "400001968145986",
            mydata_environment: "sandbox",
            mydata_last_verified_ok: false,
          },
          error: null,
        },
      ],
      receipt_line_items: { data: [], error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const rejection = verifyReceiptWithMyDataAction("receipt-1");
    await expect(rejection).rejects.toThrow(/doesn't list MARK/i);
    // It must steer away from re-sending, not toward it.
    await expect(rejection).rejects.toThrow(/don't re-send/i);
    await expect(rejection).rejects.not.toThrow(/may need to be re-sent/i);

    const logChain = client.from.mock.results[
      client.from.mock.calls.findIndex(([t]) => t === "mydata_submission_log")
    ].value;
    expect(logChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "verify", success: false }),
    );
  });

  it("does not update mydata_last_verified_at on a request-level failure - nothing was actually answered", async () => {
    const mydata = await import("@/lib/mydata/client");
    vi.mocked(mydata.verifyReceiptMark).mockResolvedValue({
      ok: false,
      error: "Could not reach myDATA (sandbox): network error",
      raw: "",
    });

    const client = createMockSupabaseClient({
      receipts: {
        data: {
          ...receiptRow,
          mydata_status: "submitted",
          mydata_mark: "400001968145986",
          mydata_environment: "sandbox",
        },
        error: null,
      },
      receipt_line_items: { data: [], error: null },
      mydata_submission_log: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    await expect(verifyReceiptWithMyDataAction("receipt-1")).rejects.toThrow(
      /network error/,
    );

    // Only one "receipts" query - the fetch. No update was attempted.
    const receiptCalls = client.from.mock.calls.filter(
      ([t]) => t === "receipts",
    );
    expect(receiptCalls).toHaveLength(1);
  });
});

describe("submitReceiptToMyDataAction on a voided receipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTeacher).mockResolvedValue(undefined);
  });

  it("refuses to send it", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createMockSupabaseClient({
        receipts: {
          data: { ...receiptRow, voided_at: "2026-12-11T10:00:00Z", void_reason: "λάθος" },
          error: null,
        },
        receipt_line_items: { data: [], error: null },
      }) as never,
    );

    await expect(submitReceiptToMyDataAction("receipt-1")).rejects.toThrow(
      /voided/i,
    );
  });
});
