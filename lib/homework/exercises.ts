// Homework picked from the book's exercises (docs/homework-exercises-plan.md,
// step 2). Pure helpers shared by the phone picker and the homework actions.

/** A book the class's homework can be picked from, as the picker shows it. */
export type PickerBook = {
  id: string;
  title: string;
  /**
   * Written once before this book's exercises when the class's grade has
   * books in more than one subject ("Άλγεβρα 3.3.30"), else null.
   */
  subjectPrefix: string | null;
  sections: PickerSection[];
};

export type PickerSection = {
  section: string;
  /** The section as the note prints it: "Α1.4" in a lettered part, else `section`. */
  label: string;
  title: string | null;
  numbers: number[];
};

/** One picked exercise, as the picker sends it. */
export type ExercisePick = { fileId: string; section: string; n: number };

/** One picked exercise, as a homework stores it (homework.exercises). */
export type HomeworkExercise = {
  file_id: string;
  section: string;
  label: string;
  n: number;
  page: number;
};

export const MAX_HOMEWORK_EXERCISES = 200;

/** A library book's row, as lib/homework/books.ts reads it. */
export type PickerBookRow = {
  id: string;
  name: string;
  subject_key: string;
  subject_label: string;
  title: string;
  exercises: { section: string; title: string | null; page: number; exercises: [number, number][] }[];
};

/** The picker's books; the subject is written first when there are several. */
export function toPickerBooks(rows: PickerBookRow[]): PickerBook[] {
  const subjects = new Set(rows.map((row) => row.subject_key));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    subjectPrefix: subjects.size > 1 ? row.subject_label : null,
    sections: row.exercises.map((section) => ({
      section: section.section,
      label: sectionLabel(row.name, section.section),
      title: section.title,
      numbers: section.exercises.map(([n]) => n),
    })),
  }));
}

/**
 * The letter a book's name gives its part ("book-g12-part-a" is Α), written
 * before each of its exercises: Γ΄ Λυκείου's two parts both start at 1.1.
 */
export function partLetter(fileName: string): string | null {
  const match = /-part-([ab])$/.exec(fileName);
  return match ? (match[1] === "a" ? "Α" : "Β") : null;
}

/** "Α" + "1.4" -> "Α1.4": the section as the note prints it. */
export function sectionLabel(fileName: string, section: string): string {
  return `${partLetter(fileName) ?? ""}${section}`;
}

/** [25, 26, 27, 30] -> "25–27, 30" style runs, each with its label: "Α1.4.25–27, Α1.4.30". */
function formatNumbers(label: string, numbers: number[]): string[] {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    // Three or more in a row read better as a range; two stay listed.
    if (j - i >= 2) {
      out.push(`${label}.${sorted[i]}–${sorted[j]}`);
    } else {
      for (let k = i; k <= j; k++) out.push(`${label}.${sorted[k]}`);
    }
    i = j + 1;
  }
  return out;
}

/**
 * The note text for the picked exercises, in book and section order:
 * "Α1.4.25–27, Α1.5.3", or "Άλγεβρα 3.3.30, 3.3.47; Γεωμετρία 2.1.4".
 */
export function formatPicks(books: PickerBook[], picks: ExercisePick[]): string {
  const parts: string[] = [];
  for (const book of books) {
    const items: string[] = [];
    for (const section of book.sections) {
      const numbers = picks
        .filter((pick) => pick.fileId === book.id && pick.section === section.section)
        .map((pick) => pick.n);
      if (numbers.length > 0) items.push(...formatNumbers(section.label, numbers));
    }
    if (items.length === 0) continue;
    const joined = items.join(", ");
    parts.push(book.subjectPrefix ? `${book.subjectPrefix} ${joined}` : joined);
  }
  return parts.join("; ");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Is exercise `n` of the section printed `label` still in the note? It is
 * when the note has "label.n", or a range "label.a–b" that covers n. A
 * picked exercise the teacher deleted from the text is dropped on save.
 */
export function noteMentions(note: string, label: string, n: number): boolean {
  const pattern = new RegExp(
    `(?<![\\p{L}\\d.])${escapeRegExp(label)}\\.(\\d+)(?:\\s*[–-]\\s*(\\d+))?(?!\\d)`,
    "gu",
  );
  for (const match of note.matchAll(pattern)) {
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    if (n >= from && n <= to) return true;
  }
  return false;
}

/** The stored exercises the note still mentions. */
export function keepMentioned(note: string, exercises: HomeworkExercise[]): HomeworkExercise[] {
  return exercises.filter((item) => noteMentions(note, item.label, item.n));
}
