-- Receipts are voided, never deleted (2026-12-05 audit).
--
-- Greek bookkeeping needs an unbroken numbering sequence: a receipt that was
-- issued in error keeps its series and number, stays visible marked
-- «Ακυρωμένη» with the date and reason, and stops counting toward the
-- family's balance. If it was filed with myDATA, the server cancels it there
-- first (CancelInvoice) and the cancellation's own MARK is kept next to the
-- original one.
--
-- The one exception is undoing the latest receipt of a series that never
-- left the app (no myDATA attempt, not emailed, not from an online payment):
-- undo_latest_receipt() deletes it and gives its number back, atomically, so
-- the sequence stays unbroken. Teachers otherwise lose DELETE on receipts.

-- 1. Void columns ------------------------------------------------------------

alter table public.receipts
  add column voided_at timestamptz,
  add column void_reason text,
  -- The MARK AADE gave the cancellation itself. mydata_mark keeps the
  -- original document's MARK.
  add column mydata_cancellation_mark text;

alter table public.receipts
  add constraint receipts_void_reason check (
    (voided_at is null) = (void_reason is null)
    and (void_reason is null or char_length(btrim(void_reason)) between 1 and 500)
  ),
  add constraint receipts_cancellation_mark_needs_void check (
    mydata_cancellation_mark is null or voided_at is not null
  );

-- 2. A voided receipt is final -------------------------------------------------

create or replace function public.receipts_voided_immutable()
returns trigger
language plpgsql
as $$
begin
  if old.voided_at is null then
    return new;
  end if;

  if new.voided_at is distinct from old.voided_at
     or new.void_reason is distinct from old.void_reason
     or new.mydata_cancellation_mark is distinct from old.mydata_cancellation_mark
     or new.total_amount is distinct from old.total_amount
     or new.counts_toward_balance is distinct from old.counts_toward_balance
     or new.mydata_status is distinct from old.mydata_status
     or new.mydata_mark is distinct from old.mydata_mark
     or new.mydata_uid is distinct from old.mydata_uid
     or new.mydata_environment is distinct from old.mydata_environment
     -- family_id may only go to null: that is the FK's ON DELETE SET NULL.
     or (new.family_id is distinct from old.family_id and new.family_id is not null) then
    raise exception 'A voided receipt cannot be changed';
  end if;

  return new;
end;
$$;

create trigger receipts_voided_immutable
  before update on public.receipts
  for each row execute function public.receipts_voided_immutable();

-- 3. Voiding unwinds the ledger -------------------------------------------------

-- Same outcome as the old delete: the credit goes (the family owes the
-- amount again), and for a multi-month receipt the charges of months that
-- have already started stay while future months and the discount go
-- (receipts_keep_started_charges + the ON DELETE CASCADE).
create or replace function public.receipts_void_unwind_ledger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.family_balance_transactions
    where receipt_id = new.id and type = 'receipt';

  update public.family_balance_transactions
    set covering_receipt_id = null
    where covering_receipt_id = new.id
      and type = 'monthly_charge'
      and period <= date_trunc('month', now() at time zone 'Europe/Athens')::date;

  delete from public.family_balance_transactions
    where covering_receipt_id = new.id;

  return null;
end;
$$;

create trigger receipts_void_unwind_ledger
  after update of voided_at on public.receipts
  for each row
  when (old.voided_at is null and new.voided_at is not null)
  execute function public.receipts_void_unwind_ledger();

-- Never (re-)credit a voided receipt. Otherwise unchanged from
-- 20260930185525_multi-month-receipts-cash-limit.sql.
create or replace function public.post_receipt_balance_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_id uuid;
begin
  select id into v_existing_id
  from public.family_balance_transactions
  where receipt_id = new.id and type = 'receipt';

  if new.family_id is not null and new.total_amount > 0
     and new.counts_toward_balance and new.voided_at is null then
    if v_existing_id is null then
      insert into public.family_balance_transactions
        (family_id, type, amount, description, receipt_id, payment_method, source)
      values (
        new.family_id, 'receipt', -new.total_amount,
        'Απόδειξη ' || new.series || new.receipt_number,
        new.id, new.payment_method, 'receipt'
      );
    else
      update public.family_balance_transactions
        set family_id = new.family_id,
            amount = -new.total_amount,
            payment_method = new.payment_method
        where id = v_existing_id;
    end if;
  elsif v_existing_id is not null then
    delete from public.family_balance_transactions where id = v_existing_id;
  end if;

  return null;
end;
$$;

-- 4. No direct DELETE for teachers --------------------------------------------

drop policy "Teachers manage receipts" on public.receipts;

create policy "Teachers view receipts" on public.receipts
  for select using (public.is_teacher());
create policy "Teachers issue receipts" on public.receipts
  for insert with check (public.is_teacher());
create policy "Teachers update receipts" on public.receipts
  for update using (public.is_teacher()) with check (public.is_teacher());

drop policy "Teachers manage receipt line items" on public.receipt_line_items;

create policy "Teachers view receipt line items" on public.receipt_line_items
  for select using (public.is_teacher());
create policy "Teachers add receipt line items" on public.receipt_line_items
  for insert with check (public.is_teacher());
create policy "Teachers update receipt line items" on public.receipt_line_items
  for update using (public.is_teacher()) with check (public.is_teacher());

-- 5. Undo the latest receipt ----------------------------------------------------

create or replace function public.undo_latest_receipt(p_receipt_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.receipts%rowtype;
  v_next integer;
begin
  if not public.is_teacher() then
    raise exception 'Not authorized to delete receipts' using errcode = '42501';
  end if;

  select * into v_receipt
  from public.receipts
  where id = p_receipt_id
  for update;

  if not found then
    raise exception 'Receipt not found';
  end if;

  -- Locked so a receipt being issued at the same moment can't take the
  -- number we are about to hand back (next_receipt_number upserts this row).
  select next_number into v_next
  from public.receipt_number_counters
  where series = v_receipt.series
  for update;

  if v_next is null or v_receipt.receipt_number <> v_next - 1 then
    raise exception 'Only the latest receipt of a series can be deleted. Void this one instead.';
  end if;
  if v_receipt.voided_at is not null then
    raise exception 'This receipt is already voided';
  end if;
  -- Not only 'submitted': a 'failed' attempt may still have reached AADE.
  if v_receipt.mydata_status <> 'not_submitted' or v_receipt.mydata_mark is not null then
    raise exception 'This receipt has been sent to myDATA. Void it instead.';
  end if;
  if v_receipt.emailed_at is not null then
    raise exception 'This receipt has been emailed. Void it instead.';
  end if;
  if exists (select 1 from public.viva_payment_orders o where o.receipt_id = v_receipt.id) then
    raise exception 'This receipt came from an online payment. Void it instead.';
  end if;

  delete from public.receipts where id = v_receipt.id;

  update public.receipt_number_counters
    set next_number = next_number - 1
    where series = v_receipt.series;
end;
$$;

revoke all on function public.undo_latest_receipt(uuid) from public, anon;
grant execute on function public.undo_latest_receipt(uuid) to authenticated, service_role;
