/**
 * Dead-man's-switch pings to Healthchecks.io for the scheduled jobs, so the
 * teacher hears (email / phone) when a cron fails OR never runs at all -
 * Sentry only sees the first. Each job pings its check when it finishes;
 * Healthchecks alerts when a ping is late (the schedule and grace time are
 * set per check in the Healthchecks dashboard) or reports a failure.
 *
 * Uses the project's ping key + a slug per job, so no per-check URLs need
 * configuring: `?create=1` makes a missing check on its first ping.
 * HEALTHCHECKS_PING_KEY is only set in Vercel Production - with no key
 * (local, preview, tests) every ping is a no-op.
 *
 * Never throws and never waits more than 5 seconds: monitoring must not
 * be the thing that breaks or stalls a job. No body is sent, so nothing
 * about students or families leaves for Healthchecks.
 */

export const CRON_CHECKS = {
  monthlyCharges: "modus-monthly-charges",
  eveningReminders: "modus-evening-reminders",
  notificationsWeekdays: "modus-notifications-weekdays",
  notificationsSaturday: "modus-notifications-saturday",
} as const;

export type CronCheck = (typeof CRON_CHECKS)[keyof typeof CRON_CHECKS];

const PING_BASE = "https://hc-ping.com";
const TIMEOUT_MS = 5_000;

export async function pingHealthcheck(
  check: CronCheck,
  outcome: "success" | "fail",
): Promise<void> {
  const key = process.env.HEALTHCHECKS_PING_KEY?.trim();
  if (!key) return;

  const suffix = outcome === "fail" ? "/fail" : "";
  const url = `${PING_BASE}/${encodeURIComponent(key)}/${check}${suffix}?create=1`;
  try {
    await fetch(url, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // A missed ping shows up as a late check in Healthchecks anyway.
  }
}

/**
 * Runs a job and pings its check: success when it returns, fail (then
 * rethrows) when it throws.
 */
export async function withHealthcheck<T>(check: CronCheck, job: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await job();
  } catch (error) {
    await pingHealthcheck(check, "fail");
    throw error;
  }
  await pingHealthcheck(check, "success");
  return result;
}

/**
 * The frequent notifications job runs on two pg_cron schedules (weekdays
 * and Saturday, see the attendance-alerts migration). A Healthchecks check
 * has one schedule, so each gets its own check, picked by the UTC weekday -
 * the same clock pg_cron uses.
 */
export function notificationsCheck(now: Date): CronCheck {
  return now.getUTCDay() === 6
    ? CRON_CHECKS.notificationsSaturday
    : CRON_CHECKS.notificationsWeekdays;
}
