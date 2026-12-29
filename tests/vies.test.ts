import { beforeEach, describe, expect, it, vi } from "vitest";

import { lookUpBusinessNames, parseViesName } from "@/lib/vies";

const { cacheKeys } = vi.hoisted(() => ({ cacheKeys: [] as unknown[][] }));

// The real one needs a Next.js server; it keys entries on the arguments.
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      cacheKeys.push(args);
      return fn(...args);
    },
}));

function answer(body: object, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("parseViesName", () => {
  it.each([
    ["ΔΟΚΙΜΗ  ΑΝΩΝΥΜΗ ΕΤΑΙΡΕΙΑ||ΔΟΚΙΜΗ ΑΕ", "ΔΟΚΙΜΗ ΑΕ", "ΔΟΚΙΜΗ ΑΝΩΝΥΜΗ ΕΤΑΙΡΕΙΑ"],
    ["ΔΟΚΙΜΗ ΕΠΕ", "ΔΟΚΙΜΗ ΕΠΕ", "ΔΟΚΙΜΗ ΕΠΕ"],
    ["ΔΟΚΙΜΗ ΕΠΕ||", "ΔΟΚΙΜΗ ΕΠΕ", "ΔΟΚΙΜΗ ΕΠΕ"],
    ["||ΔΟΚΙΜΗ", "ΔΟΚΙΜΗ", "ΔΟΚΙΜΗ"],
  ])("reads %o", (value, name, legalName) => {
    expect(parseViesName(value)).toEqual({ name, legalName });
  });

  it.each(["", "---", undefined])("has no name in %o", (value) => {
    expect(parseViesName(value)).toBeNull();
  });
});

describe("lookUpBusinessNames", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  it("returns the names found and leaves out the rest", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/111111111")) return answer({ userError: "VALID", name: "Α||Β" });
      if (url.endsWith("/222222222")) return answer({ userError: "INVALID", name: "" });
      // Reported with HTTP 200.
      return answer({ userError: "MS_UNAVAILABLE" });
    });

    expect(
      await lookUpBusinessNames(["111111111", "222222222", "333333333"]),
    ).toEqual({ "111111111": { name: "Β", legalName: "Α" } });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://ec.europa.eu/taxation_customs/vies/rest-api/ms/EL/vat/111111111",
    );
  });

  it("caches by the ΑΦΜ alone, wherever it is in the list", async () => {
    fetchMock.mockImplementation(async () => answer({ userError: "INVALID" }));
    cacheKeys.length = 0;
    await lookUpBusinessNames(["111111111", "222222222"]);
    expect(cacheKeys).toEqual([["111111111"], ["222222222"]]);
  });

  it("stops asking once a whole batch fails", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    const afms = ["111111111", "222222222", "333333333", "444444444"];
    expect(await lookUpBusinessNames(afms)).toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
