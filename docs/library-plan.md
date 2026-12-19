# Modus library: plan

Status: agreed 2026-12-17. Step 1 done (PR 134); step 2 done, the library is in
the dev bucket and dev database (2026-12-18); step 3, the teacher's Library
tab, done (PR 136); step 4, the student page, done (PR 137). All four steps
are done: the library was uploaded to production on 2026-12-18.

The library (`D:\Modus\library`, built by modus-tools) goes into the app: the
teacher sees every file, a student sees only released files for their grade.
The PDFs sit in a private Cloudflare R2 bucket and open through a route that
checks access and redirects to a short-lived signed URL.

Today's library: 56 documents, 83 PDFs (27 are solutions), 26 MB including
7 MB of thumbnails. The largest PDF is 3 MB.

## Rules

1. Every PDF is hidden, scheduled for a date, or released. Solutions have
   their own state, separate from the questions.
2. A hidden file never reaches a student: not the PDF, title or thumbnail, nor
   the fact that solutions exist.
3. The database enforces this (RLS), not the page.
4. Release state lives in the app. Publishing a PDF again never changes it.

## How it fits together

```
modus-upload (PC) -- metadata + sync token --> POST /api/library/sync
                  <-- signed PUT URLs, only for new or changed files
                  -- PDFs, thumbnails -------> R2 (private)
                  -- commit -----------------> library_files (Postgres)

browser --> /api/library/<id>#page=12 --> RLS check --> 302 to signed R2 URL
```

## Data

One table, `library_files`, with one row per PDF:

| Column | Notes |
|---|---|
| `id` | uuid, used in links |
| `class_key`, `subject_key`, `name`, `variant` | unique together; `variant` is `main` or `solutions` |
| `title`, `type_key`, `doc_date`, `pages`, `size_bytes` | from the PDF |
| `subject_label`, `type_label` | Greek names from `modus-chapters.tex` |
| `chapters` | jsonb: key, title, order, first page, last page |
| `object_key`, `thumb_key`, `sha256` | where it is in R2, and whether it changed |
| `release_on` | date; null = hidden, future = scheduled, today or earlier = released |
| `created_at`, `updated_at` | |

A single `release_on` date covers all three states, and scheduled releases need
no cron: the policy compares it with today's date in Athens.

**RLS**
- Teacher (`is_teacher()`): read, change `release_on`, delete.
- Student: read when `release_on` has arrived **and** they are in a
  non-archived class of that grade and not withdrawn, through a `SECURITY DEFINER` helper like
  `is_student_of_class`.
- Parent: what their children see - read when `release_on` has arrived and
  a child of theirs is in a non-archived class of that grade and not
  withdrawn (`is_parent_of_library_class`, added 2026-12-19).
- Signed-out visitors: nothing.
- Only the sync route (service role) inserts rows or changes file details.

**Grades.** `classes.grade` maps to the library's keys: `gym_a/b/c` → `g7/g8/g9`,
`lyk_a/b/c` → `g10/g11/g12`, `epal_a/b/c` → `v10/v11/v12`, `lyk_grad` → `g12`,
`epal_grad` → `v12`. A class with no grade set shows its students no library
files, so the teacher view warns about such classes.

## R2

- Two private buckets, `modus-library` and `modus-library-dev`, no public access
  or custom domain. Signed URLs only work on R2's own S3 address anyway.
- Key: `<class>/<subject>/<sha>/<name>.pdf`. A new version gets a new key, so a
  half-finished upload never replaces a working file. The old object is deleted
  after the commit.
- `Content-Type` and `Content-Disposition: inline` are set at upload. R2's docs
  don't mention overriding them in a signed URL, so we don't rely on that.
