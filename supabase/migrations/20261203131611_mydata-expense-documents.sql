-- Recurring expenses the business transmits to myDATA itself, as the
-- recipient: rent (16.1), κοινόχρηστα (13.3) and the owner's e-ΕΦΚΑ
-- contributions (14.5). Nobody else reports these (A.1138 art. 4 par. 4
-- β/ε), and an expense missing from myDATA isn't deductible.
--
-- recurring_expenses is the setup (one row per kind, seeded below);
-- mydata_expense_documents holds one row per month (and per extra payment
-- in a month, seq 2+). A month with no row is "missing"; skipping a month
-- (κοινόχρηστα aren't always monthly) is a row with status 'skipped'.
--
-- Same ownership shape as expenses/receipts: no teacher_id, one business.

create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  kind text not null unique check (kind in ('rent', 'common_charges', 'efka')),
  label text not null,
  invoice_type text not null,
  expense_category text not null,
  e3_code text not null,
  counterpart_afm text check (counterpart_afm is null or counterpart_afm ~ '^\d{9}$'),
  counterpart_name text,
  default_amount numeric(10, 2) check (default_amount is null or default_amount > 0),
  -- First month tracked. The business started in August 2026.
  starts_on date not null default '2026-08-01'
    check (extract(day from starts_on) = 1),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.recurring_expenses enable row level security;

create policy "Teachers manage recurring expenses" on public.recurring_expenses
  using (public.is_teacher())
  with check (public.is_teacher());

insert into public.recurring_expenses (kind, label, invoice_type, expense_category, e3_code) values
  ('rent', 'Ενοίκιο', '16.1', 'category2_5', 'E3_585_014'),
  ('common_charges', 'Κοινόχρηστα', '13.3', 'category2_5', 'E3_585_016'),
  ('efka', 'Εισφορές e-ΕΦΚΑ', '14.5', 'category2_5', 'E3_585_007');

create table public.mydata_expense_documents (
  id uuid primary key default gen_random_uuid(),
  recurring_expense_id uuid not null references public.recurring_expenses (id) on delete restrict,
  -- The month this payment belongs to (always the 1st).
  period date not null check (extract(day from period) = 1),
  -- 1 for the month's payment, 2+ for an extra payment in the same month
  -- (aa becomes YYYYMMNN).
  seq smallint not null default 1 check (seq between 1 and 99),
  status text not null default 'draft'
    check (status in ('draft', 'skipped', 'sent', 'failed', 'cancelled')),
  amount numeric(10, 2) check (amount is null or amount > 0),
  -- The bank transaction date; becomes the document's issueDate.
  payment_date date,
  -- Proof of payment stays outside the database (e.g. Google Drive):
  -- only a bank reference and a link are kept here.
  proof_reference text check (proof_reference is null or char_length(proof_reference) <= 200),
  proof_url text check (proof_url is null or (proof_url ~ '^https://' and char_length(proof_url) <= 1000)),
  notes text check (notes is null or char_length(notes) <= 500),
  series text,
  aa text,
  mark text,
  uid text,
  environment text check (environment in ('sandbox', 'production')),
  error text,
  request_xml text,
  raw_response text,
  cancellation_mark text,
  submitted_at timestamptz,
  -- True when the row came from RequestTransmittedDocs (a document entered
  -- by hand in myAADE), not from a send by Modus.
  imported boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recurring_expense_id, period, seq),
  constraint mydata_expense_documents_sent_has_mark
    check (status not in ('sent', 'cancelled') or mark is not null)
);

alter table public.mydata_expense_documents enable row level security;

create policy "Teachers manage mydata expense documents" on public.mydata_expense_documents
  using (public.is_teacher())
  with check (public.is_teacher());

-- One row per MARK, so importing the same documents twice can't duplicate.
create unique index mydata_expense_documents_mark_key
  on public.mydata_expense_documents (mark) where mark is not null;

create index mydata_expense_documents_period_idx
  on public.mydata_expense_documents (period desc);

-- The submission log now records expense sends too: exactly one of
-- receipt_id / expense_document_id is set.
alter table public.mydata_submission_log
  alter column receipt_id drop not null,
  add column expense_document_id uuid
    references public.mydata_expense_documents (id) on delete cascade,
  add constraint mydata_submission_log_one_subject
    check (num_nonnulls(receipt_id, expense_document_id) = 1);

alter table public.mydata_submission_log
  drop constraint mydata_submission_log_kind_check,
  add constraint mydata_submission_log_kind_check
    check (kind in ('submit', 'verify', 'cancel'));

create index mydata_submission_log_expense_document_id_idx
  on public.mydata_submission_log (expense_document_id, attempted_at desc)
  where expense_document_id is not null;
