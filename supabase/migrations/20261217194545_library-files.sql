-- The Modus library: one row per PDF of the materials library (worksheets,
-- tests, exams, books; questions and solutions are separate rows). The PDFs
-- are in a private Cloudflare R2 bucket and open through /api/library/<id>,
-- which reads the row as the signed-in user - so the policies below decide
-- who can open a file - and redirects to a short-lived signed URL.
-- Plan: docs/library-plan.md.
--
-- release_on covers all three states: null = hidden, a future date =
-- scheduled, today or earlier (in Athens) = released. A hidden file's row is
-- invisible to students, so neither its title nor the existence of solutions
-- leaks.
--
-- Rows are added and their details changed only by the sync route (service
-- role). The teacher can change release_on and delete.

create table public.library_files (
  id            uuid primary key default gen_random_uuid(),

  -- What the file is: the keys of modus-chapters.tex (modus-tools).
  class_key     text not null check (class_key in (
                  'g7', 'g8', 'g9', 'g10', 'g11', 'g12', 'v10', 'v11', 'v12')),
  subject_key   text not null check (subject_key ~ '^[a-z0-9-]+$'),
  name          text not null check (name ~ '^[a-z0-9-]+$'),
  variant       text not null default 'main' check (variant in ('main', 'solutions')),
  type_key      text not null check (type_key ~ '^[a-z0-9-]+$'),
  subject_label text not null,
  type_label    text not null,
  title         text not null check (length(trim(title)) between 1 and 300),
  doc_date      date not null,
  pages         integer not null check (pages > 0),
  -- [{ key, title, order, from, to }], in page order.
  chapters      jsonb not null default '[]'::jsonb check (jsonb_typeof(chapters) = 'array'),

  -- Where it is in the bucket. The key contains the content hash, so a new
  -- version never overwrites the one being read.
  object_key    text not null unique,
  thumb_key     text,
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes    integer not null check (size_bytes > 0),

  release_on    date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (class_key, subject_key, name, variant)
);

alter table public.library_files enable row level security;

-- Is the signed-in user a current student of this library grade? A class
-- with no grade set matches nothing. Keep the mapping in step with
-- LIBRARY_CLASS_BY_GRADE in lib/library/grades.ts (tests/library.test.ts
-- checks it).
create or replace function public.is_student_of_library_class(class_key_param text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.student_class_assignments sca
    join public.students s on s.id = sca.student_id
    join public.classes c on c.id = sca.class_id
    where s.user_id = auth.uid()
      and s.withdrawn_at is null
      and c.archived_at is null
      and class_key_param = case c.grade
        when 'gym_a' then 'g7'
        when 'gym_b' then 'g8'
        when 'gym_c' then 'g9'
        when 'lyk_a' then 'g10'
        when 'lyk_b' then 'g11'
        when 'lyk_c' then 'g12'
        when 'lyk_grad' then 'g12'
        when 'epal_a' then 'v10'
        when 'epal_b' then 'v11'
        when 'epal_c' then 'v12'
        when 'epal_grad' then 'v12'
      end
  );
$$;

revoke all on function public.is_student_of_library_class(text) from public;
grant execute on function public.is_student_of_library_class(text) to authenticated;

create policy "Teachers view library files" on public.library_files
  for select to authenticated using (public.is_teacher());

create policy "Teachers release library files" on public.library_files
  for update to authenticated using (public.is_teacher()) with check (public.is_teacher());

create policy "Teachers delete library files" on public.library_files
  for delete to authenticated using (public.is_teacher());

create policy "Students view released library files of their grade" on public.library_files
  for select to authenticated using (
    release_on is not null
    and release_on <= (now() at time zone 'Europe/Athens')::date
    and public.is_student_of_library_class(class_key)
  );

-- On top of the policies: signed-in users can only ever change release_on.
revoke all on public.library_files from anon;
revoke insert, update, truncate on public.library_files from authenticated;
grant update (release_on) on public.library_files to authenticated;
