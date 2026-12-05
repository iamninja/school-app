-- Retention for public.viva_api_log (audit 2026-12-05). The table is a
-- troubleshooting log, not a record we must keep - receipts and
-- viva_payment_orders are - and /api/viva/webhook is a public URL, so
-- without a limit it only ever grows.
--
--   * Rows tied to no order (token calls, webhooks for unknown or forged
--     orders) go after 30 days.
--   * Rows tied to an order go after 400 days: long enough to read the
--     history of a payment a parent questions, or a card dispute, a year on.
--
-- Runs daily at 02:15 UTC, outside lesson hours and after the 01:00 backup.
-- Re-running these statements replaces the job instead of duplicating it.

select cron.unschedule(jobid)
  from cron.job
  where jobname = 'modus-viva-log-retention';

select cron.schedule(
  'modus-viva-log-retention',
  '15 2 * * *',
  $$
    delete from public.viva_api_log
    where (order_id is null and created_at < now() - interval '30 days')
       or created_at < now() - interval '400 days'
  $$
);
