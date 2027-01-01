# Modus MCP server: plan

Status: proposed 2027-01-02. Nothing is built yet.

An MCP server in this app, so the teacher can ask Claude about the school from
the phone or the PC: today's lessons, who owes, what material exists for a
topic, and what the official ύλη of a grade is.

It is for the teacher only. Students and parents never connect to it.

## Rules

1. Read-only to start. Issuing receipts, sending to myDATA and posting charges
   stay in the app.
2. Every query runs as the signed-in teacher, so RLS applies. The MCP code
   never imports `createServiceRoleClient`.
3. The database enforces read-only, not just the list of tools.
4. A tool returns only the fields its answer needs. No phones, emails,
   addresses, ΑΦΜ or free-text notes.
5. A curriculum answer carries its school year and source. If there is no data,
   the tool says so, so the model has nothing to guess from.

## How it fits together

```
Claude -- no token --> /api/mcp --> 401 + where to sign in
Claude --> Supabase Auth (OAuth 2.1) --> /oauth/consent in this app --> teacher approves
Claude -- bearer token --> /api/mcp --> token, client and teacher checks
                                    --> tool --> Supabase as the teacher (RLS)
```

- **Route:** `app/api/mcp/route.ts` with Vercel's `mcp-handler`
  (`createMcpHandler`, `withMcpAuth`), plus `zod` for the inputs. Both are new
  dependencies.
- **Tools:** `lib/mcp/tools/*.ts`, one file each, thin wrappers around functions
  the app already has. No business rules in the MCP layer.
- **Discovery:** a route that publishes the protected resource metadata
  (`protectedResourceHandler`), pointing at the project's Supabase Auth issuer.
- **`lib/supabase/proxy.ts`:** let exactly `/api/mcp` and the metadata path
  through without a session, as it does for `/api/library/sync`. The route
  checks the token itself.

Not GraphQL: the tools are few and fixed, and the app doesn't use it.

## Signing in

Supabase Auth can act as the OAuth 2.1 server. It is in beta (checked January
2027) and has no separate charge.

1. Turn on the OAuth server, in dev first.
2. Register Claude as a client by hand, with the redirect URI
   `https://claude.ai/api/mcp/auth_callback`. Leave dynamic client registration
   off: with one known client there is no reason to let others register.
3. Build `/oauth/consent`: it shows which client is asking, and has Approve and
   Deny. Only a user in `teachers` can approve.
4. The proxy sends signed-out visitors to `/`, and the teacher login always
   continues to `/start`. The consent page needs a way back after login. Accept
   only the consent path as a return address, never an arbitrary URL.
5. In `/api/mcp`, on every request: verify the signature, issuer and expiry,
   check `client_id` against the one allowed client, then check the user is a
   teacher. Anything else is refused.

Claude Code uses a loopback redirect instead of the address above. Add it as a
separate client, in dev only, if it is useful for testing.

### Read-only in the database

**This must be done before the OAuth server is turned on in production.**

Supabase's OAuth scopes control profile details, not tables. A token given to
Claude works as the teacher's own login against the whole Data API, including
writes, whatever tools we offer. Supabase puts a `client_id` claim in these
tokens, and normal app logins don't have it, so the database can tell them
apart:

- **Tables:** a `RESTRICTIVE` policy on insert, update and delete for every
  public table, and on `storage.objects`, that requires
  `(auth.jwt() ->> 'client_id') is null`.
- **Functions:** `SECURITY DEFINER` functions bypass those policies. Each one
  that writes and can be called by `authenticated` (such as
  `post_monthly_family_charges`) needs the same check inside. List them from
  the live schema when writing the migration, not from memory.
- **New tables:** extend `tests/migrations-rls.test.ts` so CI fails if a
  migration adds a table without the restrictive policies.
- **Account:** check in dev whether such a token can change the user's password
  or email through Supabase Auth. If it can, decide how to block that before
  production.

If write tools come later, they get a narrow exception for one table or function
each.

## Tools, first version

| Tool | Input | Returns | Built on |
|---|---|---|---|
| `todays_lessons` | `date?` (default: today in Athens) | time, class, students' names, one-off lessons, exams, holidays | `loadDay` in `lib/teacher-app/load.ts` |
| `families_with_balance` | `status?` | family label, balance, status | `families.balance`, `deriveTuitionStatus` |
| `search_materials` | `grade`, `query`, `type?` | title, chapter, page, release state, link | `groupDocuments` and `selectEntries` in `lib/library/catalog.ts`, `libraryHref` |
| `get_curriculum` | `grade`, `subject?`, `school_year?`, `purpose?` | sections with status and hours, source | the new tables below |

- `families` has no name column: the label comes from `family_parents`.
- `listLibraryFiles` also signs a thumbnail URL per file. Read the rows without
  that step here.
- Material links open `/api/library/<id>`, which needs a login in the browser.
  The tool never returns a signed R2 URL.
- Grades use the app's codes (`gym_a` … `epal_c`), with the Greek labels in the
  tool description so the model maps "Γ Λυκείου" to `lyk_c`.
