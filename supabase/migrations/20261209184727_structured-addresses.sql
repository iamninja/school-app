-- Structured addresses: street, number, postal code (ΤΚ) and city as
-- separate columns instead of one free-text address.
--
-- families
--   * The old free text moves to address_legacy. It is NOT split here: a
--     regex guess in a migration that also runs on production would be
--     lossy and silent. The app pre-fills the four fields from it (see
--     parseGreekAddress in lib/address.ts) for the teacher to check, and
--     saving clears address_legacy.
--   * families.address stays, as a generated column: the formatted
--     structured address ("Ερμού 12, 105 63 Αθήνα"), or the legacy text
--     until the family is updated. Everything that only reads it (receipts,
--     online payments, billing) keeps working unchanged.
--   * An address is all-or-nothing: street, ΤΚ and city together (the
--     number is optional - some village addresses have none), so the
--     generated text is always complete enough for a receipt (ΠΟΛ.1002).
--
-- receipts.recipient_address / viva_payment_orders.recipient_address stay
-- text: they are what was printed on (or will be printed on) a legal
-- document, and issued receipts are never rewritten.
--
-- business_profile: `address` keeps meaning the street; the number gets its
-- own column. Not backfilled - the Business tab pre-fills it for the owner.

alter table public.families rename column address to address_legacy;
alter table public.families
  rename constraint families_address_length to families_address_legacy_length;

alter table public.families
  add column address_street text
    constraint families_address_street_length
      check (address_street is null or char_length(btrim(address_street)) between 1 and 120),
  add column address_number text
    constraint families_address_number_length
      check (address_number is null or char_length(btrim(address_number)) between 1 and 15),
  add column address_postal_code text
    constraint families_address_postal_code_format
      check (address_postal_code is null or address_postal_code ~ '^[0-9]{5}$'),
  add column address_city text
    constraint families_address_city_length
      check (address_city is null or char_length(btrim(address_city)) between 1 and 60);

alter table public.families
  add constraint families_address_complete check (
    (address_street is null and address_number is null
      and address_postal_code is null and address_city is null)
    or (address_street is not null and address_postal_code is not null
      and address_city is not null)
  ),
  -- A structured address replaces the legacy text; never both.
  add constraint families_address_one_form check (
    address_legacy is null or address_street is null
  );

-- Keep in step with formatAddress() in lib/address.ts. Only immutable
-- operators (|| and substr; concat_ws is merely stable).
alter table public.families
  add column address text generated always as (
    case
      when address_street is not null then
        address_street
        || coalesce(' ' || address_number, '')
        || ', ' || substr(address_postal_code, 1, 3) || ' ' || substr(address_postal_code, 4, 2)
        || ' ' || address_city
      else address_legacy
    end
  ) stored;

comment on column public.families.address is
  'Generated: the formatted structured address, or address_legacy until the family is updated. Printed on receipts (ΠΟΛ.1002).';
comment on column public.families.address_legacy is
  'Free-text address from before structured addresses; cleared when the structured columns are set.';

alter table public.business_profile
  add column street_number text
    constraint business_profile_street_number_length
      check (street_number is null or char_length(btrim(street_number)) between 1 and 15);
