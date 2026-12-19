"use client";

import { useState } from "react";
import { BookOpen } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  formatSyllabus,
  syllabusChipLabel,
  type SyllabusBook,
  type SyllabusPick,
} from "@/lib/assessments/syllabus";
import { cn } from "@/lib/utils";

/** A picked chapter or section, with the label its chip shows. */
export type PickedSyllabusItem = SyllabusPick & { chip: string };

const pickKey = (pick: SyllabusPick) => `${pick.fileId}|${pick.kind}|${pick.key}`;

/**
 * Pick an assessment's ύλη from the grade's books: whole chapters or single
 * sections. Add writes it into the description ("Κεφ. Εξισώσεις
 * (3.1–3.3), 4.1 Ανισώσεις 1ου βαθμού"), which stays editable, and the
 * picks become links for students and parents.
 */
export function SyllabusPicker({
  books,
  onAdd,
}: {
  books: SyllabusBook[];
  onAdd: (text: string, picks: PickedSyllabusItem[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [bookId, setBookId] = useState(books[0]?.id ?? "");
  const [picks, setPicks] = useState<SyllabusPick[]>([]);

  if (books.length === 0) return null;

  const book = books.find((item) => item.id === bookId) ?? books[0];
  const picked = new Set(picks.map(pickKey));
  const has = (pick: SyllabusPick) => picked.has(pickKey(pick));

  const toggleChapter = (chapterKey: string, sections: string[]) => {
    const pick: SyllabusPick = { fileId: book.id, kind: "chapter", key: chapterKey };
    setPicks((current) =>
      current.some((item) => pickKey(item) === pickKey(pick))
        ? current.filter((item) => pickKey(item) !== pickKey(pick))
        : // The whole chapter replaces its single sections.
          [
            ...current.filter(
              (item) => !(item.fileId === book.id && item.kind === "section" && sections.includes(item.key)),
            ),
            pick,
          ],
    );
  };

  const toggleSection = (section: string) => {
    const pick: SyllabusPick = { fileId: book.id, kind: "section", key: section };
    setPicks((current) =>
      current.some((item) => pickKey(item) === pickKey(pick))
        ? current.filter((item) => pickKey(item) !== pickKey(pick))
        : [...current, pick],
    );
  };

  const close = () => {
    setOpen(false);
    setPicks([]);
  };

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <BookOpen className="size-4" aria-hidden="true" />
        Pick ύλη from the books
      </Button>
    );
  }

  const chipOf = (pick: SyllabusPick): string => {
    const owner = books.find((item) => item.id === pick.fileId);
    const prefix = owner?.subjectPrefix ? `${owner.subjectPrefix} ` : "";
    if (pick.kind === "chapter") {
      const chapter = owner?.chapters.find((item) => item.key === pick.key);
      return prefix + syllabusChipLabel({ kind: "chapter", label: chapter?.title ?? pick.key });
    }
    const section = owner
      ? [...owner.chapters.flatMap((item) => item.sections), ...owner.looseSections].find(
          (item) => item.section === pick.key,
        )
      : undefined;
    return prefix + syllabusChipLabel({ kind: "section", label: section?.label ?? pick.key });
  };

  const preview = formatSyllabus(books, picks);
  const sectionRow = (section: { section: string; label: string; title: string | null }, inChapter: boolean) => (
    <label key={section.section} className="flex items-center gap-2 py-0.5 pl-6 text-sm">
      <input
        type="checkbox"
        checked={inChapter || has({ fileId: book.id, kind: "section", key: section.section })}
        disabled={inChapter}
        onChange={() => toggleSection(section.section)}
      />
      <span className={cn(inChapter && "text-muted-foreground")}>
        {section.label}
        {section.title ? ` ${section.title}` : ""}
      </span>
    </label>
  );

  return (
    <div className="space-y-3 rounded-md border border-border bg-background p-3">
      {books.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Book">
          {books.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === book.id}
              onClick={() => setBookId(item.id)}
              className={cn(
                "min-h-8 rounded-full border px-3 text-left text-sm",
                item.id === book.id
                  ? "border-brand bg-brand/10 font-medium text-foreground"
                  : "border-border text-muted-foreground",
              )}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}

      <div className="max-h-72 space-y-2 overflow-y-auto pr-1" role="group" aria-label={`Ύλη of ${book.title}`}>
        {book.chapters.map((chapter) => {
          const sections = chapter.sections.map((item) => item.section);
          const whole = has({ fileId: book.id, kind: "chapter", key: chapter.key });
          return (
            <div key={chapter.key}>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={whole} onChange={() => toggleChapter(chapter.key, sections)} />
                Κεφ. {chapter.title}
              </label>
              {chapter.sections.map((section) => sectionRow(section, whole))}
            </div>
          );
        })}
        {book.looseSections.map((section) => sectionRow(section, false))}
      </div>

      {preview && <p className="text-sm text-muted-foreground">{preview}</p>}

      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={picks.length === 0}
          onClick={() => {
            onAdd(
              preview,
              picks.map((pick) => ({ ...pick, chip: chipOf(pick) })),
            );
            close();
          }}
        >
          Add to ύλη
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
