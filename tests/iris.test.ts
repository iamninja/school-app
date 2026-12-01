import { describe, expect, it } from "vitest";

import { irisAfm, irisReference } from "@/lib/iris";

describe("irisAfm", () => {
  it.each([[null], [undefined], [""], ["12345"], ["12345678X"], ["1234567890"]])(
    "rejects %s",
    (afm) => expect(irisAfm(afm)).toBeNull(),
  );

  it("accepts and trims a 9-digit ΑΦΜ", () => {
    expect(irisAfm(" 123456789 ")).toBe("123456789");
  });
});

describe("irisReference", () => {
  it("builds the family description", () => {
    expect(irisReference(" Παπαδόπουλος ")).toBe("Οικογένεια Παπαδόπουλος");
  });

  it("returns null without a surname", () => {
    expect(irisReference(null)).toBeNull();
    expect(irisReference("  ")).toBeNull();
  });
});
