import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: vi.fn() }));

import { isPushServiceEndpoint, parseSubscription } from "@/lib/push/subscriptions";

const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

describe("push subscription endpoints", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc123",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QGm1abc",
    "https://wns2-ln2p.notify.windows.com/w/?token=abc",
  ])("accepts the browsers' push services: %s", (endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(true);
    expect(parseSubscription({ endpoint, keys }).endpoint).toBe(endpoint);
  });

  it.each([
    "https://evil.example/fcm/send/abc",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evilpush.apple.com.example/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pass@fcm.googleapis.com/x",
    "http://fcm.googleapis.com/x",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/x",
    "not a url",
  ])("refuses any other address: %s", (endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(false);
    expect(() => parseSubscription({ endpoint, keys })).toThrow();
  });
});
