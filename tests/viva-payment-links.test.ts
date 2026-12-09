import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ host: "localhost:3000" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));
vi.mock("@/lib/auth/require-teacher", () => ({ requireTeacher: vi.fn() }));
vi.mock("@/lib/viva/client", () => ({ isVivaConfigured: vi.fn(() => true) }));
vi.mock("@/lib/viva/orders", () => ({
  buildPaymentOptions: vi.fn(async () => ({ balanceDue: 40 })),
  startPayment: vi.fn(async () => "https://demo.vivapayments.com/web/checkout?ref=1"),
}));

import { headers } from "next/headers";
import {
  createFamilyPaymentLinkAction,
  deleteFamilyPaymentLinkAction,
  getFamilyPaymentLinkAction,
} from "@/app/protected/teacher/billing-actions";
import { getLinkPaymentOptionsAction, startLinkPaymentAction } from "@/app/pay/link-actions";
import { requireTeacher } from "@/lib/auth/require-teacher";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { isVivaConfigured } from "@/lib/viva/client";
import { resolvePaymentLink } from "@/lib/viva/links";
import { buildPaymentOptions, startPayment } from "@/lib/viva/orders";
import { createMockSupabaseClient } from "./support/mock-supabase";

const TOKEN = "a".repeat(43);

function useAdmin(link: unknown, afm: string | null = "123456789") {
  const client = createMockSupabaseClient({
    family_payment_links: { data: link, error: null },
    family_parents: {
      data: [
        {
          id: "parent-1",
          first_name: "Μαρία",
          last_name: "Παπαδοπούλου",
          email: "maria@example.test",
          is_primary: true,
        },
      ],
      error: null,
    },
    students: { data: [{ last_name: "Παπαδόπουλος" }], error: null },
    business_profile: { data: { business_name: "Modus", afm }, error: null },
  });
  vi.mocked(createServiceRoleClient).mockReturnValue(
    client as unknown as ReturnType<typeof createServiceRoleClient>,
  );
  return client;
}

function asTeacher(tables: Parameters<typeof createMockSupabaseClient>[0] = {}) {
  const client = createMockSupabaseClient(tables);
  vi.mocked(createClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isVivaConfigured).mockReturnValue(true);
  vi.mocked(requireTeacher).mockResolvedValue(undefined as never);
});

