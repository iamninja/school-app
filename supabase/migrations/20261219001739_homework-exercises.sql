-- The book exercises a homework was picked from (docs/homework-exercises-plan.md,
-- step 2): [{ file_id, section, label, n, page }], one entry per exercise,
-- written by the teacher's homework actions. `label` is the section as the
-- note prints it ("Α1.4" for Γ΄ Λυκείου Part A, else the section); `page` is
-- where the exercise starts in that file, for the students' links (step 3).
-- Homework typed by hand has none. Read like the rest of the row, through the
-- existing homework policies.
alter table public.homework
  add column exercises jsonb not null default '[]'::jsonb
  check (jsonb_typeof(exercises) = 'array');
