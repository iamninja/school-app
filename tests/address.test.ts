import { describe, expect, it } from "vitest";
import {
  addressFromFamilyRow,
  cleanPostalCode,
  familyAddressColumns,
  formatAddress,
  formatPostalCode,
  normalizeAddress,
  parseGreekAddress,
  requireAddress,
} from "@/lib/address";

describe("formatAddress", () => {
  it("writes street, number, spaced ΤΚ and city", () => {
    expect(
      formatAddress({ street: "Ερμού", number: "12", postalCode: "10563", city: "Αθήνα" }),
    ).toBe("Ερμού 12, 105 63 Αθήνα");
  });

  it("leaves out a missing number", () => {
    expect(
      formatAddress({ street: "Κεντρική Πλατεία", number: null, postalCode: "34100", city: "Χαλκίδα" }),
    ).toBe("Κεντρική Πλατεία, 341 00 Χαλκίδα");
  });
});

describe("postal codes", () => {
  it("cleans spaces and a ΤΚ label", () => {
    expect(cleanPostalCode(" 105 63 ")).toBe("10563");
    expect(cleanPostalCode("Τ.Κ. 54622")).toBe("54622");
    expect(cleanPostalCode("ΤΚ:15125")).toBe("15125");
  });

  it("formats five digits as 999 99 and leaves anything else alone", () => {
    expect(formatPostalCode("10563")).toBe("105 63");
    expect(formatPostalCode("1056")).toBe("1056");
  });
});

describe("normalizeAddress", () => {
  it("returns null when every field is blank", () => {
    expect(normalizeAddress({ street: " ", number: "", postalCode: null, city: undefined })).toBeNull();
    expect(normalizeAddress(null)).toBeNull();
  });

  it("trims, collapses spaces and removes the ΤΚ space", () => {
    expect(
      normalizeAddress({ street: "  Λεωφ.  Κηφισίας ", number: " 100 ", postalCode: "151 25", city: " Μαρούσι" }),
    ).toEqual({ street: "Λεωφ. Κηφισίας", number: "100", postalCode: "15125", city: "Μαρούσι" });
  });

  it("allows a missing number", () => {
    expect(normalizeAddress({ street: "Πλατεία", postalCode: "34100", city: "Χαλκίδα" })?.number).toBeNull();
  });

  it("requires street, ΤΚ and city once anything is entered", () => {
    expect(() => normalizeAddress({ number: "12" })).toThrow(/οδό/);
    expect(() => normalizeAddress({ street: "Ερμού", city: "Αθήνα" })).toThrow(/ΤΚ/);
    expect(() => normalizeAddress({ street: "Ερμού", postalCode: "10563" })).toThrow(/πόλη/);
  });

  it("rejects a ΤΚ that isn't five digits", () => {
    expect(() => normalizeAddress({ street: "Ερμού", postalCode: "1056", city: "Αθήνα" })).toThrow(/5 ψηφία/);
    expect(() => normalizeAddress({ street: "Ερμού", postalCode: "ABCDE", city: "Αθήνα" })).toThrow(/5 ψηφία/);
  });

  it("rejects over-long parts", () => {
    expect(() =>
      normalizeAddress({ street: "Α".repeat(121), postalCode: "10563", city: "Αθήνα" }),
    ).toThrow(/120/);
    expect(() =>
      normalizeAddress({ street: "Ερμού", number: "1".repeat(16), postalCode: "10563", city: "Αθήνα" }),
    ).toThrow(/15/);
  });
});

describe("requireAddress", () => {
  it("refuses a blank address with the ΠΟΛ.1002 message", () => {
    expect(() => requireAddress({})).toThrow(/ΠΟΛ\.1002/);
  });
});

describe("family columns", () => {
  it("maps both ways and always clears the legacy text", () => {
    const address = { street: "Ερμού", number: "12", postalCode: "10563", city: "Αθήνα" };
    const columns = familyAddressColumns(address);
    expect(columns).toEqual({
      address_street: "Ερμού",
      address_number: "12",
      address_postal_code: "10563",
      address_city: "Αθήνα",
      address_legacy: null,
    });
    expect(addressFromFamilyRow(columns)).toEqual(address);
    expect(familyAddressColumns(null).address_street).toBeNull();
    expect(addressFromFamilyRow({ address_street: null })).toBeNull();
  });
});

describe("parseGreekAddress", () => {
  it.each([
    ["Ερμού 12, 10563 Αθήνα", { street: "Ερμού", number: "12", postalCode: "10563", city: "Αθήνα" }],
    ["Ερμού 12, Αθήνα 105 63", { street: "Ερμού", number: "12", postalCode: "10563", city: "Αθήνα" }],
    ["Λ. Κηφισίας 100, Μαρούσι, Τ.Κ. 15125", { street: "Λ. Κηφισίας", number: "100", postalCode: "15125", city: "Μαρούσι" }],
    ["Τ.Κ. 54622 Θεσσαλονίκη, Τσιμισκή 5", { street: "Τσιμισκή", number: "5", postalCode: "54622", city: "Θεσσαλονίκη" }],
    ["Ερμού 12 10563 Αθήνα", { street: "Ερμού", number: "12", postalCode: "10563", city: "Αθήνα" }],
    ["28ης Οκτωβρίου 14Α, 26221 Πάτρα", { street: "28ης Οκτωβρίου", number: "14Α", postalCode: "26221", city: "Πάτρα" }],
    ["Αγίου Νικολάου 12-14, 41222 Λάρισα", { street: "Αγίου Νικολάου", number: "12-14", postalCode: "41222", city: "Λάρισα" }],
  ])("splits %s", (text, expected) => {
    expect(parseGreekAddress(text)).toEqual({ ...expected, complete: true });
  });

  it("splits street, number and city written without commas", () => {
    expect(parseGreekAddress("Ερμού 12 Αθήνα")).toEqual({
      street: "Ερμού",
      number: "12",
      postalCode: "",
      city: "Αθήνα",
      complete: false,
    });
  });

  it("keeps what it can't place in the street field", () => {
    expect(parseGreekAddress("Πλατεία Χωριού")).toEqual({
      street: "Πλατεία Χωριού",
      number: "",
      postalCode: "",
      city: "",
      complete: false,
    });
  });

  it("keeps extra segments in the street and marks it incomplete", () => {
    const parsed = parseGreekAddress("Ερμού 12, 2ος όροφος, Σύνταγμα, 10563 Αθήνα");
    expect(parsed.street).toBe("Ερμού, 2ος όροφος, Σύνταγμα");
    expect(parsed.number).toBe("12");
    expect(parsed.city).toBe("Αθήνα");
    expect(parsed.complete).toBe(false);
  });

  it("returns empty fields for nothing", () => {
    expect(parseGreekAddress(null).street).toBe("");
    expect(parseGreekAddress("   ").complete).toBe(false);
  });
});
