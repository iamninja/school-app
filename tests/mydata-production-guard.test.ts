import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServiceRoleClient } from "@/lib/supabase/server";
import { getDecryptedCredentialForEnvironment } from "@/lib/integrations/credentials";
import { ExpectedError } from "@/lib/expected-error";
import {
  assertMyDataProductionAllowed,
  assertOnlinePaymentMyDataProductionAllowed,
  cancelInvoice,
  isMyDataProductionAllowed,
  requestDocs,
  requestTransmittedDocs,
  sendInvoiceXml,
  verifyReceiptMark,
} from "@/lib/mydata/client";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/integrations/credentials", () => ({
  getDecryptedCredentialForEnvironment: vi.fn(async () => "secret"),
}));

/**
 * Only the myDATA sandbox may ever be reached from local dev, Vercel
 * previews and tests. Production (mydatapi.aade.gr) needs BOTH
 * VERCEL_ENV=production and NODE_ENV=production, whatever
 * integration_settings.active_environment says.
 */

function setEnv(vercelEnv: string | undefined, nodeEnv: string) {
  // stubEnv(undefined) deletes the variable.
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("NODE_ENV", nodeEnv);
}

const COMBINATIONS: [string | undefined, string, boolean][] = [
  ["production", "production", true],
  ["preview", "production", false], // Vercel preview deployment
  ["development", "production", false], // vercel dev / local production build
  [undefined, "production", false], // `next build && next start` locally
  [undefined, "development", false], // `npm run dev`
  ["production", "development", false], // dev server with prod env pulled
  ["production", "test", false],
  [undefined, "test", false], // vitest
  ["Production", "production", false], // exact match only
];

beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = vi.fn(async () =>
    new Response("<ResponseDoc><statusCode>Success</statusCode></ResponseDoc>"),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isMyDataProductionAllowed / assertMyDataProductionAllowed", () => {
  it.each(COMBINATIONS)(
    "VERCEL_ENV=%s NODE_ENV=%s -> allowed: %s",
    (vercelEnv, nodeEnv, allowed) => {
      setEnv(vercelEnv, nodeEnv);

      expect(isMyDataProductionAllowed()).toBe(allowed);
      if (allowed) {
        expect(() => assertMyDataProductionAllowed()).not.toThrow();
      } else {
        expect(() => assertMyDataProductionAllowed()).toThrow(ExpectedError);
        expect(() => assertMyDataProductionAllowed()).toThrow(
          /myDATA production is disabled in this environment/,
        );
      }
    },
  );
});

describe("assertOnlinePaymentMyDataProductionAllowed", () => {
  it.each([
    ["production", "production", "live", true],
    ["production", "production", "demo", false],
    ["production", "production", undefined, false],
    ["preview", "production", "live", false],
    [undefined, "development", "live", false],
    [undefined, "test", "demo", false],
  ] as [string | undefined, string, string | undefined, boolean][])(
    "VERCEL_ENV=%s NODE_ENV=%s VIVA_ENVIRONMENT=%s -> allowed: %s",
    (vercelEnv, nodeEnv, vivaEnv, allowed) => {
      setEnv(vercelEnv, nodeEnv);
      vi.stubEnv("VIVA_ENVIRONMENT", vivaEnv);

      if (allowed) {
        expect(() => assertOnlinePaymentMyDataProductionAllowed()).not.toThrow();
      } else {
        expect(() => assertOnlinePaymentMyDataProductionAllowed()).toThrow(
          ExpectedError,
        );
      }
    },
  );

  it("names Viva when only the Viva environment is wrong", () => {
    setEnv("production", "production");
    vi.stubEnv("VIVA_ENVIRONMENT", "demo");

    expect(() => assertOnlinePaymentMyDataProductionAllowed()).toThrow(/Viva/);
  });
});

describe("every production call site goes through the guard", () => {
  beforeEach(() => {
    // A dev server, even with the Business tab switched to production.
    setEnv(undefined, "development");
    vi.mocked(createServiceRoleClient).mockReturnValue(
      createMockSupabaseClient({
        integration_settings: {
          data: { active_environment: "production", enabled: true },
          error: null,
        },
      }) as never,
    );
  });

  it("sendInvoiceXml refuses production read from integration_settings", async () => {
    await expect(sendInvoiceXml("<InvoicesDoc/>")).rejects.toThrow(
      /myDATA production is disabled/,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
  });

  it("sendInvoiceXml refuses an explicitly passed production environment", async () => {
    await expect(sendInvoiceXml("<InvoicesDoc/>", "production")).rejects.toThrow(
      ExpectedError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requestDocs refuses production", async () => {
    await expect(
      requestDocs({ mark: "0", environment: "production" }),
    ).rejects.toThrow(ExpectedError);
    expect(fetch).not.toHaveBeenCalled();
    expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
  });

  it("verifyReceiptMark refuses production", async () => {
    await expect(verifyReceiptMark("400001", "production")).rejects.toThrow(
      ExpectedError,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
  });

  it("requestTransmittedDocs refuses production", async () => {
    await expect(
      requestTransmittedDocs({ environment: "production" }),
    ).rejects.toThrow(ExpectedError);
    expect(fetch).not.toHaveBeenCalled();
    expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
  });

  it("cancelInvoice refuses production", async () => {
    await expect(cancelInvoice("400001", "production")).rejects.toThrow(
      ExpectedError,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(getDecryptedCredentialForEnvironment).not.toHaveBeenCalled();
  });

  it("the sandbox still works in the same environment", async () => {
    await sendInvoiceXml("<InvoicesDoc/>", "sandbox");
    await requestDocs({ mark: "0", environment: "sandbox" });
    await verifyReceiptMark("1", "sandbox");
    await requestTransmittedDocs({ environment: "sandbox" });
    await cancelInvoice("1", "sandbox");

    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls).toHaveLength(5);
    for (const url of urls) {
      expect(url.startsWith("https://mydataapidev.aade.gr/")).toBe(true);
    }
  });

  it("sendInvoiceXml with an explicit environment does not re-read integration_settings", async () => {
    await sendInvoiceXml("<InvoicesDoc/>", "sandbox");

    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it("the production deployment itself can reach production", async () => {
    setEnv("production", "production");

    await sendInvoiceXml("<InvoicesDoc/>");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydatapi.aade.gr/myDATA/SendInvoices",
      expect.anything(),
    );
  });

  it("the production deployment can cancel in production", async () => {
    setEnv("production", "production");

    await cancelInvoice("400001", "production");

    expect(fetch).toHaveBeenCalledWith(
      "https://mydatapi.aade.gr/myDATA/CancelInvoice?mark=400001",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
