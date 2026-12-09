-- Parents get a separate first and last name, like students.
--
-- family_parents.name was one free-text field, so the app couldn't tell a
-- full name from a first name alone - and every receipt must show the
-- customer's FULL name (ΠΟΛ.1002/2014), the customer usually being a parent.
--
-- Both parts stay nullable: a second parent may be phone-only, and some
-- existing parents have only one part on file (the app flags those and the
-- online-payment dialog asks for the missing part).
--
-- `name` survives as a generated column (first + last), so every place that
-- only displays a parent's name keeps reading it unchanged. Writing it is now
-- an error: write first_name / last_name.

alter table public.family_parents
  add column first_name text
    constraint family_parents_first_name_length
    check (first_name is null or char_length(btrim(first_name)) between 1 and 100),
  add column last_name text
    constraint family_parents_last_name_length
    check (last_name is null or char_length(btrim(last_name)) between 1 and 100);

-- Generic split of the existing names: first word = first name, the rest =
-- last name. Names typed surname-first come out swapped; those are corrected
-- by hand afterwards (by row id, outside this file - the repo is public, so
-- no names belong here or in the push log, which only gets counts).
do $$
declare
  v_total integer;
  v_one_word integer;
  v_many_words integer;
begin
  with cleaned as (
    select id, regexp_replace(btrim(coalesce(name, '')), '\s+', ' ', 'g') as n
    from public.family_parents
  )
  update public.family_parents fp
    set first_name = nullif(split_part(c.n, ' ', 1), ''),
        last_name = nullif(substr(c.n, length(split_part(c.n, ' ', 1)) + 2), '')
    from cleaned c
    where c.id = fp.id;

  select count(*) filter (where first_name is not null),
         count(*) filter (where first_name is not null and last_name is null),
         count(*) filter (where last_name like '% %')
    into v_total, v_one_word, v_many_words
    from public.family_parents;

  raise notice 'family_parents names split: % rows, % with one word only, % with a multi-word last name',
    v_total, v_one_word, v_many_words;
end;
$$;

alter table public.family_parents drop column name;

alter table public.family_parents
  add column name text generated always as (
    nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')
  ) stored;
