# Modus

A management app for a tutoring center, with separate portals for teachers, students, and parents. It covers:

- Classes, schedules, the calendar, and attendance
- Quizzes and assessments, with AI grading of short answers
- A practice question bank with AI-checked counterexamples
- Billing: monthly charges, family balances, receipts, and filing with AADE myDATA
- Online payments through Viva Wallet (cards and IRIS)
- Push notifications to the installed app (lesson reminders, absence notices)

## Stack

- [Next.js](https://nextjs.org) (App Router), hosted on [Vercel](https://vercel.com) (including its cron jobs)
- [Supabase](https://supabase.com) for auth, database, storage, and row-level security
- [Tailwind CSS](https://tailwindcss.com) and [shadcn/ui](https://ui.shadcn.com/) for styling and components
- [KaTeX](https://katex.org/) for math notation, and TikZ figures drawn as SVG
- [Anthropic API](https://docs.anthropic.com/) for AI grading and practice checks
- [Viva Wallet](https://developer.viva.com/) for online payments, and [Web Push](https://www.npmjs.com/package/web-push) for notifications
- [Sentry](https://sentry.io/) for error tracking and [Healthchecks.io](https://healthchecks.io/) for cron monitoring
- [Vitest](https://vitest.dev/) and [Testing Library](https://testing-library.com/) for tests

## Local development

1. Copy `.env.example` to `.env.local`. Only the Supabase URL, publishable key, and service role key are needed to start the app. `BUSINESS_SECRETS_KEY` is needed for the integration credentials in Business settings. Everything else (Anthropic, Web Push, Viva, Google Places, Healthchecks) is optional, and its feature turns itself off when the key is unset. `.env.example` explains each variable.
2. Link the Supabase CLI to your project and push the tracked migrations (see `supabase/README.md` for the full schema workflow):

   ```bash
   npx supabase link --project-ref <your-project-ref>
   npm run db:push
   ```

   Schema changes only ever go through tracked migrations (`npm run db:migration`, then `npm run db:push`), never through the dashboard SQL editor or a Supabase MCP tool. The **Push database migrations** GitHub workflow runs the same push without a PC.

3. Install dependencies and start the dev server:

   ```bash
   npm install
   npm run dev
   ```

   The app runs on [localhost:3000](http://localhost:3000/).

## Other commands

```bash
npm run lint      # eslint
npm test          # vitest (component/UI tests)
npm run test:unit # vitest, server-action unit tests (separate config - see tests/teacher-actions.test.ts)
npm run build     # production build
npm run test:rls  # RLS integration tests against a local Supabase stack (see tests/rls/README.md)
```

CI (`.github/workflows/ci.yml`) runs types, lint, both Vitest suites, and the RLS tests on every pull request.

## Deployment

The app deploys to Vercel. Commits that only touch docs, tests, or `supabase/` are skipped (see `ignoreCommand` in `vercel.json`). The scheduled jobs in `vercel.json` all authenticate with `CRON_SECRET`:

- `/api/cron/monthly-charges`: daily at 07:00 UTC
- `/api/cron/evening-reminders`: daily at 17:00 UTC
- `/api/cron/notifications`: optional, for an external scheduler running every ~10 minutes. It makes reminder times exact and enables absence notices.

Migrations are not applied on deploy. Push them separately (see above), before deploying code that depends on them.

## Roles

- **Teacher**: the console at `/protected/teacher`, plus a phone companion at `/teacher-app`. The only teacher account is created directly via the Supabase dashboard, not through the app.
- **Student** (`/student-dashboard`): students sign up themselves once a teacher has added their record (see `STUDENT_AUTH.md`).
- **Parent** (`/parent-dashboard`): parents sign up themselves once linked to a student record. They pay online through `/pay` links.
- **Anyone** can use `/practice`. Guests see the public sections.

## Further documentation

- `supabase/README.md`: the schema workflow and the procedure for repairing migration-ledger drift
- `tests/rls/README.md`: running the RLS integration tests
- `docs/quiz-template.md` and `docs/practice-questions.md`: the import formats for quizzes and practice questions
- `docs/mydata-integration.md`: notes on the AADE myDATA integration
- `TODO.md`: the current state of the project and what's planned next
