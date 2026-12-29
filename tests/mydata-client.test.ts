import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

import { createServiceRoleClient } from "@/lib/supabase/server";
import { getDecryptedCredentialForEnvironment } from "@/lib/integrations/credentials";
import { ExpectedError } from "@/lib/expected-error";
import {
  cancelInvoice,
  sendInvoiceXml,
  requestDocs,
  requestE3ExpenseMarks,
  requestExpenseClassifications,
  requestTransmittedDocs,
  verifyReceiptMark,
} from "@/lib/mydata/client";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/integrations/credentials", () => ({
  getDecryptedCredentialForEnvironment: vi.fn(async () => "user-id"),
}));

// The production URL tests below only make sense on the live deployment:
// everywhere else assertMyDataProductionAllowed() refuses production (see
// tests/mydata-production-guard.test.ts). Pretend to be that deployment.
beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NODE_ENV", "production");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * Production got a real HTTP 404 from AADE (2026-09-01) because SendInvoices
 * was called at https://mydatapi.aade.gr/SendInvoices - missing the /myDATA
 * prefix the official §4.2.1 doc requires in production (sandbox has no such
 * prefix). These lock in the exact URL per environment for every ERP call in
 * this file so that regresses silently the same way again.
 */
describe("lib/mydata/client - endpoint URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDecryptedCredentialForEnvironment).mockResolvedValue(
      "user-id",
    );
    global.fetch = vi.fn(async () =>
      new Response("<ResponseDoc><statusCode>Success</statusCode></ResponseDoc>", {
        status: 200,
      }),
    );
  });

  it("sendInvoiceXml posts to the sandbox URL with no /myDATA prefix", async () => {
    vi.mocked(createServiceRoleClient).mockReturnValue(
      createMockSupabaseClient({
        integration_settings: {
          data: { active_environment: "sandbox", enabled: true },
          error: null,
        },
      }) as never,
    );

    await sendInvoiceXml("<InvoicesDoc/>");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydataapidev.aade.gr/SendInvoices",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("sendInvoiceXml posts to the production URL WITH the /myDATA prefix", async () => {
    vi.mocked(createServiceRoleClient).mockReturnValue(
      createMockSupabaseClient({
        integration_settings: {
          data: { active_environment: "production", enabled: true },
          error: null,
        },
      }) as never,
    );

    await sendInvoiceXml("<InvoicesDoc/>");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydatapi.aade.gr/myDATA/SendInvoices",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("requestDocs GETs the production URL with the /myDATA prefix", async () => {
    await requestDocs({ mark: "0", environment: "production" });

    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(
        /^https:\/\/mydatapi\.aade\.gr\/myDATA\/RequestDocs\?/,
      ),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("requestDocs GETs the sandbox URL with no prefix", async () => {
    await requestDocs({ mark: "0", environment: "sandbox" });

    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(
        /^https:\/\/mydataapidev\.aade\.gr\/RequestDocs\?/,
      ),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("verifyReceiptMark GETs the production URL with the /myDATA prefix", async () => {
    await verifyReceiptMark("400001970004561", "production");

    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(
        /^https:\/\/mydatapi\.aade\.gr\/myDATA\/RequestTransmittedDocs\?/,
      ),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("verifyReceiptMark GETs the sandbox URL with no prefix", async () => {
    await verifyReceiptMark("1", "sandbox");

    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(
        /^https:\/\/mydataapidev\.aade\.gr\/RequestTransmittedDocs\?/,
      ),
      expect.objectContaining({ method: "GET" }),
    );
  });
});

/**
 * 2026-09-02: a receipt's URL was built for production, but the credentials
 * actually sent were very likely sandbox's - because sendInvoiceXml used to
 * call getDecryptedCredential (which does its OWN independent read of
 * active_environment) instead of threading through the single environment
 * value it had already resolved for the URL. If that DB setting changed
 * between the two reads (e.g. someone flipping the Business tab's toggle
 * mid-request), the URL and the credentials could silently disagree - no
 * error, just a document filed under the wrong ledger. This locks in that
 * sendInvoiceXml only ever does ONE environment resolution, and passes it
 * explicitly to the credential lookup - which cannot race with itself.
 */
describe("lib/mydata/client - sendInvoiceXml resolves environment exactly once", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn(async () =>
      new Response("<ResponseDoc><statusCode>Success</statusCode></ResponseDoc>", {
        status: 200,
      }),
    );
  });

  it("fetches credentials for the SAME environment used to build the URL", async () => {
    // integration_settings is only ever queried once now (for the URL's
    // environment) - getDecryptedCredentialForEnvironment takes that same
    // value as an explicit parameter rather than re-querying the DB, so
    // there is no longer a second read that could see a different value.
    vi.mocked(createServiceRoleClient).mockReturnValue(
      createMockSupabaseClient({
        integration_settings: {
          data: { active_environment: "production", enabled: true },
          error: null,
        },
      }) as never,
    );
    vi.mocked(getDecryptedCredentialForEnvironment).mockResolvedValue(
      "user-id",
    );

    await sendInvoiceXml("<InvoicesDoc/>");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydatapi.aade.gr/myDATA/SendInvoices",
      expect.anything(),
    );
    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "user_id",
      "production",
    );
    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "subscription_key",
      "production",
    );
  });
});