- Signing uses `aws4fetch` (the small library in Cloudflare's own example) in a
  `server-only` module, `lib/library/r2.ts`.
- New env vars: `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY` (Object Read & Write, limited to the one bucket) and
  `LIBRARY_SYNC_TOKEN`.

## Opening a file: `GET /api/library/[id]`

Same shape as `app/api/class-files/[id]/route.ts`: check the id format, require
a user, read the row with the user's own client so RLS decides, then return a
302 with `Cache-Control: private, no-store`. Anything the user can't see is a
404, whether or not it exists.

- Signed for 5 minutes, not the 60 seconds class files use: PDF viewers can
  fetch a long book in pieces after it opens.
- Chapter links are `/api/library/<id>#page=63`. Browsers carry the `#page`
  part across the redirect. Phone viewers often ignore it; PDF.js would fix
  that and is left for later.

**Thumbnails** show exam questions, so they are private too. The page signs
their URLs on the server for the rows it has already read, which costs no extra
requests. Rounding the signing time to the hour keeps the URLs the same between
visits, so the browser can cache them.

## Uploading: `modus-upload` (modus-tools repo)

1. Collect the library with the code `modus-catalog` already uses.
2. Send the list with hashes. The app answers with signed PUT URLs for new or
   changed files only.
3. Upload, then commit. The app checks each object exists with the right size
   before it updates the row.

Running it: `modus-upload` (`--dry-run` to see what would change, `--app` for
another address). The config file takes `app` and `sync_token`, or set
`MODUS_APP` and `MODUS_SYNC_TOKEN`. A file's id in its output is
`<class>/<subject>/<name>/<main|solutions>`.

Each file is `new`, `changed` (a new version: upload, then the old objects are
deleted after the commit), `details` (same PDF, other columns, such as a subject
renamed in `modus-chapters.tex`) or `unchanged`. An object R2 already has with
the right size isn't uploaded again, so an interrupted run just continues.

The PC holds only the sync token, never R2 or Supabase keys. The route compares
the token in constant time and fails closed if it isn't set, like
`lib/cron-auth.ts`. `lib/supabase/proxy.ts` must let exactly
`/api/library/sync` through, since it has no session.

Upload never deletes: a second computer with half a library would otherwise wipe
the rest. Deleting is a button in the teacher view.

**Starting state**, used only the first time a file arrives: the PDF's
`visibility` key, as in the brief, with one change: **solutions always start
hidden**. Today 7 solutions files (6 worksheets, 1 review) are marked
`students` and would otherwise go live with their questions.

## Views

One shared component, `components/library/library-catalog.tsx`, rebuilt in React
and Tailwind from `catalog_template.html`. It keeps filters for class, type and
chapter, "with solutions", accent-insensitive search with `/`, the three sort
orders, book covers, chapter lists with page ranges, the "νέο" tag and
remembered filters. Filtering and sorting move to `lib/library/catalog.ts` as
pure functions. The app already has the same font and yellow.

| | Teacher | Student |
|---|---|---|
| Where | New **Library** tab in the console, loaded when opened | `/student-dashboard/library`, linked from the dashboard's Αρχεία section |
| Language | English labels, Greek titles | Greek |
| Files | All | Released, for their grade |
| Badges | Hidden / scheduled date / released | None |
| Actions | Release now, release on a date, hide, delete; questions and solutions separately | Open |
| Class filter | Yes | Only if they have more than one grade |

The `.tex` links stay in the local catalog: they only work on the PC, and source
paths have no reason to be in the app.

## Build order

One pull request each; the student page comes last, so release states can be
reviewed before any student sees the library.

1. **Table and route.** Migration (`npm run db:migration`, then `db:push`), RLS,
   `r2.ts`, `/api/library/[id]`, env example.
2. **Sync.** `/api/library/sync` and the proxy exemption here, `modus-upload` in
   modus-tools. First upload to the dev bucket.
3. **Teacher tab.** Catalog, release controls, missing-grade warning. Then the
   production upload and a check of what is released.
4. **Student page.**

## Tests

- RLS (added to the `test:rls` list): hidden, scheduled, released, wrong grade,
  archived class, no grade, hidden solutions beside released questions, parent,
  signed out; a student can't change `release_on`.
- Routes: 401, 404, the redirect and its headers; sync without a token, with a
  wrong one, unchanged files skipped, release state kept on a new version.
- Units: grade mapping, search, sorting, chapter grouping, Athens midnight.
- By hand on dev: a signed PUT and GET against real R2, `#page` after the
  redirect, the installed app on a phone.

## What you need to do

- Create the Cloudflare account (if there isn't one), the two buckets and a
  token for each. Choose the EU jurisdiction when creating the buckets; it
  changes the endpoint address.
- Put the env vars in Vercel and `.env.local`, and the sync token on the PC.
  `LIBRARY_SYNC_TOKEN` is a different random value in each environment.
- Set a grade on every active class.

## Decisions (2026-12-17)

1. **A release reaches the whole grade**, not chosen classes. If two classes of
   one grade sit the same test on different days, release it after the second.
2. **Parents have no access**, though they do see class files. *Changed
   2026-12-19: parents see what their children see
   (`/parent-dashboard/library`, `*_parent-library-access.sql`).*
3. **First upload:** the 32 worksheets, books and similar marked `students` start
   released; the 24 tests and exams and all solutions start hidden.

## Later

A notification on release, attaching a library file to homework, PDF.js for page
jumps on phones, the library in the teacher phone app.
