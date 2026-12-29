import path from "path";
import react from "@vitejs/plugin-react";
import { defaultExclude, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./vitest.setup.ts",
    // Raised 15000 -> 30000 when the Business tab landed: teacher-dashboard
    // is now a bigger component tree, and the student-form tests (which
    // user.type() into 6+ fields on a full dashboard render) were already
    // sitting near the old limit under full-suite load - they pass 20/20 in
    // isolation but intermittently timed out when sharing workers. A
    // timeout only bounds failing tests, so this costs nothing on green runs.
    testTimeout: 30000,
    // tests/rls/** needs a running local Supabase stack (`supabase start`)
    // and is run separately via `npm run test:rls` (see vitest.rls.config.ts)
    // - excluded here so the default suite never depends on Docker/local
    // services being up. teacher-actions/teacher-quiz-actions mock
    // @/lib/supabase/server at the module level, which raced with this
    // file's isolate: false (confirmed flaky - a later file's vi.mock can
    // lose to an earlier file's cached module under a shared worker) - run
    // separately via `npm run test:unit` (see vitest.unit.config.ts).
    exclude: [
      ...defaultExclude,
      // .claude/worktrees/** are separate git worktree checkouts (their own
      // full file tree, potentially on a different branch/commit) that live
      // under this repo's directory - not excluded by defaultExclude. Their
      // own test files still get resolved through this file's own "@" alias
      // (there's one vitest process, one config), so a change to a shared
      // module here can spuriously break a worktree's unrelated, possibly
      // stale test copy. Found via the AI-grading change breaking
      // .claude/worktrees/quiz-template-checker's copy of
      // teacher-quiz-actions.test.ts, which has its own un-updated
      // tests/support/mock-supabase.ts.
      ".claude/worktrees/**",
      "tests/rls/**",
      "tests/teacher-actions.test.ts",
      "tests/teacher-quiz-actions.test.ts",
      "tests/student-dashboard-quiz-actions.test.ts",
      "tests/parent-actions.test.ts",
      "tests/student-actions.test.ts",
      "tests/homework-links.test.ts",
      "tests/business-settings-actions.test.ts",
      "tests/receipt-actions.test.ts",
      "tests/mydata-invoice-xml.test.ts",
      "tests/mydata-documents-actions.test.ts",
      "tests/expense-actions.test.ts",
      "tests/calendar-actions.test.ts",
      "tests/task-actions.test.ts",
      "tests/site-settings-actions.test.ts",
      "tests/seasonal-favicon-route.test.ts",
      "tests/assessments-actions.test.ts",
      "tests/assessment-syllabus.test.ts",
      "tests/billing-actions.test.ts",
      "tests/cron-monthly-charges-route.test.ts",
      "tests/healthchecks.test.ts",
      "tests/push-notify.test.ts",
      "tests/app-settings-actions.test.ts",
      "tests/notifications-actions.test.ts",
      "tests/push-school-hooks.test.ts",
      "tests/push-scheduled.test.ts",
      "tests/push-absences-reminders.test.ts",
      "tests/push-attendance-alerts.test.ts",
      "tests/viva-client.test.ts",
      "tests/mydata-production-guard.test.ts",
      "tests/viva-orders.test.ts",
      "tests/viva-webhook-route.test.ts",
      "tests/viva-start-payment.test.ts",
      "tests/parent-payment-actions.test.ts",
      "tests/viva-payment-links.test.ts",
      "tests/viva-payment-method.test.ts",
      "tests/iris.test.ts",
      "tests/viva-status-actions.test.ts",
      "tests/receipts-lib.test.ts",
      "tests/expense-months.test.ts",
      "tests/submit-expense.test.ts",
      "tests/proof-link.test.ts",
      "tests/migrations-rls.test.ts",
      "tests/push-subscriptions.test.ts",
      "tests/mydata-expense-xml.test.ts",
      "tests/expense-mydata-actions.test.ts",
      "tests/library-route.test.ts",
      "tests/library-sync-route.test.ts",
      "tests/library-actions.test.ts",
      "tests/vies.test.ts",
      "tests/library-student-page.test.ts",
      "tests/library-parent-page.test.ts",
      "tests/teacher-app-library-page.test.ts",
    ],
    // isolate: false previously let files sharing a worker reuse the same
    // jsdom environment and module graph (React/Radix/KaTeX etc.) instead of
    // reinitializing per file - measured as the dominant cost over actual
    // test execution. As anticipated in that original tuning note ("re-tune
    // if the suite grows a lot"), it did: at 13 files, two Dialog-heavy
    // dashboard test files landed in the same worker and one test's Radix
    // Dialog portal/body-scroll-lock state leaked into the next (confirmed
    // by running with --isolate, which made the whole suite pass
    // consistently; the failure only appeared under the default config, and
    // which two tests failed depended on how files happened to be bucketed
    // across workers - a real correctness risk, not just flakiness to
    // tolerate). Isolating trades a modest amount of speed for a suite
    // that passes the same way every time regardless of file count/order.
    isolate: true,
    pool: "threads",
    // Dropped 4 -> 2 when the Receipts tab landed and the suite started
    // dying with "Zone Allocation failed - process out of memory"
    // (reproducible, not a one-off). isolate: true means every worker holds
    // its own jsdom plus a full module graph - React, Radix, KaTeX, dnd-kit
    // and now a considerably larger teacher-dashboard tree - so peak memory
    // scales with worker count, and four copies no longer fit. Isolation is
    // not negotiable here (see the note above: sharing workers leaked Radix
    // Dialog state between files), so worker count is the thing that gives.
    maxWorkers: 2,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      // See tests/support/server-only-stub.ts - vitest has no RSC boundary
      // transform, so the real package throws when a client component test
      // transitively imports a server-only module. next build still
      // enforces the real constraint.
      "server-only": path.resolve(__dirname, "tests/support/server-only-stub.ts"),
    },
  },
});
