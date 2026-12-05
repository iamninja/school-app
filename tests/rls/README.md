# RLS integration tests

These exercise real Postgres row-level-security policies against a local
Supabase stack — every other test in this repo mocks the Supabase client
and never touches RLS at all. Not part of `npm test`: they need Docker and
a running local stack. CI runs them on every pull request in a separate
"RLS tests" job (`.github/workflows/ci.yml`), which builds the stack from
the migrations and `seed.sql` first; locally, run them as below.

## Running

```bash
npx supabase start          # first time: pulls images, boots Postgres/Auth/PostgREST
npx supabase status          # prints the local URL + anon/service-role keys
```

Fill in `LOCAL_SUPABASE_URL`/`LOCAL_SUPABASE_ANON_KEY`/`LOCAL_SUPABASE_SERVICE_ROLE_KEY`
in `.env.local` from that output (already scaffolded there with comments) —
`vitest.rls.config.ts` loads it automatically, no manual `export` needed.
These are fixed local-dev values, not real secrets.

```bash
npm run test:rls
```

Separately, `npm run test:seed` runs `local-stack-reset.test.ts` — a
smoke test that `npx supabase db reset` completes cleanly (regression
check for the `seed.sql` `auth.users` FK bug found 2026-08-15). It's
**destructive** (wipes and replays whatever's currently in your local
stack) and slow, so it's not part of `test:rls`'s routine iteration loop
— run it deliberately, not as a matter of course.

## What's covered

`parent-family-isolation.test.ts` — a handful of the highest-traffic
policies, not exhaustive coverage of every policy in the schema:
- A parent can see their own child, not another family's.
- A parent can see the *other* parent in their own family (`family_parents`).
- A parent can see quiz questions for their child's assigned quiz, not an
  unrelated family's.
- A teacher can't see another teacher's student.

`practice-rls.test.ts` — practice (bank, progress, answers, reports):
- The question bank is read only by its teacher; students, parents, guests
  and another teacher get nothing directly (rounds are drawn by the server).
- A student reads and writes only their own progress and answers, can't
  write as another student, and can't change or delete recorded answers.
- Parents see only their own children's progress and answers, read-only.
- Reports are written by the server only and read by the teacher.

`student-data-rls.test.ts` — quiz results, homework, class files and
attendance alerts reach only the right family (and the teacher), and a
student can't write their own quiz score directly (bypassing grading).

`teacher-private-rls.test.ts` — the teacher's contacts, tasks and
expenses are invisible to parents, students and guests (contacts and tasks
also per teacher), and they can't add, change or delete them.

`storage-files-rls.test.ts` — class files (private PDFs) open to a
class's students and parents only once shared with that class, never to
other families or guests; practice images public to view; only the teacher
uploads, replaces or deletes either, and only in their own folder.

`settings-and-logs-rls.test.ts` — site settings readable by everyone but
changed by the teacher only; class timetables for the class's students and
parents only; the myDATA submission log and notification job runs the
teacher's only.

`local-stack-reset.test.ts` — `supabase db reset` (migrations + seed)
succeeds without a foreign-key violation.

## Adding a case

`fixtures.ts` creates two teachers, each with a family/student/class;
family A additionally has a second parent and a quiz. Reuse those fixtures
where the case fits rather than growing a new set for every test — extend
`fixtures.ts` only when an existing shape genuinely can't cover the new
policy.
