"use client";

import { useId, useState } from "react";
import { BookOpen } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatPicks, type ExercisePick, type PickerBook } from "@/lib/homework/exercises";
import { cn } from "@/lib/utils";

const pickKey = (pick: ExercisePick) => `${pick.fileId}|${pick.section}|${pick.n}`;

/**
 * Pick homework from the class's books instead of typing it: the book, the
 * section, then tap exercise numbers. Add writes them into the note in the
 * teacher's style ("Α1.4.25–27, Α1.5.3"); the note stays editable.
 */
export function ExercisePicker({
  books,
  onAdd,
}: {
  books: PickerBook[];
  onAdd: (text: string, picks: ExercisePick[]) => void;
}) {
  const sectionId = useId();
  const [open, setOpen] = useState(false);
  const [bookId, setBookId] = useState(books[0]?.id ?? "");
  const [sectionValue, setSectionValue] = useState("");
  const [picks, setPicks] = useState<ExercisePick[]>([]);

  if (books.length === 0) return null;

  const book = books.find((item) => item.id === bookId) ?? books[0];
  const section = book.sections.find((item) => item.section === sectionValue) ?? null;
  const picked = new Set(picks.map(pickKey));

  const toggle = (pick: ExercisePick) => {
    const key = pickKey(pick);
    setPicks((current) =>
      current.some((item) => pickKey(item) === key)
        ? current.filter((item) => pickKey(item) !== key)
        : [...current, pick],
    );
  };

  const close = () => {
    setOpen(false);
    setPicks([]);
  };

  if (!open) {
    return (
      <Button type="button" variant="outline" className="h-10 w-full" onClick={() => setOpen(true)}>
        <BookOpen className="size-4" aria-hidden="true" />
        Pick exercises
      </Button>
    );
  }

  const preview = formatPicks(books, picks);

  return (
    <div className="space-y-3 rounded-md border border-border bg-background p-3">
      {books.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Book">
          {books.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === book.id}
              onClick={() => {
                setBookId(item.id);
                setSectionValue("");
              }}
              className={cn(
                "min-h-9 rounded-full border px-3 text-left text-sm",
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

      <div className="space-y-1.5">
        <Label htmlFor={sectionId}>Section</Label>
        <select
          id={sectionId}
          value={section?.section ?? ""}
          onChange={(event) => setSectionValue(event.target.value)}
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
        >
          <option value="">Choose a section…</option>
          {book.sections.map((item) => (
            <option key={item.section} value={item.section}>
              {item.label}
              {item.title ? ` · ${item.title}` : ""}
            </option>
          ))}
        </select>
      </div>

      {section && (
        <div className="grid grid-cols-6 gap-1.5" role="group" aria-label={`Exercises of ${section.label}`}>
          {section.numbers.map((n) => {
            const pick = { fileId: book.id, section: section.section, n };
            const on = picked.has(pickKey(pick));
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                aria-label={`${section.label}.${n}`}
                onClick={() => toggle(pick)}
                className={cn(
                  "h-10 rounded-md border text-sm tabular-nums",
                  on
                    ? "border-brand bg-brand text-brand-foreground font-medium"
                    : "border-border text-foreground",
                )}
              >
                {n}
              </button>
            );
          })}
        </div>
      )}

      {preview && <p className="text-sm text-muted-foreground">{preview}</p>}

      <div className="flex gap-2">
        <Button
          type="button"
          className="h-10 flex-1"
          disabled={picks.length === 0}
          onClick={() => {
            onAdd(preview, picks);
            close();
          }}
        >
          {picks.length === 0
            ? "Add exercises"
            : `Add ${picks.length} exercise${picks.length === 1 ? "" : "s"}`}
        </Button>
        <Button type="button" variant="outline" className="h-10 flex-1" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
