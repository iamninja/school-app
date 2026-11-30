-- Viva Wallet online payments (Smart Checkout).
--
-- A family pays on Viva's hosted page; once the app has verified the
-- transaction with Viva's API it settles the order, which issues an
-- ordinary receipt (payment method 7, card / e-POS). The existing receipt
-- triggers then do all the ledger work: post_receipt_balance_row credits the
-- balance and, for a prepayment, post_receipt_coverage posts the covered
-- months. No new balance logic lives here.
--
-- Writes happen only from the server with the service-role client (after
-- the server action has authorized the parent / teacher / link token), so
-- the RLS below is read-only for everyone else.

-- 1. Payment orders ---------------------------------------------------------

create table public.viva_payment_orders (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete restrict,
  -- Viva order codes are 16 digits - beyond JavaScript's safe integer range,
  -- so they are text end to end.
  order_code text unique,
  amount numeric(10, 2) not null check (amount > 0),
  kind text not null check (kind in ('balance', 'prepay', 'custom')),
  via text not null check (via in ('portal', 'link')),
  environment text not null check (environment in ('demo', 'live')),

  -- Receipt snapshot, frozen when the order is created, so settling needs
  -- nothing but Viva's verified transaction. line_items is an array of
  -- {student_id, description, amount}; its amounts must sum to `amount`.
  recipient_name text not null,
  line_items jsonb not null check (jsonb_typeof(line_items) = 'array'),
  covers_period_start date,
  covers_period_end date,

  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'expired', 'needs_review')),
  viva_transaction_id uuid unique,
  receipt_id uuid unique references public.receipts (id) on delete set null,
  last_error text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,

  constraint viva_payment_orders_covers_range check (
    (covers_period_start is null) = (covers_period_end is null)
    and (covers_period_start is null or covers_period_end >= covers_period_start)
  ),
  constraint viva_payment_orders_prepay_covers check (
    (kind = 'prepay') = (covers_period_start is not null)
  )
);

create index viva_payment_orders_family_idx
  on public.viva_payment_orders (family_id, created_at desc);

alter table public.viva_payment_orders enable row level security;

-- Teachers read their own families' orders (same tenant shape as the
-- ledger). No write policy for anyone: only service_role writes.
create policy "Teachers view own family payment orders"
  on public.viva_payment_orders
  for select
  using ((exists (
      select 1 from public.families f
      where f.id = viva_payment_orders.family_id
        and f.teacher_id = auth.uid())) and public.is_teacher());

create policy "Parents view own family payment orders"
  on public.viva_payment_orders
  for select
  using (public.is_parent_of_family(family_id));

-- 2. Shareable payment links ------------------------------------------------

-- A separate table, not a column on families: every families column is
-- parent-visible (see 20260825164925_family-balance-ledger.sql), and the
-- link token is the teacher's to hand out and revoke. Regenerating the
-- token revokes the old link.
create table public.family_payment_links (
  family_id uuid primary key references public.families (id) on delete cascade,
  token text not null unique check (length(token) >= 32),
  created_at timestamptz not null default now()
);

alter table public.family_payment_links enable row level security;

create policy "Teachers manage own family payment links"
  on public.family_payment_links
  using ((exists (
      select 1 from public.families f
      where f.id = family_payment_links.family_id
        and f.teacher_id = auth.uid())) and public.is_teacher())
  with check ((exists (
      select 1 from public.families f
      where f.id = family_payment_links.family_id
        and f.teacher_id = auth.uid())) and public.is_teacher());

-- 3. Prepay cap -------------------------------------------------------------

-- How many months a family can prepay: the run of billable months that
-- directly follows its last posted monthly charge (or the current month),
-- stopping at the first non-billable month. So prepaying never reaches
-- past the end of the current school year, and outside the school year
-- (e.g. paid through May, now July) it is 0. The starting point matches
-- preview_family_prepayment, which picks the actual months.
create or replace function public.remaining_billable_months(p_family_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_start_month smallint;
  v_duration smallint;
  v_cursor date;
  v_count integer := 0;
begin
  if not (public.is_teacher() or auth.uid() is null) then
    raise exception 'Not authorized';
  end if;

  select coalesce(f.billing_start_month, coalesce(bp.school_year_start_month, 9)),
         coalesce(f.billing_duration_months, coalesce(bp.school_year_duration_months, 9))
    into v_start_month, v_duration
  from public.families f
  left join public.business_profile bp on bp.id = 1
  where f.id = p_family_id;

  if not found then
    return 0;
  end if;

  select coalesce(max(t.period), date_trunc('month', now() at time zone 'Europe/Athens')::date)
    into v_cursor
  from public.family_balance_transactions t
  where t.family_id = p_family_id and t.type = 'monthly_charge';

  for i in 1..12 loop
    v_cursor := (v_cursor + interval '1 month')::date;
    exit when not public.is_billable_month(
      extract(month from v_cursor)::smallint, v_start_month, v_duration);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.remaining_billable_months(uuid) from public, anon, authenticated;
grant execute on function public.remaining_billable_months(uuid) to service_role;

-- 4. Settling an order ------------------------------------------------------

-- Called by the server only after Viva's Retrieve Transaction API confirmed
-- the payment. Idempotent: the webhook and the return page may both call it
-- for the same payment, and the row lock means exactly one receipt is
-- issued. An amount that differs from the order is parked as needs_review
-- for the teacher instead of guessing.
create or replace function public.settle_viva_order(
  p_order_code text, p_transaction_id uuid, p_amount numeric
)
returns table (status text, receipt_id uuid, transaction_id uuid)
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
    return query select v_order.status, v_order.receipt_id, v_order.viva_transaction_id;
    return;
  end if;

  if round(p_amount, 2) <> v_order.amount then
    update public.viva_payment_orders o
      set status = 'needs_review',
          viva_transaction_id = p_transaction_id,
          last_error = format('Paid %s but the order was for %s', p_amount, v_order.amount)
      where o.id = v_order.id;
    return query select 'needs_review'::text, null::uuid, p_transaction_id;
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

  return query select 'paid'::text, v_receipt_id, p_transaction_id;
end;
$$;

revoke execute on function public.settle_viva_order(text, uuid, numeric) from public, anon, authenticated;
grant execute on function public.settle_viva_order(text, uuid, numeric) to service_role;
