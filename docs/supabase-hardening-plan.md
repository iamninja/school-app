# Supabase hardening: plan

Status: proposed 2027-01-02. Based on Supabase's general security advice of
January 2027.

A checklist, not a report: it says what to check, not what the current state is.
Keep findings and open problems out of this file, because the repo is public.

## 1. Account access (dashboards)

- [ ] MFA on Supabase, GitHub and Vercel, with the recovery method stored
      safely. Any of the three can reach production.
- [ ] Supabase organisation: only members who need access.
- [ ] Access tokens: delete unknown and unused ones.
- [ ] Keys: rotate any that were ever pasted into a chat, ticket or repo. **Don't
      rotate `BUSINESS_SECRETS_KEY` as part of this**: it decrypts the stored
      AADE credentials.

## 2. Auth settings (dev first, then production)

`supabase/config.toml` covers only the local stack; check the hosted settings in
the dashboard.

- [ ] Public sign-ups off: the app never calls `signUp`. Test registration in
      dev afterwards.
- [ ] Anonymous sign-ins off.
- [ ] Minimum password length 8 or more, with the forms changed to match. An
      existing user with a weaker password can get a weak-password error at
      login, so test that first.
- [ ] Leaked-password protection (needs the Pro plan).
- [ ] Rate limits for sign-in and email that match real use. Logins that go
      through the server may share one address, so leave room for a busy evening.
- [ ] Redirect URLs: only our own domains.
- [ ] Security notification emails on, for password and email changes.

## 3. Database (one migration)

- [ ] `revoke all on all tables in schema public from anon`, then grant back
      `select` on `site_settings`. It finishes what
      `20261204221531_revoke-anon-default-privileges.sql` started.
- [ ] Keep `anon`'s right to run `is_teacher()`: a policy on `site_settings`
      uses it.
- [ ] Drop `pg_graphql`, which the app doesn't use.
- [ ] Set `search_path` on the functions the Security Advisor lists.
- [ ] Revoke direct `EXECUTE` on trigger functions. Triggers still run.
- [ ] RLS test: signed out, every table except `site_settings` refuses.

Network restrictions are skipped for now: they cover only direct database
connections, and the GitHub action that pushes migrations has no fixed address.
Turn on SSL enforcement after testing `npm run db:push`.

## 4. Login protection

- [ ] **Teacher MFA.** An authenticator app (TOTP), then `is_teacher()` requires
      it (`aal2`). Enrol and test before the database requires it, or the
      teacher is locked out. Keep a second factor as a backup.
- [ ] **CAPTCHA** (Cloudflare Turnstile) on login and password reset. The forms
      must send the token before the setting is turned on, or nobody can log in.
- [ ] **Passkeys** later.

## 5. Backups

- [ ] Confirm what the current plan backs up. If it isn't enough, move to Pro or
      schedule an encrypted `supabase db dump` to private storage.
- [ ] Storage files are not in a database backup: copy them separately.
- [ ] Restore one backup into a local stack. Until then it is unproven.

## Order

Steps 1, 2 and 5 first, then 3, then 4. All of it comes before any MCP server:
if `is_teacher()` starts requiring a second factor, tokens from an OAuth client
must carry it too.

Schema changes go through `npm run db:migration` and `npm run db:push`, as in
`CLAUDE.md`.

## Repeat

Monthly: Security Advisor on both projects, members and tokens, and accounts
with no matching student, parent or teacher. Run the Advisor after every schema
change too.
