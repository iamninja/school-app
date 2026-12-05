import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CRON_CHECKS,
  notificationsCheck,
  pingHealthcheck,
  withHealthcheck,
} from "@/lib/monitoring/healthchecks";

describe("Healthchecks pings", () => {
  const originalKey = process.env.HEALTHCHECKS_PING_KEY;
  const fetchMock = vi.fn(async () => new Response("OK"));

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    process.env.HEALTHCHECKS_PING_KEY = "test-ping-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) delete process.env.HEALTHCHECKS_PING_KEY;
    else process.env.HEALTHCHECKS_PING_KEY = originalKey;
  });

  it("does nothing without a ping key (local, preview, tests)", async () => {
    delete process.env.HEALTHCHECKS_PING_KEY;
    await pingHealthcheck(CRON_CHECKS.monthlyCharges, "success");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pings the check by slug, creating it if missing, with no body", async () => {
    await pingHealthcheck(CRON_CHECKS.monthlyCharges, "success");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://hc-ping.com/test-ping-key/modus-monthly-charges?create=1");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports a failure on the /fail endpoint", async () => {
    await pingHealthcheck(CRON_CHECKS.eveningReminders, "fail");
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://hc-ping.com/test-ping-key/modus-evening-reminders/fail?create=1");
  });

  it("never throws when Healthchecks is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(pingHealthcheck(CRON_CHECKS.monthlyCharges, "success")).resolves.toBeUndefined();
  });

  it("withHealthcheck pings success after the job and returns its result", async () => {
    const job = vi.fn(async () => "done");
    await expect(withHealthcheck(CRON_CHECKS.eveningReminders, job)).resolves.toBe("done");
    expect(job).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).not.toContain("/fail");
  });

  it("withHealthcheck pings fail and rethrows when the job throws", async () => {
    const boom = new Error("boom");
    await expect(
      withHealthcheck(CRON_CHECKS.eveningReminders, async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/modus-evening-reminders/fail");
  });

  it("picks the Saturday check on Saturdays (UTC) and the weekday check otherwise", () => {
    expect(notificationsCheck(new Date("2026-12-05T10:00:00Z"))).toBe(
      CRON_CHECKS.notificationsSaturday,
    );
    expect(notificationsCheck(new Date("2026-12-07T15:00:00Z"))).toBe(
      CRON_CHECKS.notificationsWeekdays,
    );
  });
});
