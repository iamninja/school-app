import { describe, expect, it } from "vitest";
import {
  isNameDay,
  nameDayRule,
  nameDaysIn,
  normalizeGreekName,
} from "@/lib/name-days";
import { CURATED_NAME_DAYS } from "@/lib/name-days/curated";
import { isValidRule, ruleDate } from "@/lib/name-days/rules";

// Orthodox Easter: 2026-04-12, 2027-05-02, 2029-04-08, 2030-04-28.

describe("normalizeGreekName", () => {
  it("ignores accents, diaeresis, case, final sigma and extra spaces", () => {
    expect(normalizeGreekName("  ΓΙΏΡΓΟΣ ")).toBe("γιωργοσ");
    expect(normalizeGreekName("Βάϊος")).toBe(normalizeGreekName("ΒΑΙΟΣ"));
    expect(normalizeGreekName("Μαρία  Ελένη")).toBe("μαρια ελενη");
  });
});

describe("ruleDate", () => {
  it("places fixed dates, with 29 February on the 28th outside leap years", () => {
    expect(ruleDate("12-06", 2026)).toBe("2026-12-06");
    expect(ruleDate("02-29", 2028)).toBe("2028-02-29");
    expect(ruleDate("02-29", 2027)).toBe("2027-02-28");
  });

  it("counts days from Orthodox Easter", () => {
    expect(ruleDate("easter+0", 2026)).toBe("2026-04-12");
    expect(ruleDate("easter-8", 2026)).toBe("2026-04-04");
    expect(ruleDate("easter+7", 2027)).toBe("2027-05-09");
  });

  it("moves a date that falls on or before Easter to after it", () => {
    expect(ruleDate("04-23>easter+1", 2026)).toBe("2026-04-23");
    expect(ruleDate("04-23>easter+1", 2027)).toBe("2027-05-03");
    expect(ruleDate("04-23>easter+1", 2030)).toBe("2030-04-29");
  });

  it("rejects malformed rules", () => {
    expect(ruleDate("23/04", 2026)).toBeNull();
    expect(isValidRule("easter+7")).toBe(true);
    expect(isValidRule("easter")).toBe(false);
  });

  it("only uses well-formed rules in the curated list", () => {
    for (const [name, rule] of Object.entries(CURATED_NAME_DAYS)) {
      expect(isValidRule(rule), name).toBe(true);
    }
  });
});

describe("nameDaysIn", () => {
  it("knows Άγιος Γεώργιος in all its forms, moving after Easter", () => {
    for (const name of ["Γιώργος", "Γεώργιος", "γιωργια", "ΓΕΩΡΓΊΑ"]) {
      expect(nameDaysIn(name, 2026), name).toEqual(["2026-04-23"]);
      expect(nameDaysIn(name, 2027), name).toEqual(["2027-05-03"]);
    }
    expect(nameDaysIn("Μάρκος", 2026)).toEqual(["2026-04-25"]);
    expect(nameDaysIn("Μάρκος", 2027)).toEqual(["2027-05-04"]);
  });

  it("matches variants and diminutives", () => {
    for (const name of ["Κώστας", "Κωνσταντίνος", "Ντίνα", "Ντίνος", "Κωνσταντίνα"]) {
      expect(nameDaysIn(name, 2026), name).toEqual(["2026-05-21"]);
    }
    expect(nameDaysIn("Γιάννης", 2026)).toEqual(nameDaysIn("Ιωάννης", 2026));
  });

  it("knows the moveable feasts", () => {
    expect(nameDaysIn("Λάζαρος", 2026)).toEqual(["2026-04-04"]);
    expect(nameDaysIn("Θωμάς", 2026)).toEqual(["2026-04-19"]);
    expect(nameDaysIn("Ζωή", 2026)).toEqual(["2026-04-17"]);
    expect(nameDaysIn("Μυροφόρα", 2026)).toEqual(["2026-04-26"]);
    expect(nameDaysIn("Λάμπρος", 2027)).toEqual(["2027-05-02"]);
  });

  it("uses the curated date for a name the list gives several dates", () => {
    expect(nameDaysIn("Δημήτρης", 2026)).toEqual(["2026-10-26"]);
    expect(nameDaysIn("Μαρία", 2026)).toEqual(["2026-08-15"]);
  });

  it("leaves ambiguous and unknown names unmarked", () => {
    // Several dates upstream, none curated.
    expect(nameDayRule("Διονύσης")).toBeNull();
    expect(nameDaysIn("Διονύσης", 2026)).toEqual([]);
    expect(nameDaysIn("Maria", 2026)).toEqual([]);
    expect(nameDaysIn("Ξξξ", 2026)).toEqual([]);
    expect(nameDaysIn("", 2026)).toEqual([]);
  });

  it("counts each part of a compound first name", () => {
    expect(nameDaysIn("Μαρία-Ελένη", 2026)).toEqual(["2026-05-21", "2026-08-15"]);
    expect(nameDaysIn("Μαρία Ελένη", 2026)).toEqual(["2026-05-21", "2026-08-15"]);
  });
});

describe("isNameDay", () => {
  it("is true only on the day", () => {
    expect(isNameDay("Νίκος", "2026-12-06")).toBe(true);
    expect(isNameDay("Νίκος", "2026-12-07")).toBe(false);
    expect(isNameDay("Γιώργος", "2027-04-23")).toBe(false);
    expect(isNameDay("Γιώργος", "2027-05-03")).toBe(true);
  });
});
