-- The exercises of a library PDF, so homework can be picked instead of
-- typed (docs/homework-exercises-plan.md). modus-upload reads them from the
-- PDF's own anchors: LaTeX's hyperref names every exercise (excer.1.4.25)
-- with its page, and the bookmarks name the sections.
--
-- [{ section: "1.4", title: "Μονοτονία" | null, page, exercises: [[n, page], ...] }],
-- in book order. Exercise 1.4.25 is section "1.4", n 25. Empty for a PDF
-- without numbered exercises.
--
-- A column of library_files, so the same policies decide who reads it. The
-- library listing doesn't select it; only the homework picker does.

alter table public.library_files
  add column exercises jsonb not null default '[]'::jsonb
    check (jsonb_typeof(exercises) = 'array');
