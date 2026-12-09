import "server-only";

import recurring from "@/lib/name-days/source/recurring_namedays.json";
import relativeToEaster from "@/lib/name-days/source/relative_to_easter.json";
import { CURATED_NAME_DAYS } from "@/lib/name-days/curated";
import { ruleDate, type NameDayRule } from "@/lib/name-days/rules";

/**
 * Students' name days (ονομαστικές εορτές), from their first name. The
 * calendar is the bundled public-domain list (lib/name-days/source) plus our
 * corrections (lib/name-days/curated.ts). A name with no known date, or with
 * several and none curated, has no name day: better unmarked than wrong.
 * Server-only: the list is ~170 KB.
 */

/** Accents, diaeresis and case don't matter; final ς counts as σ. */
export function normalizeGreekName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ς/g, "σ")
    .replace(/\s+/g, " ")
    .trim();
}

let index: Map<string, Set<NameDayRule>> | null = null;

function nameIndex(): Map<string, Set<NameDayRule>> {
  if (index) return index;
  const built = new Map<string, Set<NameDayRule>>();
  const add = (name: string, rule: NameDayRule) => {
    const key = normalizeGreekName(name);
    if (!key) return;
    const rules = built.get(key) ?? new Set<NameDayRule>();
    rules.add(rule);
    built.set(key, rules);
  };
  for (const entry of recurring.data) {
    const [day, month] = entry.date.split("/");
    for (const name of entry.names) add(name, `${month}-${day}`);
  }
  for (const feast of relativeToEaster.special) {
    const offset = feast.toEaster;
    for (const name of feast.variations) add(name, `easter${offset < 0 ? "-" : "+"}${Math.abs(offset)}`);
  }
  for (const [name, rule] of Object.entries(CURATED_NAME_DAYS)) {
    built.set(normalizeGreekName(name), new Set([rule]));
  }
  index = built;
  return built;
}

/** The one rule for a single name, or null when it's unknown or ambiguous. */
export function nameDayRule(name: string): NameDayRule | null {
  const rules = nameIndex().get(normalizeGreekName(name));
  return rules && rules.size === 1 ? [...rules][0] : null;
}

/**
 * A first name's name days in a year, 'YYYY-MM-DD', sorted. The whole name
 * first; failing that, each part of a compound ("Μαρία-Ελένη", "Μαρία Ελένη")
 * counts on its own.
 */
export function nameDaysIn(firstName: string, year: number): string[] {
  const whole = nameDayRule(firstName);
  const rules = whole
    ? [whole]
    : firstName
        .split(/[\s\-‐–]+/)
        .map(nameDayRule)
        .filter((rule): rule is NameDayRule => rule !== null);
  const dates = new Set(
    rules.map((rule) => ruleDate(rule, year)).filter((date): date is string => date !== null),
  );
  return [...dates].sort();
}

/** Whether a first name is celebrated on a date ('YYYY-MM-DD'). */
export function isNameDay(firstName: string, date: string): boolean {
  return nameDaysIn(firstName, Number(date.slice(0, 4))).includes(date);
}
