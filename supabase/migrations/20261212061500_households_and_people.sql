-- S2.1 Household and people tables with fixed limits (documentation/dips/DIP-S2.1.md).
-- One-time DDL and seed data; no user input. Access policies come in S2.4: until then
-- row level security is on with no policies, so client roles see and change nothing.

-- 1. Internal schema and pgcrypto -------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
comment on schema private is 'Internal functions and tables; not exposed to client roles.';

create extension if not exists pgcrypto with schema extensions;

-- 2. Types --------------------------------------------------------------------------
create type public.person_role as enum ('parent', 'child', 'other_adult');
create type public.sign_in_type as enum ('email', 'username_pin', 'none');
create type public.person_status as enum ('active', 'removed', 'archived');
create type public.subscription_status as enum ('unpaid', 'active', 'lapsed', 'cancelled');

-- 3. Currencies (ISO 4217) ----------------------------------------------------------
create table public.currency (
  code char(3) primary key check (code ~ '^[A-Z]{3}$'),
  name text not null check (char_length(name) between 1 and 100),
  minor_units smallint not null check (minor_units between 0 and 4)
);
comment on table public.currency is 'ISO 4217 currencies a budget can use. Seed: List One published by SIX on 2026-09-17, without funds and without codes whose minor units are N.A.';

