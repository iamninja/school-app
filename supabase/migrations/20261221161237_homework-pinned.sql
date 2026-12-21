-- Pinned homework stays in the main list on every view. Unpinned items
-- move to the history list once they are more than two weeks old (by due
-- date, else by created_at). "Old" is computed on read in
-- lib/homework/recent.ts, so nothing is stored or scheduled for it.
alter table public.homework
  add column pinned boolean not null default false;