/**
 * A "phantom success" (2026-09-01: a real MARK/UID came back from AADE, yet
 * the document never showed up in RequestTransmittedDocs or the myDATA
 * portal) is unauditable after the fact unless the raw response body is
 * kept somewhere - the parsed mark/uid alone can't answer "was there
 * something else in that response we didn't check for". These lock in
 * that every call site actually returns the body it received, for every
 * outcome, so the caller can persist it.
 */
describe("lib/mydata/client - raw response is always returned", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDecryptedCredentialForEnvironment).mockResolvedValue(
      "user-id",
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(
      createMockSupabaseClient({
        integration_settings: {
          data: { active_environment: "sandbox", enabled: true },
          error: null,
        },
      }) as never,
    );
  });

  it("sendInvoiceXml returns the exact response body on success", async () => {
    const raw =
      "<ResponseDoc><statusCode>Success</statusCode><invoiceMark>1</invoiceMark></ResponseDoc>";
    global.fetch = vi.fn(async () => new Response(raw, { status: 200 }));

    const result = await sendInvoiceXml("<InvoicesDoc/>");

    expect(result.raw).toBe(raw);
  });

  it("sendInvoiceXml returns the exact response body on an HTTP error", async () => {
    const raw = '{ "statusCode": 404, "message": "Resource not found" }';
    global.fetch = vi.fn(async () => new Response(raw, { status: 404 }));

    const result = await sendInvoiceXml("<InvoicesDoc/>");

    expect(result.ok).toBe(false);
    expect(result.raw).toBe(raw);
  });

  it("sendInvoiceXml returns an empty raw body on a network-level failure", async () => {
    global.fetch = vi.fn(async () => {
      throw new Error("network down");
    });

    const result = await sendInvoiceXml("<InvoicesDoc/>");

    expect(result.ok).toBe(false);
    expect(result.raw).toBe("");
  });

  it("verifyReceiptMark returns the exact response body it received", async () => {
    const raw = "<RequestedDoc><invoice><mark>1</mark></invoice></RequestedDoc>";
    global.fetch = vi.fn(async () => new Response(raw, { status: 200 }));

    const result = await verifyReceiptMark("1", "sandbox");

    expect(result.raw).toBe(raw);
  });
});