-- ISO 4217 List One, published 2026-09-17 (SIX). Funds and N.A. entries left out.
insert into public.currency (code, name, minor_units) values
  ('AED', 'UAE Dirham', 2),
  ('AFN', 'Afghani', 2),
  ('ALL', 'Lek', 2),
  ('AMD', 'Armenian Dram', 2),
  ('AOA', 'Kwanza', 2),
  ('ARS', 'Argentine Peso', 2),
  ('AUD', 'Australian Dollar', 2),
  ('AWG', 'Aruban Florin', 2),
  ('AZN', 'Azerbaijan Manat', 2),
  ('BAM', 'Convertible Mark', 2),
  ('BBD', 'Barbados Dollar', 2),
  ('BDT', 'Taka', 2),
  ('BHD', 'Bahraini Dinar', 3),
  ('BIF', 'Burundi Franc', 0),
  ('BMD', 'Bermudian Dollar', 2),
  ('BND', 'Brunei Dollar', 2),
  ('BOB', 'Boliviano', 2),
  ('BRL', 'Brazilian Real', 2),
  ('BSD', 'Bahamian Dollar', 2),
  ('BTN', 'Ngultrum', 2),
  ('BWP', 'Pula', 2),
  ('BYN', 'Belarusian Ruble', 2),
  ('BZD', 'Belize Dollar', 2),
  ('CAD', 'Canadian Dollar', 2),
  ('CDF', 'Congolese Franc', 2),
  ('CHF', 'Swiss Franc', 2),
  ('CLP', 'Chilean Peso', 0),
  ('CNY', 'Yuan Renminbi', 2),
  ('COP', 'Colombian Peso', 2),
  ('CRC', 'Costa Rican Colon', 2),
  ('CUP', 'Cuban Peso', 2),
  ('CVE', 'Cabo Verde Escudo', 2),
  ('CZK', 'Czech Koruna', 2),
  ('DJF', 'Djibouti Franc', 0),
  ('DKK', 'Danish Krone', 2),
  ('DOP', 'Dominican Peso', 2),
  ('DZD', 'Algerian Dinar', 2),
  ('EGP', 'Egyptian Pound', 2),
  ('ERN', 'Nakfa', 2),
  ('ETB', 'Ethiopian Birr', 2),
  ('EUR', 'Euro', 2),
  ('FJD', 'Fiji Dollar', 2),
  ('FKP', 'Falkland Islands Pound', 2),
  ('GBP', 'Pound Sterling', 2),
  ('GEL', 'Lari', 2),
  ('GHS', 'Ghana Cedi', 2),
  ('GIP', 'Gibraltar Pound', 2),
  ('GMD', 'Dalasi', 2),
  ('GNF', 'Guinean Franc', 0),
  ('GTQ', 'Quetzal', 2),
  ('GYD', 'Guyana Dollar', 2),
  ('HKD', 'Hong Kong Dollar', 2),
  ('HNL', 'Lempira', 2),
  ('HTG', 'Gourde', 2),
  ('HUF', 'Forint', 2),
  ('IDR', 'Rupiah', 2),
  ('ILS', 'New Israeli Sheqel', 2),
  ('INR', 'Indian Rupee', 2),
  ('IQD', 'Iraqi Dinar', 3),
  ('IRR', 'Iranian Rial', 2),
  ('ISK', 'Iceland Krona', 0),
  ('JMD', 'Jamaican Dollar', 2),
  ('JOD', 'Jordanian Dinar', 3),
  ('JPY', 'Yen', 0),
  ('KES', 'Kenyan Shilling', 2),
  ('KGS', 'Som', 2),
  ('KHR', 'Riel', 2),
  ('KMF', 'Comorian Franc', 0),
  ('KPW', 'North Korean Won', 2),
  ('KRW', 'Won', 0),
  ('KWD', 'Kuwaiti Dinar', 3),
  ('KYD', 'Cayman Islands Dollar', 2),
  ('KZT', 'Tenge', 2),
  ('LAK', 'Lao Kip', 2),
  ('LBP', 'Lebanese Pound', 2),
  ('LKR', 'Sri Lanka Rupee', 2),
  ('LRD', 'Liberian Dollar', 2),
  ('LSL', 'Loti', 2),
  ('LYD', 'Libyan Dinar', 3),
  ('MAD', 'Moroccan Dirham', 2),
  ('MDL', 'Moldovan Leu', 2),
  ('MGA', 'Malagasy Ariary', 2),
  ('MKD', 'Denar', 2),
  ('MMK', 'Kyat', 2),
  ('MNT', 'Tugrik', 2),
  ('MOP', 'Pataca', 2),
  ('MRU', 'Ouguiya', 2),
  ('MUR', 'Mauritius Rupee', 2),
  ('MVR', 'Rufiyaa', 2),
  ('MWK', 'Malawi Kwacha', 2),
  ('MXN', 'Mexican Peso', 2),
  ('MYR', 'Malaysian Ringgit', 2),
  ('MZN', 'Mozambique Metical', 2),
  ('NAD', 'Namibia Dollar', 2),
  ('NGN', 'Naira', 2),
  ('NIO', 'Cordoba Oro', 2),
  ('NOK', 'Norwegian Krone', 2),
  ('NPR', 'Nepalese Rupee', 2),
  ('NZD', 'New Zealand Dollar', 2),
  ('OMR', 'Rial Omani', 3),
  ('PAB', 'Balboa', 2),
  ('PEN', 'Sol', 2),
  ('PGK', 'Kina', 2),
  ('PHP', 'Philippine Peso', 2),
  ('PKR', 'Pakistan Rupee', 2),
  ('PLN', 'Zloty', 2),
  ('PYG', 'Guarani', 0),
  ('QAR', 'Qatari Rial', 2),
  ('RON', 'Romanian Leu', 2),
  ('RSD', 'Serbian Dinar', 2),
  ('RUB', 'Russian Ruble', 2),
  ('RWF', 'Rwanda Franc', 0),
  ('SAR', 'Saudi Riyal', 2),
  ('SBD', 'Solomon Islands Dollar', 2),
  ('SCR', 'Seychelles Rupee', 2),
  ('SDG', 'Sudanese Pound', 2),
  ('SEK', 'Swedish Krona', 2),
  ('SGD', 'Singapore Dollar', 2),
  ('SHP', 'Saint Helena Pound', 2),
  ('SLE', 'Leone', 2),
  ('SOS', 'Somali Shilling', 2),
  ('SRD', 'Surinam Dollar', 2),
  ('SSP', 'South Sudanese Pound', 2),
  ('STN', 'Dobra', 2),
  ('SVC', 'El Salvador Colon', 2),
  ('SYP', 'Syrian Pound', 2),
  ('SZL', 'Lilangeni', 2),
  ('THB', 'Baht', 2),
  ('TJS', 'Somoni', 2),
  ('TMT', 'Turkmenistan New Manat', 2),
  ('TND', 'Tunisian Dinar', 3),
  ('TOP', 'Pa’anga', 2),
  ('TRY', 'Turkish Lira', 2),
  ('TTD', 'Trinidad and Tobago Dollar', 2),
  ('TWD', 'New Taiwan Dollar', 2),
  ('TZS', 'Tanzanian Shilling', 2),
  ('UAH', 'Hryvnia', 2),
  ('UGX', 'Uganda Shilling', 0),
  ('USD', 'US Dollar', 2),
  ('UYU', 'Peso Uruguayo', 2),
  ('UZS', 'Uzbekistan Sum', 2),
  ('VED', 'Bolívar Soberano', 2),
  ('VES', 'Bolívar Soberano', 2),
  ('VND', 'Dong', 0),
  ('VUV', 'Vatu', 0),
  ('WST', 'Tala', 2),
  ('XAF', 'CFA Franc BEAC', 0),
  ('XCD', 'East Caribbean Dollar', 2),
  ('XCG', 'Caribbean Guilder', 2),
  ('XOF', 'CFA Franc BCEAO', 0),
  ('XPF', 'CFP Franc', 0),
  ('YER', 'Yemeni Rial', 2),
  ('ZAR', 'Rand', 2),
  ('ZMW', 'Zambian Kwacha', 2),
  ('ZWG', 'Zimbabwe Gold', 2);

