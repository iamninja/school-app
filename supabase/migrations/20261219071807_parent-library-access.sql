-- Parents see the library too: what their children see, and nothing more -
-- the released files of the grade of each class a child of theirs is in now.
-- With that, the exercise links under homework (lib/homework/links.ts) and
-- /api/library/<id> work for parents as well, since both read library_files
-- as the signed-in user.
--
-- The grade-to-library mapping moves into one function both checks use.
-- Keep it in step with LIBRARY_CLASS_BY_GRADE in lib/library/grades.ts
-- (tests/library.test.ts compares the two).

create or replace function public.library_class_of_grade(grade_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case grade_param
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
  end;
$$;

revoke all on function public.library_class_of_grade(text) from public;
grant execute on function public.library_class_of_grade(text) to authenticated;

-- Same rule as before, now through the shared mapping.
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
      and class_key_param = public.library_class_of_grade(c.grade)
  );
$$;

-- Is one of the signed-in parent's children a current student of this
-- library grade? Same conditions as for the student.
create or replace function public.is_parent_of_library_class(class_key_param text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.family_parents fp
    join public.students s on s.family_id = fp.family_id
    join public.student_class_assignments sca on sca.student_id = s.id
    join public.classes c on c.id = sca.class_id
    where fp.user_id = auth.uid()
      and s.withdrawn_at is null
      and c.archived_at is null
      and class_key_param = public.library_class_of_grade(c.grade)
  );
$$;

revoke all on function public.is_parent_of_library_class(text) from public;
grant execute on function public.is_parent_of_library_class(text) to authenticated;

create policy "Parents view released library files of their children's grades" on public.library_files
  for select to authenticated using (
    release_on is not null
    and release_on <= (now() at time zone 'Europe/Athens')::date
    and public.is_parent_of_library_class(class_key)
  );
