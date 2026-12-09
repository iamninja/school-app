import { describe, expect, it } from "vitest";

import { ExpectedError } from "@/lib/expected-error";
import {
  greetingName,
  joinName,
  missingNamePart,
  normalizeNamePart,
} from "@/lib/person-name";

describe("normalizeNamePart", () => {
  it("trims and collapses spaces, and turns blank into null", () => {
    expect(normalizeNamePart("  Μαρία   Ελένη ")).toBe("Μαρία Ελένη");
    expect(normalizeNamePart("   ")).toBeNull();
    expect(normalizeNamePart(null)).toBeNull();
    expect(normalizeNamePart(undefined)).toBeNull();
  });

  it("rejects a part longer than the database allows", () => {
    expect(normalizeNamePart("α".repeat(100))).toHaveLength(100);
    expect(() => normalizeNamePart("α".repeat(101))).toThrow(ExpectedError);
  });
});

describe("joinName", () => {
  it("joins the parts, skipping a missing one", () => {
    expect(joinName("Μαρία", "Παπαδοπούλου")).toBe("Μαρία Παπαδοπούλου");
    expect(joinName("Βάνα", null)).toBe("Βάνα");
    expect(joinName(null, " Τσιούτσιος ")).toBe("Τσιούτσιος");
    expect(joinName("", undefined)).toBe("");
  });
});

describe("missingNamePart", () => {
  it("names the one missing part, and nothing when both or neither are there", () => {
    expect(missingNamePart("Βάνα", null)).toBe("last");
    expect(missingNamePart(null, "Τσιούτσιος")).toBe("first");
    expect(missingNamePart("Μαρία", "Παπαδοπούλου")).toBeNull();
    expect(missingNamePart("", " ")).toBeNull();
  });
});

describe("greetingName", () => {
  it("uses first_name when the caller has it, even when it is null", () => {
    expect(greetingName({ name: "Παπαδοπούλου Μαρία", firstName: "Μαρία" })).toBe("Μαρία");
    expect(greetingName({ name: "Τσιούτσιος", firstName: null })).toBeNull();
  });

  it("falls back to the first word of the full name without one", () => {
    expect(greetingName({ name: "Lisa Johnson" })).toBe("Lisa");
    expect(greetingName({ name: null })).toBeNull();
  });
});
