import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/viva/log", () => ({ logVivaCall: vi.fn(async () => {}) }));

import { logVivaCall } from "@/lib/viva/log";
import {
  VivaError,
  checkoutUrl,
  createPaymentOrder,
  extractNumericField,
  getAccessToken,
  getVivaPublicStatus,
  getWebhookKey,
  isVivaConfigured,
  resetVivaTokenCache,
  retrieveTransaction,
} from "@/lib/viva/client";

const ENV = {
  VIVA_ENVIRONMENT: "demo",
  VIVA_MERCHANT_ID: "merchant-id",
  VIVA_API_KEY: "api-key",
  VIVA_CLIENT_ID: "client-id",
  VIVA_CLIENT_SECRET: "client-secret",
  VIVA_SOURCE_CODE: "1234",
} as const;

const TRANSACTION_ID = "2b4c6b5b-49ff-4e46-adc5-f53740212361";
// Bigger than Number.MAX_SAFE_INTEGER: JSON.parse would round it.
const BIG_ORDER_CODE = "9007199254740993";

function tokenResponse(token = "token-1", expiresIn = 3600): Response {
  return new Response(
    JSON.stringify({ access_token: token, expires_in: expiresIn, token_type: "Bearer" }),
    { status: 200 },
  );
}

type FetchHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Answers the token endpoint itself; everything else goes to `api`. */
function mockFetch(api: FetchHandler, token: () => Response = () => tokenResponse()) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/connect/token")) return token();
    return api(url, init ?? {});
  });
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

