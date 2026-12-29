import path from "path";
import { defineConfig } from "vitest/config";

// Server-action unit tests (tests/teacher-actions.test.ts,
// tests/teacher-quiz-actions.test.ts) mock @/lib/supabase/server at the
// module level - found this genuinely races with vitest.config.ts's
// isolate: false (files sharing a worker share a module cache, so
// whether a later file's vi.mock actually wins depends on load order -
// confirmed flaky, 1 failure in 3 runs of the shared suite). These don't
// need jsdom or the shared-module-graph speedup isolate: false exists
// for (no React rendering here), so they get their own default-isolated
// config instead of forcing the shared pool to accommodate them.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "tests/teacher-actions.test.ts",
      "tests/role-account-actions.test.ts",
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
      "tests/auth-confirm-route.test.ts",
      "tests/class-files-route.test.ts",
      "tests/proxy.test.ts",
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
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      // Same reasoning as vitest.config.ts: vitest has no RSC boundary
      // transform, so importing a server-only module throws by design.
      // next build still enforces the real constraint.
      "server-only": path.resolve(__dirname, "tests/support/server-only-stub.ts"),
    },
  },
});