describe("resolvePaymentLink", () => {
  it("rejects a malformed token without touching the database", async () => {
    const admin = useAdmin(null);
    expect(await resolvePaymentLink("short")).toBeNull();
    expect(await resolvePaymentLink("../../etc")).toBeNull();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("returns null for an unknown or revoked token", async () => {
    useAdmin(null);
    expect(await resolvePaymentLink(TOKEN)).toBeNull();
  });

  it("returns only the family, its surname, the business and the payer", async () => {
    useAdmin({ family_id: "family-1" });
    expect(await resolvePaymentLink(TOKEN)).toEqual({
      familyId: "family-1",
      surname: "Παπαδόπουλος",
      businessName: "Modus",
      businessAfm: "123456789",
      payer: {
        parentId: "parent-1",
        firstName: "Μαρία",
        lastName: "Παπαδοπούλου",
        email: "maria@example.test",
      },
    });
  });
});

describe("resolvePaymentLink business ΑΦΜ (for direct IRIS)", () => {
  it.each([[null], [""], ["12345"], ["12345678X"]])(
    "hides a missing or malformed ΑΦΜ (%s)",
    async (afm) => {
      useAdmin({ family_id: "family-1" }, afm);
      expect((await resolvePaymentLink(TOKEN))?.businessAfm).toBeNull();
    },
  );

  it("trims a stored ΑΦΜ", async () => {
    useAdmin({ family_id: "family-1" }, " 123456789 ");
    expect((await resolvePaymentLink(TOKEN))?.businessAfm).toBe("123456789");
  });
});

describe("payment link actions (no login)", () => {
  it("loads options for the link's family", async () => {
    useAdmin({ family_id: "family-1" });
    expect(await getLinkPaymentOptionsAction(TOKEN)).toEqual({
      success: true,
      data: { balanceDue: 40 },
    });
    expect(buildPaymentOptions).toHaveBeenCalledWith("family-1", expect.anything());
  });

  it("starts a 'link' payment paid for by the primary parent", async () => {
    useAdmin({ family_id: "family-1" });
    const result = await startLinkPaymentAction(TOKEN, { kind: "balance" });
    expect(result.success).toBe(true);
    expect(startPayment).toHaveBeenCalledWith({
      familyId: "family-1",
      choice: { kind: "balance" },
      via: "link",
      createdBy: null,
      payer: {
        parentId: "parent-1",
        firstName: "Μαρία",
        lastName: "Παπαδοπούλου",
        email: "maria@example.test",
      },
    });
  });

  it("passes on an address typed on the link page", async () => {
    useAdmin({ family_id: "family-1" });
    await startLinkPaymentAction(TOKEN, { kind: "balance" }, { address: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" } });
    expect(startPayment).toHaveBeenCalledWith(
      expect.objectContaining({ details: { address: { street: "Ερμού", number: "1", postalCode: "10563", city: "Αθήνα" }, firstName: undefined, lastName: undefined } }),
    );
  });

  it("refuses a revoked link", async () => {
    useAdmin(null);
    const result = await startLinkPaymentAction(TOKEN, { kind: "balance" });
    expect(result).toEqual({ success: false, error: "Ο σύνδεσμος πληρωμής δεν είναι έγκυρος" });
    expect(startPayment).not.toHaveBeenCalled();
  });

  it("refuses when Viva is not configured", async () => {
    vi.mocked(isVivaConfigured).mockReturnValue(false);
    useAdmin({ family_id: "family-1" });
    expect((await getLinkPaymentOptionsAction(TOKEN)).success).toBe(false);
  });
});

describe("teacher payment link actions", () => {
  it("creates a long random link on this site's address", async () => {
    const client = asTeacher({ family_payment_links: { data: null, error: null } });

    const url = await createFamilyPaymentLinkAction("family-1");

    expect(url).toMatch(/^http:\/\/localhost:3000\/pay\/[A-Za-z0-9_-]{43}$/);
    expect(client.from).toHaveBeenCalledWith("family_payment_links");
    // A second link is different (replacing revokes the old one).
    expect(await createFamilyPaymentLinkAction("family-1")).not.toBe(url);
  });

  it("uses https behind a proxy host", async () => {
    vi.mocked(headers).mockResolvedValueOnce(
      new Headers({ host: "x", "x-forwarded-host": "modus.example", "x-forwarded-proto": "https" }) as never,
    );
    asTeacher({ family_payment_links: { data: null, error: null } });
    expect(await createFamilyPaymentLinkAction("family-1")).toMatch(
      /^https:\/\/modus\.example\/pay\//,
    );
  });

  it("reports the current link, and nothing when Viva is not configured", async () => {
    asTeacher({ family_payment_links: { data: { token: TOKEN }, error: null } });
    expect(await getFamilyPaymentLinkAction("family-1")).toEqual({
      enabled: true,
      url: `http://localhost:3000/pay/${TOKEN}`,
    });

    vi.mocked(isVivaConfigured).mockReturnValue(false);
    expect(await getFamilyPaymentLinkAction("family-1")).toEqual({
      enabled: false,
      url: null,
    });
    await expect(createFamilyPaymentLinkAction("family-1")).rejects.toThrow(
      /not set up/,
    );
  });

  it("requires a teacher", async () => {
    asTeacher();
    vi.mocked(requireTeacher).mockRejectedValue(new Error("Not authorized as a teacher"));
    await expect(createFamilyPaymentLinkAction("family-1")).rejects.toThrow(/teacher/);
    await expect(deleteFamilyPaymentLinkAction("family-1")).rejects.toThrow(/teacher/);
  });
});