function callsTo(fn: ReturnType<typeof mockFetch>, suffix: string) {
  return fn.mock.calls.filter(([url]) => String(url).includes(suffix));
}

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  resetVivaTokenCache();
  vi.mocked(logVivaCall).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("isVivaConfigured", () => {
  it("is true when every VIVA_* variable is set", () => {
    expect(isVivaConfigured()).toBe(true);
  });

  it.each(Object.keys(ENV))("is false when %s is missing", (key) => {
    vi.stubEnv(key, "");
    expect(isVivaConfigured()).toBe(false);
  });

  it("is false for an unknown VIVA_ENVIRONMENT", () => {
    vi.stubEnv("VIVA_ENVIRONMENT", "production");
    expect(isVivaConfigured()).toBe(false);
  });

  it("makes every call fail when not configured, without touching the network", async () => {
    vi.stubEnv("VIVA_CLIENT_SECRET", "");
    const fetchMock = mockFetch(() => new Response("{}"));

    await expect(getAccessToken()).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getVivaPublicStatus", () => {
  it("never exposes a secret and masks the Merchant ID", () => {
    vi.stubEnv("VIVA_MERCHANT_ID", "c1d2e3f4-aaaa-bbbb-cccc-1234567890ab");
    const status = getVivaPublicStatus();
    expect(status).toEqual({
      configured: true,
      environment: "demo",
      merchantIdMasked: "••••••••90ab",
      sourceCode: "1234",
      missing: [],
    });
    const json = JSON.stringify(status);
    for (const secret of ["api-key", "client-id", "client-secret", "c1d2e3f4"]) {
      expect(json).not.toContain(secret);
    }
  });

  it("lists missing variables by name", () => {
    vi.stubEnv("VIVA_CLIENT_SECRET", "");
    vi.stubEnv("VIVA_SOURCE_CODE", "");
    const status = getVivaPublicStatus();
    expect(status.configured).toBe(false);
    expect(status.missing).toEqual(["VIVA_CLIENT_SECRET", "VIVA_SOURCE_CODE"]);
  });

  it("flags an invalid environment without dropping other missing names", () => {
    vi.stubEnv("VIVA_ENVIRONMENT", "production");
    vi.stubEnv("VIVA_API_KEY", "");
    const status = getVivaPublicStatus();
    expect(status.environment).toBeNull();
    expect(status.missing).toEqual([
      "VIVA_ENVIRONMENT (must be demo or live)",
      "VIVA_API_KEY",
    ]);
  });
});

describe("access token", () => {
  it("posts client credentials with Basic auth to the demo accounts host", async () => {
    const fetchMock = mockFetch(() => new Response("{}"));

    await expect(getAccessToken()).resolves.toBe("token-1");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://demo-accounts.vivapayments.com/connect/token");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`,
    );
    expect(String(init?.body)).toBe("grant_type=client_credentials");
  });

  it("uses the live accounts host when VIVA_ENVIRONMENT=live", async () => {
    vi.stubEnv("VIVA_ENVIRONMENT", "live");
    const fetchMock = mockFetch(() => new Response("{}"));

    await getAccessToken();

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://accounts.vivapayments.com/connect/token",
    );
  });

  it("is cached until shortly before it expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
    let n = 0;
    const fetchMock = mockFetch(
      () => new Response("{}"),
      () => tokenResponse(`token-${++n}`, 3600),
    );

    expect(await getAccessToken()).toBe("token-1");
    vi.setSystemTime(new Date("2026-11-30T10:58:00Z"));
    expect(await getAccessToken()).toBe("token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Inside the refresh margin (one minute before expiry): a new token.
    vi.setSystemTime(new Date("2026-11-30T10:59:30Z"));
    expect(await getAccessToken()).toBe("token-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shares one request between concurrent callers", async () => {
    const fetchMock = mockFetch(() => new Response("{}"));

    const tokens = await Promise.all([getAccessToken(), getAccessToken(), getAccessToken()]);

    expect(tokens).toEqual(["token-1", "token-1", "token-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a token after the credentials change", async () => {
    let n = 0;
    const fetchMock = mockFetch(
      () => new Response("{}"),
      () => tokenResponse(`token-${++n}`),
    );

    await getAccessToken();
    vi.stubEnv("VIVA_ENVIRONMENT", "live");
    expect(await getAccessToken()).toBe("token-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws a VivaError that does not leak the secret on a refused token request", async () => {
    mockFetch(
      () => new Response("{}"),
      () => new Response('{"error":"invalid_client"}', { status: 400 }),
    );

    const error = await getAccessToken().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VivaError);
    expect((error as VivaError).status).toBe(400);
    expect((error as Error).message).not.toContain("client-secret");
  });

  it("does not cache a failed token request", async () => {
    let n = 0;
    mockFetch(
      () => new Response("{}"),
      () => (++n === 1 ? new Response("", { status: 500 }) : tokenResponse("token-ok")),
    );

    await expect(getAccessToken()).rejects.toThrow(VivaError);
    await expect(getAccessToken()).resolves.toBe("token-ok");
  });
});

describe("createPaymentOrder", () => {
  const input = {
    amountCents: 12050,
    customerTrns: "Δίδακτρα Νοεμβρίου",
    merchantTrns: "order-uuid",
    email: "parent@example.com",
    fullName: "Μαρία Παπαδοπούλου",
  };

  it("posts the order payload with the Bearer token to the demo API", async () => {
    const fetchMock = mockFetch(
      () => new Response(`{"orderCode": ${BIG_ORDER_CODE}}`, { status: 200 }),
    );

    await createPaymentOrder(input);

    const [[url, init]] = callsTo(fetchMock, "/checkout/v2/orders");
    expect(url).toBe("https://demo-api.vivapayments.com/checkout/v2/orders");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer token-1",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 12050,
      customerTrns: "Δίδακτρα Νοεμβρίου",
      customer: {
        email: "parent@example.com",
        fullName: "Μαρία Παπαδοπούλου",
        requestLang: "el-GR",
      },
      paymentTimeout: 3600,
      sourceCode: "1234",
      merchantTrns: "order-uuid",
    });
  });

  it("leaves out email and fullName when not given", async () => {
    const fetchMock = mockFetch(() => new Response(`{"orderCode": 1}`));

    await createPaymentOrder({ amountCents: 100, customerTrns: "x", merchantTrns: "y" });

    const [[, init]] = callsTo(fetchMock, "/checkout/v2/orders");
    expect(JSON.parse(String(init?.body)).customer).toEqual({ requestLang: "el-GR" });
  });

  it("returns a 16-digit order code as an exact string", async () => {
    mockFetch(() => new Response(`{"orderCode": ${BIG_ORDER_CODE}}`));

    const { orderCode } = await createPaymentOrder(input);

    expect(orderCode).toBe(BIG_ORDER_CODE);
    // Proof that a JSON.parse-based read would have been wrong:
    expect(String(JSON.parse(`{"o": ${BIG_ORDER_CODE}}`).o)).not.toBe(BIG_ORDER_CODE);
  });

  it("reads the PascalCase OrderCode response shape too", async () => {
    mockFetch(
      () =>
        new Response(
          `{"OrderCode": 1403426798772601, "ErrorCode": 0, "ErrorText": null, "Success": true}`,
        ),
    );

    await expect(createPaymentOrder(input)).resolves.toEqual({
      orderCode: "1403426798772601",
    });
  });

  it.each([0, -5, 12.5, Number.NaN])("rejects an amount of %s cents without calling Viva", async (amountCents) => {
    const fetchMock = mockFetch(() => new Response(`{"orderCode": 1}`));

    await expect(createPaymentOrder({ ...input, amountCents })).rejects.toThrow(VivaError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects descriptions longer than Viva allows", async () => {
    mockFetch(() => new Response(`{"orderCode": 1}`));

    await expect(
      createPaymentOrder({ ...input, customerTrns: "x".repeat(2049) }),
    ).rejects.toThrow(/customerTrns/);
  });

  it("throws a VivaError with the status on an HTTP error", async () => {
    mockFetch(() => new Response('{"message":"bad source"}', { status: 400 }));

    const error = await createPaymentOrder(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VivaError);
    expect((error as VivaError).status).toBe(400);
    expect((error as Error).message).toContain("bad source");
    expect((error as Error).message).not.toContain("token-1");
  });

  it("throws when the response carries no order code", async () => {
    mockFetch(() => new Response(`{"ErrorCode": 0}`));

    await expect(createPaymentOrder(input)).rejects.toThrow(/no order code/);
  });

  it("wraps a network failure in a VivaError", async () => {
    mockFetch(() => {
      throw new Error("socket hang up");
    });

    await expect(createPaymentOrder(input)).rejects.toThrow(/Could not reach Viva.*socket hang up/);
  });

  it("drops the cached token after a 401 so the next call gets a fresh one", async () => {
    let n = 0;
    let first = true;
    const fetchMock = mockFetch(
      () => {
        if (first) {
          first = false;
          return new Response("", { status: 401 });
        }
        return new Response(`{"orderCode": 5}`);
      },
      () => tokenResponse(`token-${++n}`),
    );

    await expect(createPaymentOrder(input)).rejects.toThrow(VivaError);
    await expect(createPaymentOrder(input)).resolves.toEqual({ orderCode: "5" });
    expect(callsTo(fetchMock, "/connect/token")).toHaveLength(2);
  });
});

describe("retrieveTransaction", () => {
  const body = `{
    "email": "someone@example.com",
    "amount": 120.5,
    "orderCode": ${BIG_ORDER_CODE},
    "statusId": "F",
    "fullName": "George Seferis",
    "transactionTypeId": 5,
    "bankId": "NET_VISA"
  }`;

  it("GETs the transaction and returns status, exact order code and amount", async () => {
    const fetchMock = mockFetch(() => new Response(body));

    const tx = await retrieveTransaction(TRANSACTION_ID);

    const [[url, init]] = callsTo(fetchMock, "/checkout/v2/transactions/");
    expect(url).toBe(
      `https://demo-api.vivapayments.com/checkout/v2/transactions/${TRANSACTION_ID}`,
    );
    expect(init?.method).toBe("GET");
    expect(tx).toEqual({
      transactionId: TRANSACTION_ID,
      statusId: "F",
      orderCode: BIG_ORDER_CODE,
      amount: 120.5,
      amountCents: 12050,
      transactionTypeId: 5,
      bankId: "NET_VISA",
    });
  });

  it("converts awkward float amounts to exact cents", async () => {
    mockFetch(() => new Response(`{"amount": 0.29, "orderCode": 1, "statusId": "F"}`));

    await expect(retrieveTransaction(TRANSACTION_ID)).resolves.toMatchObject({
      amountCents: 29,
    });
  });

  it("refuses a transaction id that is not a UUID, without calling Viva", async () => {
    const fetchMock = mockFetch(() => new Response(body));

    await expect(retrieveTransaction("../orders")).rejects.toThrow(/Invalid/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws a 404 VivaError for an unknown transaction", async () => {
    mockFetch(() => new Response("", { status: 404 }));

    const error = await retrieveTransaction(TRANSACTION_ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VivaError);
    expect((error as VivaError).status).toBe(404);
  });

  it("throws on an incomplete transaction body", async () => {
    mockFetch(() => new Response(`{"statusId": "F"}`));

    await expect(retrieveTransaction(TRANSACTION_ID)).rejects.toThrow(/incomplete/);
  });

  it("throws on a body that is not JSON", async () => {
    mockFetch(() => new Response("<html>oops</html>"));

    await expect(retrieveTransaction(TRANSACTION_ID)).rejects.toThrow(/unreadable/);
  });
});

describe("getWebhookKey", () => {
  it("GETs the webhook token endpoint with the Bearer token", async () => {
    const fetchMock = mockFetch(() => new Response(`{"key": "ABC123"}`));

    await expect(getWebhookKey()).resolves.toBe("ABC123");

    const [[url, init]] = callsTo(fetchMock, "/webhooks/token");
    expect(url).toBe("https://demo-api.vivapayments.com/acquiring/v1/webhooks/token");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer token-1",
    );
  });

  it("accepts the capitalised Key shape", async () => {
    mockFetch(() => new Response(`{"Key": "DEF456"}`));

    await expect(getWebhookKey()).resolves.toBe("DEF456");
  });

  it("throws when no key comes back", async () => {
    mockFetch(() => new Response(`{}`));

    await expect(getWebhookKey()).rejects.toThrow(/no webhook key/);
  });
});

describe("checkoutUrl", () => {
  it("points at the demo Smart Checkout page", () => {
    expect(checkoutUrl(BIG_ORDER_CODE)).toBe(
      `https://demo.vivapayments.com/web/checkout?ref=${BIG_ORDER_CODE}`,
    );
  });

  it("points at the live Smart Checkout page in live mode", () => {
    vi.stubEnv("VIVA_ENVIRONMENT", "live");
    expect(checkoutUrl("1403426798772601")).toBe(
      "https://www.vivapayments.com/web/checkout?ref=1403426798772601",
    );
  });

  it("rejects anything that is not a numeric order code", () => {
    expect(() => checkoutUrl("123&evil=1")).toThrow(VivaError);
  });
});

describe("extractNumericField", () => {
  it("handles quoted values and returns null when absent", () => {
    expect(extractNumericField(`{"orderCode":"42"}`, "orderCode")).toBe("42");
    expect(extractNumericField(`{"other":1}`, "orderCode")).toBeNull();
  });
});

describe("call log", () => {
  function loggedEntries() {
    return vi.mocked(logVivaCall).mock.calls.map(([entry]) => entry);
  }

  it("logs the token call by status only, never the token", async () => {
    mockFetch(() => new Response(`{"orderCode": 1}`), () => tokenResponse("secret-token"));
    await createPaymentOrder(
      { amountCents: 100, customerTrns: "x", merchantTrns: "y" },
      { orderId: "order-1" },
    );

    const token = loggedEntries().find((e) => e.kind === "token");
    expect(token).toMatchObject({ kind: "token", success: true, httpStatus: 200 });
    expect(token?.response).toBeUndefined();
    expect(JSON.stringify(loggedEntries())).not.toContain("secret-token");
    expect(JSON.stringify(loggedEntries())).not.toContain(ENV.VIVA_CLIENT_SECRET);
  });

  it("logs an order call with its request, response and order context", async () => {
    mockFetch(() => new Response(`{"orderCode": ${BIG_ORDER_CODE}}`));
    await createPaymentOrder(
      { amountCents: 2500, customerTrns: "Δίδακτρα", merchantTrns: "order-1" },
      { orderId: "order-1" },
    );

    const entry = loggedEntries().find((e) => e.kind === "create_order");
    expect(entry).toMatchObject({
      orderId: "order-1",
      environment: "demo",
      success: true,
      httpStatus: 200,
      response: `{"orderCode": ${BIG_ORDER_CODE}}`,
    });
    expect(entry?.requestBody).toMatchObject({ amount: 2500, sourceCode: "1234" });
  });

  it("logs a failed call with Viva's error body", async () => {
    mockFetch(() => new Response('{"message":"bad source"}', { status: 400 }));
    await expect(
      createPaymentOrder({ amountCents: 100, customerTrns: "x", merchantTrns: "y" }),
    ).rejects.toThrow(VivaError);

    const entry = loggedEntries().find((e) => e.kind === "create_order");
    expect(entry).toMatchObject({
      success: false,
      httpStatus: 400,
      response: '{"message":"bad source"}',
    });
    expect(entry?.error).toMatch(/HTTP 400/);
  });

  it("logs a network failure", async () => {
    mockFetch(() => {
      throw new Error("ECONNRESET");
    });
    await expect(retrieveTransaction(TRANSACTION_ID)).rejects.toThrow(VivaError);

    const entry = loggedEntries().find((e) => e.kind === "retrieve_transaction");
    expect(entry).toMatchObject({
      success: false,
      httpStatus: null,
      transactionId: TRANSACTION_ID,
    });
    expect(entry?.error).toMatch(/ECONNRESET/);
  });

  it("links a transaction lookup to its order code from Viva's answer", async () => {
    mockFetch(
      () =>
        new Response(
          `{"amount": 10, "orderCode": ${BIG_ORDER_CODE}, "statusId": "F"}`,
        ),
    );
    await retrieveTransaction(TRANSACTION_ID);

    const entry = loggedEntries().find((e) => e.kind === "retrieve_transaction");
    expect(entry).toMatchObject({
      transactionId: TRANSACTION_ID,
      orderCode: BIG_ORDER_CODE,
      success: true,
    });
  });

  it("never logs the webhook verification key", async () => {
    mockFetch(() => new Response(`{"key": "SECRET-KEY"}`));
    await getWebhookKey();

    const entry = loggedEntries().find((e) => e.kind === "webhook_key");
    expect(entry).toMatchObject({ success: true, httpStatus: 200 });
    expect(JSON.stringify(loggedEntries())).not.toContain("SECRET-KEY");
  });
});

describe("retrieveTransaction - payment method fields", () => {
  it("returns Viva's transaction type and bank id", async () => {
    mockFetch(
      () =>
        new Response(
          `{"amount": 10, "orderCode": 1, "statusId": "F", "transactionTypeId": 60, "bankId": "NET_IRIS"}`,
        ),
    );
    const transaction = await retrieveTransaction(TRANSACTION_ID);
    expect(transaction.transactionTypeId).toBe(60);
    expect(transaction.bankId).toBe("NET_IRIS");
  });

  it("returns null when Viva leaves them out", async () => {
    mockFetch(() => new Response(`{"amount": 10, "orderCode": 1, "statusId": "F"}`));
    const transaction = await retrieveTransaction(TRANSACTION_ID);
    expect(transaction.transactionTypeId).toBeNull();
    expect(transaction.bankId).toBeNull();
  });
});
