-- Audit 2026-12-05: a push subscription's endpoint is a URL the server
-- POSTs to on every send. Students and parents could insert rows directly
-- through the API with any https endpoint, which let them aim those
-- requests anywhere (blind SSRF from Vercel) or stall every class-wide
-- notice and cron run with a host that never answers.
--
-- 1. Devices are only ever stored by the server (lib/push/subscriptions.ts,
--    service role, after parseSubscription), so users lose direct INSERT.
--    They keep reading and removing their own devices.
-- 2. The endpoint must be one of the browsers' push services, mirroring
--    isPushServiceEndpoint() in lib/push/subscriptions.ts. Every existing
--    row in dev and production matched when this was written.

drop policy if exists "Users add own push subscriptions" on public.push_subscriptions;

alter table public.push_subscriptions
  add constraint push_subscriptions_endpoint_push_service check (
    endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
  );