- Mark every tool `readOnlyHint: true`.
- Cap lists at 50 rows and say when there are more. Claude's own limit is about
  150,000 characters per result.

## Curriculum data

The library and the practice bank hold our own material. The official ύλη is not
in the app, and it changes between school years, so it gets its own tables.

`curriculum_sources`, one row per official document:

| Column | Notes |
|---|---|
| `id` | uuid |
| `school_year` | `2026-2027` |
| `title`, `decision_no`, `fek`, `published_on`, `url` | so an answer can cite it |
| `checked_on` | when the teacher last compared the data with the document |

`curriculum_items`, one row per section:

| Column | Notes |
|---|---|
| `id`, `source_id` | |
| `grade`, `subject_key` | the app's grade codes; subjects as in the library |
| `purpose` | `teaching` (διδακτέα), `school_exam` (ενδοσχολικές), `national_exam` (Πανελλαδικές) |
| `chapter`, `section`, `title`, `position` | as in the official book |
| `status` | `included`, `partly`, `excluded` |
| `note` | what is left out when `partly`, such as a proof or an exercise type |
| `hours` | suggested teaching hours, if given |
| `source_page` | page in the document |
| `library_ref` | our matching chapter or section, set by hand; null = not matched |

Unique on source, grade, subject, purpose, chapter and section. RLS: the teacher
reads; rows are written only by migration or the import script.

`purpose` matters: the same section can be taught, examined at school and left
out of the Πανελλαδικές. The tool always says which list it is quoting.

**Filling it.** One JSON file per source in `supabase/curriculum/`, and a script
that checks it and upserts. Claude can draft the JSON from the ΦΕΚ, but the
teacher compares every row with the document before `checked_on` is set. The tool
marks unchecked sources as such.

**First source:** Μαθηματικά Προσανατολισμού Γ΄ Λυκείου, national exam 2027.
The decision is reported as 90176/Δ2, ΦΕΚ Β΄ 4210/13.07.2026. That reference
came from a news site, and the mathematics part has not been read yet: get the
ΦΕΚ itself and confirm both. The school exam ύλη is a separate decision.

Each summer: add the new year's sources as new rows. Old years stay.

## Privacy and safety

- What a tool returns goes to Anthropic, and it is data about minors and family
  finances. Before production: check the privacy settings of the Claude account,
  the GDPR basis and what the privacy notice tells families. Until then, use dev
  data only.
- Text written by students or parents can contain instructions aimed at the
  model. The first version returns none of it.
- Log tool name, time and row count. Never the arguments or the results, and
  check the Sentry scrubbing covers the route.
- To cut access: revoke the client's sessions, or remove the client in Supabase.

## Steps (one PR each)

1. **Read-only for OAuth tokens.** Migration, CI check, RLS tests with a token
   that has a `client_id`. Nothing visible changes. *Done when* such a token
   reads what the teacher reads and every write fails, while the app's own
   logins work as before.
2. **Sign-in and an empty server.** OAuth server in dev, consent page,
   `/api/mcp` with `todays_lessons` only. *Done when* Claude connects to dev and
   answers "what do I have today?", and a student's or parent's login is
   refused.
3. **`families_with_balance` and `search_materials`.** *Done when* the answers
   match the console for the same day.
4. **Curriculum tables and `get_curriculum`**, with Γ΄ Λυκείου. *Done when* every
   row has been compared with the ΦΕΚ, and a grade with no data gets "not in the
   data".
5. **Production**, after the privacy checks above.

Schema changes go through `npm run db:migration` and `npm run db:push`, as in
`CLAUDE.md`. Add each new RLS test file to the `test:rls` script.

## Later

- `coverage_gaps(grade)`: official sections with no matching material. Needs
  `library_ref` filled in.
- `class_progress(class_id)`: what a class has covered and what is left. Needs a
  way to record covered sections, perhaps from the lesson page on the phone.
- The other grades, as their sources are checked. The library has no books yet
  for Β΄ Λυκείου, Α΄ ΕΠΑ.Λ. and Γ΄ ΕΠΑ.Λ.
- Practice bank questions in `search_materials`.
- Small writes, such as adding homework or a task, each behind a confirmation.
- Google Tasks. It needs its own Google sign-in, so it is a separate decision.

## To decide

1. Should `families_with_balance` return names, or a short label the teacher
   recognises? Names are easier to use; a label sends less to the model.
2. Which list comes first for Γ΄ Λυκείου: Πανελλαδικές only, or the school exam
   ύλη too?
3. Should `search_materials` show hidden and scheduled files? Proposed: yes,
   with their state, since only the teacher connects.

## References (checked 2027-01-02)

- [Supabase: MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
- [Supabase: token security and RLS](https://supabase.com/docs/guides/auth/oauth-server/token-security)
- [Vercel: MCP server in Next.js](https://vercel.com/docs/mcp/build/nextjs)
- [Claude: building an MCP server](https://claude.com/docs/connectors/building)
- [Claude: connector authentication](https://claude.com/docs/connectors/building/authentication)
