import type { ErrorEvent } from "@sentry/nextjs";
import { redactKnownSecrets } from "@/lib/secret-registry";

// Substring match (case-insensitive) against object keys - deliberately
// broad (e.g. "name" also catches "className", "familyName") since a
// false-positive redaction is fine, a leaked child's name/email/phone
// isn't. Defense-in-depth: this app doesn't currently attach PII to
// Sentry events on purpose (dataCollection all off, no Sentry.setUser
// calls), this just makes sure a future `captureException(err, { extra })`
// call can't accidentally leak one through.
//
// Credential-shaped keys are matched by category rather than by naming
// each provider's header (aade-user-id, Viva Wallet, Piraeus, ...) - a
// hand-maintained per-provider list always lags the next integration.
const DENYLIST_SUBSTRINGS = [
  "email",
  "phone",
  "name",
  "address",
  "afm",
  "tax",
  "vat",
  "postal",
  "street",
  "city",
  "doy",
  "secret",
  "key",
  "token",
  "credential",
  "subscription",
  "authorization",
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scrubValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }
  if (isPlainObject(value)) {
    return scrubObject(value);
  }
  return value;
}

function scrubObject(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (DENYLIST_SUBSTRINGS.some((needle) => lowerKey.includes(needle))) {
      result[key] = "[redacted]";
    } else {
      result[key] = scrubValue(value);
    }
  }
  return result;
}

/** Scrubs known-PII field names out of a Sentry event before it's sent. */
export function scrubPii(event: ErrorEvent): ErrorEvent {
  if (event.extra) {
    event.extra = scrubObject(event.extra);
  }
  if (event.contexts) {
    event.contexts = scrubObject(event.contexts) as ErrorEvent["contexts"];
  }
  if (event.request) {
    // Dropped wholesale, never key-scrubbed. A captured request body is a
    // raw string, and a server action's body is a positional array with no
    // key names to match against - so DENYLIST_SUBSTRINGS can't help here.
    // Bodies carry passwords and API credentials; nothing in this app has
    // ever been debugged from one.
    delete event.request.data;
    // Same reasoning: the cookie header carries the Supabase auth token
    // (session takeover). v10 sent headers even under sendDefaultPii:
    // false (a deny-list default, not false); v11's dataCollection turns
    // them off, but clearing request.cookies alone would miss it if that
    // ever regressed.
    delete event.request.headers;
    if (event.request.cookies) {
      event.request.cookies = {};
    }
  }
  if (event.breadcrumbs) {
    // beforeBreadcrumb only sees breadcrumbs added after init, so the
    // event-level pass is what actually guarantees coverage.
    event.breadcrumbs = event.breadcrumbs.map((breadcrumb) =>
      breadcrumb.data
        ? { ...breadcrumb, data: scrubObject(breadcrumb.data) }
        : breadcrumb,
    );
  }
  if (event.user) {
    event.user = undefined;
  }

  // Last line of defence: if a decrypted credential was interpolated into
  // an error message or breadcrumb anywhere, redact it by value. Key-name
  // matching can't catch that case, and "never interpolate a secret into
  // an Error" is otherwise a rule with nothing enforcing it.
  return redactSecretsByValue(event);
}

function redactSecretsByValue(event: ErrorEvent): ErrorEvent {
  if (event.exception?.values) {
    for (const exceptionValue of event.exception.values) {
      if (exceptionValue.value) {
        exceptionValue.value = redactKnownSecrets(exceptionValue.value);
      }
    }
  }
  if (event.message) {
    event.message = redactKnownSecrets(event.message);
  }
  if (event.breadcrumbs) {
    for (const breadcrumb of event.breadcrumbs) {
      if (breadcrumb.message) {
        breadcrumb.message = redactKnownSecrets(breadcrumb.message);
      }
    }
  }
  return event;
}