describe("lib/mydata/client - requestTransmittedDocs", () => {
  const invoiceA = `<invoice>
      <uid>UA</uid>
      <mark>400000000000001</mark>
      <cancelledByMark>400000000000009</cancelledByMark>
      <issuer><vatNumber>111111111</vatNumber></issuer>
      <invoiceHeader>
        <series>EXP</series>
        <aa>12</aa>
        <issueDate>2026-11-02</issueDate>
        <invoiceType>16.1</invoiceType>
        <currency>EUR</currency>
      </invoiceHeader>
      <invoiceSummary><totalNetValue>10</totalNetValue><totalVatAmount>0</totalVatAmount><totalGrossValue>10</totalGrossValue></invoiceSummary>
    </invoice>`;
  const invoiceB = `<invoice>
      <uid>UB</uid>
      <mark>400000000000002</mark>
      <issuer><vatNumber>111111111</vatNumber></issuer>
      <invoiceHeader>
        <series>0</series>
        <aa>7</aa>
        <issueDate>2026-11-03</issueDate>
        <invoiceType>13.3</invoiceType>
        <currency>EUR</currency>
      </invoiceHeader>
      <invoiceSummary><totalNetValue>20</totalNetValue><totalVatAmount>0</totalVatAmount><totalGrossValue>20</totalGrossValue></invoiceSummary>
    </invoice>`;

  const page1 = `<?xml version="1.0" encoding="utf-8"?>
<RequestedDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0">
  <continuationToken>
    <nextPartitionKey>PK1</nextPartitionKey>
    <nextRowKey>RK1</nextRowKey>
  </continuationToken>
  <invoicesDoc>
    ${invoiceA}
  </invoicesDoc>
</RequestedDoc>`;
  const page2 = `<?xml version="1.0" encoding="utf-8"?>
<RequestedDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0">
  <invoicesDoc>
    ${invoiceB}
  </invoicesDoc>
</RequestedDoc>`;
  const emptyPage = `<RequestedDoc><invoicesDoc></invoicesDoc></RequestedDoc>`;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDecryptedCredentialForEnvironment).mockResolvedValue(
      "user-id",
    );
    global.fetch = vi.fn(async () => new Response(emptyPage, { status: 200 }));
  });

  it("GETs the sandbox URL with no prefix and mark=0", async () => {
    await requestTransmittedDocs({ environment: "sandbox" });

    expect(fetch).toHaveBeenCalledWith(
      "https://mydataapidev.aade.gr/RequestTransmittedDocs?mark=0",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("GETs the production URL WITH the /myDATA prefix", async () => {
    await requestTransmittedDocs({ environment: "production" });

    expect(fetch).toHaveBeenCalledWith(
      "https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs?mark=0",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("passes dateFrom, dateTo and invType through", async () => {
    await requestTransmittedDocs({
      dateFrom: "01/11/2026",
      dateTo: "30/11/2026",
      invType: "16.1",
      environment: "sandbox",
    });

    const url = new URL(String(vi.mocked(fetch).mock.calls[0][0]));
    expect(url.pathname).toBe("/RequestTransmittedDocs");
    expect(url.searchParams.get("mark")).toBe("0");
    expect(url.searchParams.get("dateFrom")).toBe("01/11/2026");
    expect(url.searchParams.get("dateTo")).toBe("30/11/2026");
    expect(url.searchParams.get("invType")).toBe("16.1");
    expect(url.searchParams.has("nextPartitionKey")).toBe(false);
  });

  it("sends the credentials for the requested environment", async () => {
    await requestTransmittedDocs({ environment: "sandbox" });

    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "user_id",
      "sandbox",
    );
    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "subscription_key",
      "sandbox",
    );
  });

  it("follows the continuation token across pages and concatenates", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(page1, { status: 200 }))
      .mockResolvedValueOnce(new Response(page2, { status: 200 }));

    const result = await requestTransmittedDocs({
      invType: "16.1",
      environment: "sandbox",
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    const second = new URL(String(vi.mocked(fetch).mock.calls[1][0]));
    expect(second.searchParams.get("mark")).toBe("0");
    expect(second.searchParams.get("invType")).toBe("16.1");
    expect(second.searchParams.get("nextPartitionKey")).toBe("PK1");
    expect(second.searchParams.get("nextRowKey")).toBe("RK1");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents.map((d) => d.mark)).toEqual([
      "400000000000001",
      "400000000000002",
    ]);
  });

  it("parses series, aa, cancelledByMark and keeps each invoice's raw XML", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(page1, { status: 200 }))
      .mockResolvedValueOnce(new Response(page2, { status: 200 }));

    const result = await requestTransmittedDocs({ environment: "sandbox" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b] = result.documents;
    expect(a).toMatchObject({
      uid: "UA",
      series: "EXP",
      aa: "12",
      cancelledByMark: "400000000000009",
      invoiceType: "16.1",
      totalGrossValue: 10,
      rawXml: invoiceA,
    });
    expect(b).toMatchObject({
      uid: "UB",
      series: "0",
      aa: "7",
      cancelledByMark: null,
      invoiceType: "13.3",
      rawXml: invoiceB,
    });
  });

  it("returns ok:false with the body on an HTTP error", async () => {
    const raw = "Internal error";
    global.fetch = vi.fn(async () => new Response(raw, { status: 500 }));

    const result = await requestTransmittedDocs({ environment: "sandbox" });

    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("HTTP 500"),
      raw,
    });
  });

  it("returns ok:false with an empty raw on a network failure", async () => {
    global.fetch = vi.fn(async () => {
      throw new Error("network down");
    });

    const result = await requestTransmittedDocs({ environment: "sandbox" });

    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("network down"),
      raw: "",
    });
  });

  it("stops after 20 pages and fails rather than returning a partial import", async () => {
    global.fetch = vi.fn(async () => new Response(page1, { status: 200 }));

    const result = await requestTransmittedDocs({ environment: "sandbox" });

    expect(fetch).toHaveBeenCalledTimes(20);
    expect(result.ok).toBe(false);
  });
});

