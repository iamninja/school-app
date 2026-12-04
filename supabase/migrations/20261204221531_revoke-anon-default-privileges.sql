-- TODO I3 (Opus audit, 2026-09-05): Supabase's default privileges grant
-- anon (the signed-out API role) full access to every NEW table, sequence
-- and function created in public. A table that a migration forgets to put
-- RLS on would then be readable and writable by anyone with the anon key.
--
-- Stop granting anon anything by default. Existing objects keep their
-- grants (every table already has RLS: checked 2026-12-05, 55 of 55 in
-- production). authenticated and service_role keep their defaults. A future
-- table or function that signed-out visitors really need must grant anon
-- access explicitly in its own migration.
--
-- tests/migrations-rls.test.ts separately fails CI if a migration creates a
-- public table without enabling RLS.

alter default privileges for role postgres in schema public
  revoke all on tables from anon;

alter default privileges for role postgres in schema public
  revoke all on sequences from anon;

alter default privileges for role postgres in schema public
  revoke all on functions from anon;
