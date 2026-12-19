-- An assessment's ύλη picked from the class's books: whole chapters or
-- single sections, each opening the book at its page for students and
-- parents who may open that book (lib/assessments/syllabus.ts).
--
-- [{ file_id, kind: 'chapter' | 'section', key, label, title, page }].
-- The server fills label, title and page from library_files; the picked
-- text also goes into the description, which stays the teacher's own.
alter table public.assessments
  add column syllabus jsonb not null default '[]'::jsonb
  check (jsonb_typeof(syllabus) = 'array');