-- 4. Households -----------------------------------------------------------------------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null
    constraint households_name_length check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1),
  owner_person_id uuid not null,
  time_zone text not null,
  parent_visibility boolean not null default true,
  subscription_status public.subscription_status not null default 'unpaid',
  login_code char(6) not null
    constraint households_login_code_key unique
    constraint households_login_code_format check (login_code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  created_at timestamptz not null default now()
);
comment on table public.households is 'A family: the tenant. Exactly one owner, who is always an active Parent (owner_must_be_active_parent).';
comment on column public.households.owner_person_id is 'The account owner. Must be an active, not deleted Parent of this household; checked at commit.';
comment on column public.households.login_code is 'Six characters for child sign-in, generated by the database; client values are replaced.';

-- 5. People -------------------------------------------------------------------------------
create table public.people (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  auth_user_id uuid unique references auth.users (id),
  display_name text not null
    constraint people_display_name_length check (char_length(display_name) between 1 and 60 and char_length(btrim(display_name)) >= 1),
  role public.person_role not null,
  birth_date date,
  sign_in_type public.sign_in_type not null,
  username text
    constraint people_username_format check (username is null or username ~ '^[a-z0-9_]{3,20}$'),
  first_signed_in_at timestamptz,
  status public.person_status not null default 'active',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint people_birth_date_only_for_children check ((role = 'child') = (birth_date is not null)),
  constraint people_household_id_id_key unique (household_id, id)
);
create unique index people_household_username_key on public.people (household_id, lower(username))
  where username is not null;
create index people_household_id_idx on public.people (household_id);
comment on table public.people is 'Members of a household. At most 5 active (status active, not deleted) per household (limit_reached).';
comment on column public.people.first_signed_in_at is 'Set once, by the trigger on auth.users, at the first sign-in.';

-- 6. One owner, in the same household ----------------------------------------------------
alter table public.households
  add constraint households_owner_in_household foreign key (id, owner_person_id)
  references public.people (household_id, id) deferrable initially deferred;

-- 7. Functions and triggers ---------------------------------------------------------------

-- 5 active people per household. Locks the household row so parallel changes are
-- checked one after the other (ATD §3.4).
create function private.check_people_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_active integer;
begin
  if tg_op = 'UPDATE' and new.household_id is distinct from old.household_id then
    raise exception 'household_change_not_allowed' using errcode = 'P0001';
  end if;

  if new.status = 'active' and new.deleted_at is null
     and (tg_op = 'INSERT' or not (old.status = 'active' and old.deleted_at is null)) then
    perform 1 from public.households where id = new.household_id for update;
    select count(*) into v_active
      from public.people
      where household_id = new.household_id
        and status = 'active'
        and deleted_at is null
        and id <> new.id;
    if v_active >= 5 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'people', hint = 'All 5 places are used';
    end if;
  end if;

  return new;
