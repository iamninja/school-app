-- A myDATA expense document can have several lines: rent is sent as the
-- rent itself (E3_585_014) plus its 3.6% χαρτόσημο (E3_585_016), exactly
-- as the documents entered by hand in myAADE. Each line is
-- {"label": text, "e3_code": text, "amount": number}; `amount` on the row
-- stays the total, and the send action checks the lines add up to it.

alter table public.mydata_expense_documents
  add column lines jsonb not null default '[]'::jsonb,
  add constraint mydata_expense_documents_lines_array
    check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 10);
