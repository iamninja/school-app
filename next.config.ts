import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  // Next.js logs every Server Function call WITH its arguments in `next dev`,
  // which printed secrets typed into the Business tab (myDATA keys) into the
  // terminal. Arguments here can be credentials, so never log them.
  logging: {
    serverFunctions: false,
  },
  // Dev only: lvh.me and localtest.me always resolve to 127.0.0.1. Viva's
  // demo will not accept "localhost" (or a port) as a payment source
  // domain, so the local payment source points at one of these with the
  // dev server on port 80 ("school-app-dev-port80" in .claude/launch.json).
  // *.trycloudflare.com: a Cloudflare quick tunnel (`cloudflared tunnel
  // --url http://localhost:80`) to test from a phone and receive webhooks.
  allowedDevOrigins: ["lvh.me", "localtest.me", "*.trycloudflare.com"],
  async headers() {
    return [
      {
        // The installable app's service worker (public/sw.js). Never cached,
        // so a new version is picked up on the next visit; served as
        // JavaScript with a strict same-origin policy, per the Next.js PWA
        // guide.
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  // Only uploads source maps when SENTRY_AUTH_TOKEN is set (Vercel prod
  // build) - a no-op locally, matching how the rest of this config has no
  // effect without env vars set.
  silent: true,
});