describe("lib/mydata/client - cancelInvoice", () => {
  const success = `<ResponseDoc><response><statusCode>Success</statusCode><cancellationMark>400001234567890</cancellationMark></response></ResponseDoc>`;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDecryptedCredentialForEnvironment).mockImplementation(
      async (_provider, key) => (key === "user_id" ? "user-id" : "sub-key"),
    );
    global.fetch = vi.fn(async () => new Response(success, { status: 200 }));
  });

  it("POSTs to the sandbox URL with both credential headers", async () => {
    await cancelInvoice("400001", "sandbox");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydataapidev.aade.gr/CancelInvoice?mark=400001",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "aade-user-id": "user-id",
          "ocp-apim-subscription-key": "sub-key",
        }),
      }),
    );
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(init?.body).toBeUndefined();
    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "user_id",
      "sandbox",
    );
    expect(getDecryptedCredentialForEnvironment).toHaveBeenCalledWith(
      "aade_mydata",
      "subscription_key",
      "sandbox",
    );
  });

  it("parses the cancellationMark on success", async () => {
    const result = await cancelInvoice("400001", "sandbox");

    expect(result).toEqual({
      ok: true,
      cancellationMark: "400001234567890",
      raw: success,
    });
  });

  it("surfaces AADE's validation messages when the cancellation is refused", async () => {
    const raw = `<ResponseDoc><response><statusCode>ValidationError</statusCode><errors><error><message>Invoice already cancelled</message><code>228</code></error></errors></response></ResponseDoc>`;
    global.fetch = vi.fn(async () => new Response(raw, { status: 200 }));

    const result = await cancelInvoice("400001", "sandbox");

    expect(result).toEqual({
      ok: false,
      error: "myDATA refused the cancellation: Invoice already cancelled",
      raw,
    });
  });

  it("reports rejected credentials on HTTP 401, naming the environment", async () => {
    global.fetch = vi.fn(async () => new Response("denied", { status: 401 }));

    const result = await cancelInvoice("400001", "sandbox");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/credentials \(HTTP 401\)/);
    expect(result.error).toContain("sandbox");
    expect(result.raw).toBe("denied");
  });

  it("returns ok:false with the body on another HTTP error", async () => {
    global.fetch = vi.fn(async () => new Response("boom", { status: 500 }));

    const result = await cancelInvoice("400001", "sandbox");

    expect(result).toEqual({
      ok: false,
      error: "myDATA returned HTTP 500: boom",
      raw: "boom",
    });
  });

  it("fails when Success carries no cancellationMark", async () => {
    const raw = `<ResponseDoc><response><statusCode>Success</statusCode></response></ResponseDoc>`;
    global.fetch = vi.fn(async () => new Response(raw, { status: 200 }));

    const result = await cancelInvoice("400001", "sandbox");

    expect(result).toEqual({
      ok: false,
      error: "myDATA accepted the cancellation but returned no cancellation MARK",
      raw,
    });
  });

  it("returns ok:false with an empty raw on a network failure", async () => {
    global.fetch = vi.fn(async () => {
      throw new Error("network down");
    });

    const result = await cancelInvoice("400001", "sandbox");

    expect(result).toEqual({
      ok: false,
      error: "Could not reach myDATA (sandbox): network down",
      raw: "",
    });
  });

  it.each(["", "abc", "4000-01", "400001&mark=1", " 400001", "1".repeat(21)])(
    "throws on a non-digit MARK %j without calling fetch or decrypting",
    async (mark) => {
      await expect(cancelInvoice(mark, "sandbox")).rejects.toThrow(
        ExpectedError,
      );
      await expect(cancelInvoice(mark, "sandbox")).rejects.toThrow(
        "Not a valid MARK",
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
    },
  );
});

