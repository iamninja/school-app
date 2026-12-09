import type { NameDayRule } from "@/lib/name-days/rules";

/**
 * Our corrections on top of the bundled list (lib/name-days/source). Each
 * entry replaces whatever the list has for that name (accents and case don't
 * matter here). Rules: "MM-DD", "easter±N", or "MM-DD>easter+N" (that date,
 * unless it falls on or before Easter, then Easter+N).
 *
 * - Άγιος Γεώργιος and Άγιος Μάρκος are missing upstream, with their
 *   "moves after Easter" rule.
 * - Names the list gives several dates for get the one most people
 *   celebrate. A name left with several dates is not marked at all, rather
 *   than guessed - add it here once its usual date is known.
 * - A few forms upstream are cut short ("Δάφν"); the full name is added.
 */
const GEORGE: NameDayRule = "04-23>easter+1";
const MARK: NameDayRule = "04-25>easter+2";

export const CURATED_NAME_DAYS: Record<string, NameDayRule> = {
  // Άγιος Γεώργιος: 23/04, or Easter Monday when 23/04 is on or before Easter.
  Γεώργιος: GEORGE,
  Γιώργος: GEORGE,
  Γιώργης: GEORGE,
  Γιωργής: GEORGE,
  Γιωργάκης: GEORGE,
  Γεωργία: GEORGE,
  Γιωργία: GEORGE,
  Γεωργούλα: GEORGE,
  Γιωργούλα: GEORGE,
  Γιωργίτσα: GEORGE,
  Γωγώ: GEORGE,
  // Άγιος Μάρκος: 25/04, or Easter Tuesday when 25/04 is on or before Easter.
  Μάρκος: MARK,

  // Several dates upstream: the usual one.
  Ντίνα: "05-21",
  Ντίνος: "05-21",
  Δημήτρης: "10-26",
  Δημήτριος: "10-26",
  Παναγιώτης: "08-15",
  Παναγιώτα: "08-15",
  Γιώτα: "08-15",
  Πάνος: "08-15",
  Μαρία: "08-15",
  Μαίρη: "08-15",
  Δέσποινα: "08-15",
  Χριστίνα: "07-24",
  Μιχαήλ: "11-08",
  Θοδωρής: "easter-43",
  Θεοδώρα: "02-11",
  Αλεξάνδρα: "04-21",
  Απόστολος: "06-30",
  Αναστάσιος: "easter+0",
  Αναστασία: "easter+0",
  Τάσος: "easter+0",
  Τασούλα: "easter+0",
  Σοφία: "09-17",
  Ειρήνη: "05-05",
  Ρένα: "05-05",
  Ευτυχία: "04-06",
  Ευτύχιος: "04-06",
  Θωμάς: "easter+7",
  Άννα: "07-25",
  Ζαχαρίας: "09-05",
  Γεράσιμος: "10-20",
  Θεοφάνης: "01-06",
  Φάνης: "01-06",
  Λουκάς: "10-18",
  Λουκία: "12-13",
  Κλεοπάτρα: "10-19",

  // Cut short upstream: "Δάφν" (Κυριακή των Βαΐων), "Μυροφόρ" (των Μυροφόρων).
  Δάφνη: "easter-7",
  Μυροφόρα: "easter+14",
};
