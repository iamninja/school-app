-- Troubleshooting log for Viva Wallet: every call the app makes to Viva,
-- every webhook Viva sends, and every settle result - so a failed or odd
-- payment can be read from the family billing dialog without opening the
-- database. Same idea as mydata_submission_log.
--
-- Never stored: Authorization headers, the OAuth access token, the client
-- secret, the API key or the webhook verification key (those calls are
-- logged by status only). Viva returns only masked card numbers.
--
-- Written only by the server with the service-role client; a failed log
-- write is reported to Sentry and never breaks a payment.

create table public.viva_api_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  order_id uuid references public.viva_payment_orders (id) on delete set null,
  order_code text,
  -- text, not uuid: a malformed id from a webhook should still be logged.
  transaction_id text,
  kind text not null check (kind in (
    'token', 'create_order', 'retrieve_transaction', 'webhook_key',
    'webhook_received', 'settle'
  )),
  environment text check (environment in ('demo', 'live')),
  http_status integer,
  duration_ms integer,
  success boolean not null,
  error text,
  request_body jsonb,
  response_body jsonb,
  -- The raw body when it is not JSON.
  response_text text
);

create index viva_api_log_order_idx on public.viva_api_log (order_id, created_at);
create index viva_api_log_order_code_idx on public.viva_api_log (order_code);
create index viva_api_log_created_idx on public.viva_api_log (created_at desc);

alter table public.viva_api_log enable row level security;

-- Teachers read rows for their own families' orders, plus rows not (yet)
-- tied to an order (token calls, webhooks for unknown orders). Parents and
-- students get nothing. No write policy: only service_role writes.
create policy "Teachers view Viva API log"
  on public.viva_api_log
  for select
  using (
    public.is_teacher()
    and (
      order_id is null
      or exists (
        select 1
        from public.viva_payment_orders o
        join public.families f on f.id = o.family_id
        where o.id = viva_api_log.order_id
          and f.teacher_id = auth.uid()
      )
    )
  );

-- settle_viva_order now also says whether THIS call issued the receipt
-- (`issued`), so only that caller submits it to myDATA. Without it, the
-- webhook and the return page settling the same payment at the same moment
-- could both submit the receipt. The return type changes, so the function
-- is dropped and recreated; the body is otherwise unchanged.
drop function public.settle_viva_order(text, uuid, numeric);

create function public.settle_viva_order(
  p_order_code text, p_transaction_id uuid, p_amount numeric
)
returns table (status text, receipt_id uuid, transaction_id uuid, issued boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_order public.viva_payment_orders%rowtype;
  v_number integer;
  v_receipt_id uuid;
  v_items_total numeric(10, 2);
begin
  select * into v_order
  from public.viva_payment_orders o
  where o.order_code = p_order_code
  for update;

  if not found then
    raise exception 'Unknown Viva order %', p_order_code;
  end if;

  if v_order.status in ('paid', 'needs_review') then
    return query select v_order.status, v_order.receipt_id, v_order.viva_transaction_id, false;
    return;
  end if;

  if round(p_amount, 2) <> v_order.amount then
    update public.viva_payment_orders o
      set status = 'needs_review',
          viva_transaction_id = p_transaction_id,
          last_error = format('Paid %s but the order was for %s', p_amount, v_order.amount)
      where o.id = v_order.id;
    return query select 'needs_review'::text, null::uuid, p_transaction_id, false;
    return;
  end if;

  select coalesce(sum((item ->> 'amount')::numeric), 0) into v_items_total
  from jsonb_array_elements(v_order.line_items) item;

  if v_items_total <> v_order.amount then
    raise exception 'Order % line items (%) do not add up to its amount (%)',
      p_order_code, v_items_total, v_order.amount;
  end if;

  v_number := public.next_receipt_number('Α');

  insert into public.receipts
    (series, receipt_number, issue_date, recipient_name, family_id,
     total_amount, payment_method, notes, counts_toward_balance,
     covers_period_start, covers_period_end)
  values (
    'Α', v_number, (now() at time zone 'Europe/Athens')::date,
    v_order.recipient_name, v_order.family_id, v_order.amount,
    7, 'Πληρωμή online (Viva)', true,
    v_order.covers_period_start, v_order.covers_period_end
  )
  returning id into v_receipt_id;

  insert into public.receipt_line_items
    (receipt_id, student_id, description, amount, order_index)
  select v_receipt_id,
         nullif(item ->> 'student_id', '')::uuid,
         item ->> 'description',
         (item ->> 'amount')::numeric,
         (ord - 1)::integer
  from jsonb_array_elements(v_order.line_items) with ordinality as t(item, ord);

  update public.viva_payment_orders o
    set status = 'paid',
        viva_transaction_id = p_transaction_id,
        receipt_id = v_receipt_id,
        paid_at = now(),
        last_error = null
    where o.id = v_order.id;

  return query select 'paid'::text, v_receipt_id, p_transaction_id, true;
end;
$$;

revoke execute on function public.settle_viva_order(text, uuid, numeric) from public, anon, authenticated;
grant execute on function public.settle_viva_order(text, uuid, numeric) to service_role;