describe("lib/mydata/client - expense characterizations", () => {
  const invoice = (mark: string) =>
    `<invoice><uid>U${mark}</uid><mark>${mark}</mark><issuer><vatNumber>111111111</vatNumber></issuer><invoiceHeader><series>A</series><aa>7</aa><issueDate>2026-10-01</issueDate><invoiceType>2.1</invoiceType></invoiceHeader></invoice>`;
  const token =
    "<continuationToken><nextPartitionKey>PK</nextPartitionKey><nextRowKey>RK</nextRowKey></continuationToken>";
  // The namespace prefix, and an xmlns on the list, as the XSD allows.
  const classification = (invoiceMark: string, body: string) =>
    `<expensesClassificationsDoc xmlns:ecls="https://www.aade.gr/myDATA/expensesClassificaton/v1.0"><expensesInvoiceClassification><ecls:invoiceMark>${invoiceMark}</ecls:invoiceMark><ecls:classificationMark>900</ecls:classificationMark>${body}</expensesInvoiceClassification></expensesClassificationsDoc>`;
  const doc = (inner: string) => `<RequestedDoc>${inner}</RequestedDoc>`;

  function respond(...bodies: string[]) {
    const mock = vi.fn();
    for (const body of bodies) mock.mockResolvedValueOnce(new Response(body));
    global.fetch = mock;
    return mock;
  }

  it("requestDocs follows the continuation token and joins the pages", async () => {
    const mock = respond(
      doc(`${token}<invoicesDoc>${invoice("1")}</invoicesDoc>`),
      doc(
        `<invoicesDoc>${invoice("2")}</invoicesDoc><cancelledInvoicesDoc><cancelledInvoice><invoiceMark>1</invoiceMark><cancellationMark>55</cancellationMark></cancelledInvoice></cancelledInvoicesDoc>`,
      ),
    );

    const result = await requestDocs({ mark: "0", environment: "sandbox" });

    expect(mock).toHaveBeenCalledTimes(2);
    const second = new URL(mock.mock.calls[1][0]);
    expect(second.searchParams.get("nextPartitionKey")).toBe("PK");
    expect(second.searchParams.get("nextRowKey")).toBe("RK");
    if (!result.ok) throw new Error(result.error);
    // The cancellation of document 1 was on the other page.
    expect(
      result.invoices.map((i) => [i.mark, i.series, i.aa, i.cancelledByMark]),
    ).toEqual([
      ["1", "A", "7", "55"],
      ["2", "A", "7", null],
    ]);
  });

  it("requestDocs fails rather than returning only the first page", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(doc(`${token}<invoicesDoc>${invoice("1")}</invoicesDoc>`)),
      )
      .mockResolvedValueOnce(new Response("down", { status: 500 }));
    global.fetch = mock;

    const result = await requestDocs({ mark: "0", environment: "sandbox" });
    expect(result).toMatchObject({ ok: false, status: 500 });
  });

  it("requestExpenseClassifications reads characterizations and rejections", async () => {
    const mock = respond(
      doc(
        classification(
          "1",
          "<ecls:invoicesExpensesClassificationDetails><ecls:lineNumber>1</ecls:lineNumber></ecls:invoicesExpensesClassificationDetails>",
        ) +
          classification("2", "<ecls:transactionMode>1</ecls:transactionMode>"),
      ),
    );

    const result = await requestExpenseClassifications({
      mark: "0",
      environment: "sandbox",
    });

    expect(mock.mock.calls[0][0]).toBe(
      "https://mydataapidev.aade.gr/RequestTransmittedDocs?mark=0",
    );
    expect(result).toEqual({
      ok: true,
      classifications: [
        { invoiceMark: "1", classificationMark: "900", transactionMode: null },
        { invoiceMark: "2", classificationMark: "900", transactionMode: 1 },
      ],
    });
  });

  it("treats a self-closing list as empty", async () => {
    respond(doc("<expensesClassificationsDoc /><invoicesDoc />"));
    expect(
      await requestExpenseClassifications({ mark: "0", environment: "sandbox" }),
    ).toEqual({ ok: true, classifications: [] });
  });

  it("requestE3ExpenseMarks keeps only expense rows, once per MARK", async () => {
    const row = (mark: string, category: string) =>
      `<E3Info><V_Afm>111111111</V_Afm><V_Mark>${mark}</V_Mark><V_Class_Category>${category}</V_Class_Category></E3Info>`;
    respond(
      `<RequestedE3Info>${row("1", "category2_5")}${row("1", "category2_4")}${row("2", "category1_3")}<E3Info><V_Mark>3</V_Mark></E3Info></RequestedE3Info>`,
    );

    expect(
      await requestE3ExpenseMarks({
        dateFrom: "01/08/2026",
        dateTo: "24/08/2026",
        environment: "sandbox",
      }),
    ).toEqual({ ok: true, marks: ["1"] });
  });
});
