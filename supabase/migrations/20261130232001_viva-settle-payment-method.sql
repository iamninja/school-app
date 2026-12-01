-- settle_viva_order takes the receipt's AADE payment method instead of
-- always writing 7 (card / e-POS). The app derives it from Viva's verified
-- transaction: card and wallet payments are 7, IRIS is 8 (Viva's
-- transactionTypeId 60). A method with no clear AADE code is never settled
-- automatically - the app parks it as needs_review instead.
--
-- The old 3-argument version is dropped, so a caller that still omits the
-- method fails loudly instead of filing the wrong code.
drop function public.settle_viva_order(text, uuid, numeric);

create function public.settle_viva_order(
  p_order_code text, p_transaction_id uuid, p_amount numeric, p_payment_method integer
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
  -- Only the electronic methods Viva can produce; never cash (3), which
  -- would also trip the receipt's cash limit.
  if p_payment_method is null or p_payment_method not in (7, 8) then
    raise exception 'Unsupported payment method % for an online payment', p_payment_method;
  end if;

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
    p_payment_method,
    case p_payment_method when 8 then 'Πληρωμή online με IRIS (Viva)' else 'Πληρωμή online (Viva)' end,
    true, v_order.covers_period_start, v_order.covers_period_end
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

revoke execute on function public.settle_viva_order(text, uuid, numeric, integer) from public, anon, authenticated;
grant execute on function public.settle_viva_order(text, uuid, numeric, integer) to service_role;
