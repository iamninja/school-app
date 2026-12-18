import { timingSafeEqual } from "node:crypto";

/**
 * Shared-secret check for routes called by machines rather than people:
 * `Authorization: Bearer <secret>`, compared in constant time, and a missing
 * secret fails closed (500) rather than meaning "no auth". Returns the error
 * response to send, or null if the request may proceed.
 */
export function rejectUnauthorizedBearer(request: Request, secretName: string): Response | null {
  const secret = process.env[secretName];
  if (!secret) {
    return Response.json({ error: `${secretName} is not configured` }, { status: 500 });
  }
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/**
 * The scheduled-job routes, the same rule as /api/cron/monthly-charges:
 * `Authorization: Bearer $CRON_SECRET`.
 */
export function rejectUnauthorizedCron(request: Request): Response | null {
  return rejectUnauthorizedBearer(request, "CRON_SECRET");
}
