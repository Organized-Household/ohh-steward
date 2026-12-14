-- S4.6 Owner 18+ attestation at registration (DIP-S4.6, OC-9).
-- The owner ticks "I'm 18 or older…" on the sign-up page; register_household now refuses without
-- a known wording version and saves the attestation in the same transaction as the household.
-- The record lives in the private schema: no app or browser can read or change it (B-2 (a)).
-- No birth date, name, email or address is stored.

-- The exact words shown for each version, so the record says what was agreed to.
create table private.age_attestation_wordings (
  version text primary key,
  wording text not null constraint age_attestation_wordings_wording_length check (char_length(wording) between 1 and 500)
);
comment on table private.age_attestation_wordings is
  'The words of each 18+ statement shown at registration, by version (DIP-S4.6). Server only.';

insert into private.age_attestation_wordings (version, wording)
  values ('age-18-v1', 'I''m 18 or older, and I''m the adult setting up this household.');

create table private.age_attestations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade
    constraint age_attestations_one_per_household unique,
  -- Cleared, not deleted, when the owner later deletes their own account after a hand-off (S3.4).
  person_id uuid references public.people (id) on delete set null,
  wording_version text not null references private.age_attestation_wordings (version),
  attested_at timestamptz not null default now()
);
comment on table private.age_attestations is
  'The owner''s 18+ statement made when the household was registered: who, when and which wording (DIP-S4.6). Server only; no personal details.';

alter table private.age_attestation_wordings enable row level security;
alter table private.age_attestations enable row level security;
revoke all on table private.age_attestation_wordings from public, anon, authenticated;
revoke all on table private.age_attestations from public, anon, authenticated;

-- register_household gains the wording version (its arguments change, so drop and re-create).
drop function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text);

create function public.register_household(
  p_auth_user_id uuid,
  p_first_name text,
  p_last_name text,
  p_plan public.plan_kind,
  p_billing_period public.billing_period,
  p_time_zone text,
  p_age_wording_version text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_zone text := btrim(coalesce(p_time_zone, ''));
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  -- No 18+ statement, no household (S4.6 AC2). Checked before anything is written.
  if p_age_wording_version is null
     or not exists (select 1 from private.age_attestation_wordings where version = p_age_wording_version) then
    raise exception 'age_not_confirmed' using errcode = '22023';
  end if;
  if p_auth_user_id is null or p_plan is null or p_billing_period is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_first) not between 1 and 60 or char_length(v_last) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users where id = p_auth_user_id) then
    raise exception 'unknown_user' using errcode = '22023';
  end if;
  -- One household per sign-in (DIP-S4.2 R-2).
  if exists (select 1 from public.people where auth_user_id = p_auth_user_id) then
    raise exception 'already_registered' using errcode = 'P0001';
  end if;
  -- A zone the database doesn't know falls back to Toronto rather than blocking sign-up (DIP-S4.2 R-4).
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    v_zone := 'America/Toronto';
  end if;

  insert into public.households (id, name, owner_person_id, time_zone, plan, billing_period)
    values (v_household, v_last, v_owner, v_zone, p_plan, p_billing_period);
  insert into public.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_auth_user_id, v_first, 'parent', 'email');
  insert into private.age_attestations (household_id, person_id, wording_version)
    values (v_household, v_owner, p_age_wording_version);
  return v_household;
end $$;
comment on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text) is
  'Server only (service_role). Makes an unpaid household named for the last name, with the signed-up user as its owner Parent named by the first name, on the chosen plan and billing period, and records the owner''s 18+ statement. Refuses age_not_confirmed without a known wording version, and already_registered when the user already belongs to a household; an unknown time zone becomes America/Toronto (DIP-S4.2, DIP-S4.6).';

revoke all on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text)
  from public, anon, authenticated;
grant execute on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text)
  to service_role;