end $$;
comment on function private.check_people_limit() is 'Raises limit_reached (detail people) past 5 active people; household_change_not_allowed when a person would move.';

create trigger people_limit
  before insert or update of status, deleted_at, household_id on public.people
  for each row execute function private.check_people_limit();

-- The owner is an active, not deleted Parent of the household. Checked at commit.
create function private.check_household_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_owner uuid;
begin
  if tg_table_name = 'households' then
    v_household := new.id;
  else
    v_household := old.household_id;
  end if;

  select owner_person_id into v_owner
    from public.households
    where id = v_household
    for update;
  if not found then
    return null; -- the household itself was deleted
  end if;

  if not exists (
    select 1 from public.people
    where id = v_owner
      and household_id = v_household
      and role = 'parent'
      and status = 'active'
      and deleted_at is null
  ) then
    raise exception 'owner_must_be_active_parent' using errcode = 'P0001';
  end if;

  return null;
end $$;
comment on function private.check_household_owner() is 'Raises owner_must_be_active_parent; runs at commit (deferred constraint triggers).';

create constraint trigger households_owner_rule
  after insert or update of owner_person_id on public.households
  deferrable initially deferred
  for each row execute function private.check_household_owner();

create constraint trigger people_owner_rule
  after update of role, status, deleted_at or delete on public.people
  deferrable initially deferred
  for each row execute function private.check_household_owner();

-- Login code: always generated here, never chosen by a client.
create function private.set_login_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; -- 31 characters
  v_bytes bytea;
  v_code text;
  v_byte integer;
  v_i integer;
begin
  for v_try in 1..20 loop
    v_code := '';
    while char_length(v_code) < 6 loop
      v_bytes := extensions.gen_random_bytes(16);
      v_i := 0;
      while v_i < 16 and char_length(v_code) < 6 loop
        v_byte := get_byte(v_bytes, v_i);
        if v_byte < 248 then -- 8 x 31: keeps every character equally likely
          v_code := v_code || substr(v_alphabet, (v_byte % 31) + 1, 1);
        end if;
        v_i := v_i + 1;
      end loop;
    end loop;
    if not exists (select 1 from public.households where login_code = v_code) then
      new.login_code := v_code;
      return new;
    end if;
  end loop;
  raise exception 'login_code_unavailable' using errcode = 'P0001';
end $$;
comment on function private.set_login_code() is 'Fills households.login_code; raises login_code_unavailable after 20 tries. The unique constraint is the final guard.';

create trigger households_login_code
  before insert on public.households
  for each row execute function private.set_login_code();

-- Time zone must be one Postgres knows (IANA names).
create function private.check_time_zone() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'invalid_time_zone' using errcode = 'P0001';
  end if;
  return new;
end $$;
comment on function private.check_time_zone() is 'Raises invalid_time_zone.';

create trigger households_time_zone
  before insert or update of time_zone on public.households
  for each row execute function private.check_time_zone();

-- First sign-in: Supabase Auth updates last_sign_in_at; the first time, copy it.
create function private.set_first_signed_in_at() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.people
    set first_signed_in_at = new.last_sign_in_at
    where auth_user_id = new.id
      and first_signed_in_at is null;
  return new;
end $$;
comment on function private.set_first_signed_in_at() is 'Sets people.first_signed_in_at once, on the first sign-in.';

create trigger on_auth_user_signed_in
  after update of last_sign_in_at on auth.users
  for each row when (new.last_sign_in_at is not null)
  execute function private.set_first_signed_in_at();

revoke all on function private.check_people_limit() from public, anon, authenticated;
revoke all on function private.check_household_owner() from public, anon, authenticated;
revoke all on function private.set_login_code() from public, anon, authenticated;
revoke all on function private.check_time_zone() from public, anon, authenticated;
revoke all on function private.set_first_signed_in_at() from public, anon, authenticated;

-- 8. Closed until S2.4 adds policies ---------------------------------------------------
alter table public.currency enable row level security;
alter table public.households enable row level security;
alter table public.people enable row level security;
