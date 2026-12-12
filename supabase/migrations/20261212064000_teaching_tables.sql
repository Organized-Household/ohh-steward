-- S2.3 Allowance, daily limit, purchase request and notice tables
-- (documentation/dips/DIP-S2.3.md). One-time DDL; no user input. Access policies come
-- in S2.4: until then row level security is on with no policies.

-- 1. Types --------------------------------------------------------------------------
create type public.allowance_frequency as enum ('weekly', 'every_two_weeks', 'monthly');
create type public.allowance_entry_status as enum ('expected', 'received');
create type public.purchase_request_status as enum ('pending', 'approved', 'declined', 'cancelled');
create type public.notice_kind as enum ('visibility_changed');
create type public.transaction_source as enum ('manual', 'allowance', 'request', 'system');
create type public.approval_status as enum ('not_needed', 'not_approved', 'approved');

-- 2. Age in the household's time zone (DIP-S2.3 D-4; S2.4 reuses it) -------------------
create function private.is_minor(p_person_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.role = 'child'
       and p.birth_date is not null
       and (p.birth_date + interval '18 years')::date > (now() at time zone h.time_zone)::date
    from public.people p
    join public.households h on h.id = p.household_id
    where p.id = p_person_id
  ), false)
$$;
comment on function private.is_minor(uuid) is 'True when the person is a child and today, in the household time zone, is before their 18th birthday. False for anyone else or an unknown id.';

-- 3. Allowance schedules --------------------------------------------------------------
create table public.allowance_schedules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  child_person_id uuid not null,
  amount numeric(12,2) not null
    constraint allowance_schedules_amount_range check (amount > 0 and amount <= 10000),
  frequency public.allowance_frequency not null,
  day smallint not null,
  start_date date not null,
  destination_record_id uuid not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint allowance_schedules_day_range check (
    (frequency = 'monthly' and day between 1 and 31)
    or (frequency <> 'monthly' and day between 1 and 7)),
  constraint allowance_schedules_budget_in_household foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint allowance_schedules_child_in_household foreign key (household_id, child_person_id)
    references public.people (household_id, id) on delete cascade,
  constraint allowance_schedules_record_in_budget foreign key (budget_id, destination_record_id)
    references public.balance_records (budget_id, id),
  constraint allowance_schedules_budget_id_id_key unique (budget_id, id)
);
comment on table public.allowance_schedules is 'A child''s allowance. day is the ISO weekday (1 Monday to 7 Sunday) for weekly and every_two_weeks, the day of the month (1 to 31) for monthly. Entries are created by S7.6.';
create index allowance_schedules_child_person_id_idx on public.allowance_schedules (child_person_id);
create index allowance_schedules_destination_record_id_idx on public.allowance_schedules (destination_record_id);

-- 4. Allowance entries ---------------------------------------------------------------
create table public.allowance_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  schedule_id uuid not null,
  due_date date not null,
  status public.allowance_entry_status not null default 'expected',
  received_transaction_id uuid,
  received_by uuid,
  created_at timestamptz not null default now(),
  constraint allowance_entries_budget_in_household foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint allowance_entries_schedule_in_budget foreign key (budget_id, schedule_id)
    references public.allowance_schedules (budget_id, id) on delete cascade,
  constraint allowance_entries_received_by foreign key (household_id, received_by)
    references public.people (household_id, id) on delete set null (received_by),
  constraint allowance_entries_schedule_due_date_key unique (schedule_id, due_date),
  constraint allowance_entries_received_state check ((status = 'received') = (received_transaction_id is not null))
);
comment on table public.allowance_entries is 'One entry per schedule and due date. An expected entry is not a transaction and counts in no balance; received links the income transaction.';
create index allowance_entries_received_transaction_id_idx on public.allowance_entries (received_transaction_id);
create index allowance_entries_budget_id_idx on public.allowance_entries (budget_id);

-- 5. Daily limits --------------------------------------------------------------------
create table public.daily_limits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  child_person_id uuid not null,
  amount numeric(12,2) not null
    constraint daily_limits_amount_range check (amount > 0 and amount <= 10000),
  created_at timestamptz not null default now(),
  constraint daily_limits_child_person_id_key unique (child_person_id),
  constraint daily_limits_child_in_household foreign key (household_id, child_person_id)
    references public.people (household_id, id) on delete cascade
);
comment on table public.daily_limits is 'At most one daily spending limit per child, saved only while the child is under 18. It stops applying at 18.';

-- 6. Purchase requests ---------------------------------------------------------------
create table public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  child_person_id uuid not null,
  amount numeric(12,2) not null
    constraint purchase_requests_amount_range check (amount > 0 and amount <= 1000000),
  description text not null
    constraint purchase_requests_description_length check (char_length(description) between 1 and 200 and char_length(btrim(description)) >= 1),
  category_id uuid,
  balance_record_id uuid not null,
  reason text
    constraint purchase_requests_reason_length check (reason is null or (char_length(reason) between 1 and 200 and char_length(btrim(reason)) >= 1)),
  status public.purchase_request_status not null default 'pending',
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint purchase_requests_decided_state check (
    (status = 'pending') = (decided_at is null) and (status <> 'pending' or decided_by is null)),
  constraint purchase_requests_budget_in_household foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint purchase_requests_child_in_household foreign key (household_id, child_person_id)
    references public.people (household_id, id) on delete cascade,
  constraint purchase_requests_record_in_budget foreign key (budget_id, balance_record_id)
    references public.balance_records (budget_id, id),
  constraint purchase_requests_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id),
  constraint purchase_requests_decided_by foreign key (household_id, decided_by)
    references public.people (household_id, id) on delete set null (decided_by),
  constraint purchase_requests_budget_id_id_key unique (budget_id, id)
);
comment on table public.purchase_requests is 'A child''s ask to buy. The account defaults to the child''s main spending account. Status changes are made by S7.4 and S7.5 functions.';
create index purchase_requests_budget_status_idx on public.purchase_requests (budget_id, status);
create index purchase_requests_child_person_id_idx on public.purchase_requests (child_person_id);
create index purchase_requests_balance_record_id_idx on public.purchase_requests (balance_record_id);
create index purchase_requests_category_id_idx on public.purchase_requests (category_id);
create index purchase_requests_household_id_idx on public.purchase_requests (household_id);

-- 7. Notices -------------------------------------------------------------------------
create table public.notices (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  recipient_person_id uuid not null,
  kind public.notice_kind not null,
  payload jsonb not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notices_recipient_in_household foreign key (household_id, recipient_person_id)
    references public.people (household_id, id) on delete cascade,
  constraint notices_visibility_payload check (
    kind <> 'visibility_changed'
    or (jsonb_typeof(payload) = 'object'
        and coalesce(jsonb_typeof(payload -> 'old'), '') = 'boolean'
        and coalesce(jsonb_typeof(payload -> 'new'), '') = 'boolean'
        and coalesce(jsonb_typeof(payload -> 'changed_by'), '') in ('string', 'null')
        and (payload - array['changed_by', 'old', 'new']) = '{}'::jsonb))
);
comment on table public.notices is 'In-app notices for one person. visibility_changed: payload {changed_by, old, new}; created_at is when.';
create index notices_recipient_created_at_idx on public.notices (recipient_person_id, created_at);

-- 8. Transactions: source, approval and request link (DIP-S2.3 D-7) -------------------
alter table public.transactions
  add column source public.transaction_source not null default 'manual',
  add column approval_status public.approval_status not null default 'not_needed',
  add column purchase_request_id uuid,
  add constraint transactions_budget_id_id_key unique (budget_id, id),
  add constraint transactions_source_rules check (
    (source = 'request') = (purchase_request_id is not null)
    and (source <> 'request' or direction = 'expense')
    and (source <> 'allowance' or direction = 'income')),
  add constraint transactions_request_in_budget foreign key (budget_id, purchase_request_id)
    references public.purchase_requests (budget_id, id);
comment on column public.transactions.approval_status is 'Set by the database, never by the client: approved for a request expense, not_approved when a child''s own expense goes over the daily limit, otherwise not_needed.';
create unique index transactions_one_per_request on public.transactions (purchase_request_id)
  where purchase_request_id is not null;

alter table public.allowance_entries
  add constraint allowance_entries_transaction_in_budget foreign key (budget_id, received_transaction_id)
    references public.transactions (budget_id, id);

-- 9. Functions and triggers ----------------------------------------------------------
create function private.require_child_budget(p_household_id uuid, p_budget_id uuid, p_child_person_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform 1
    from public.budgets b
    join public.people p on p.id = b.owner_person_id and p.household_id = b.household_id
    where b.id = p_budget_id
      and b.household_id = p_household_id
      and b.kind = 'personal'
      and b.owner_person_id = p_child_person_id
      and p.role = 'child';
  if not found then
    raise exception 'child_budget_required' using errcode = 'P0001';
  end if;
end $$;
comment on function private.require_child_budget(uuid, uuid, uuid) is 'Raises child_budget_required unless the budget is the personal budget of that child (DIP-S2.3 D-1).';

create function private.check_allowance_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_child_budget(new.household_id, new.budget_id, new.child_person_id);
  return new;
end $$;

create trigger allowance_schedules_child_budget
  before insert or update of household_id, budget_id, child_person_id on public.allowance_schedules
  for each row execute function private.check_allowance_schedule();

create function private.check_daily_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_minor(new.child_person_id) then
    raise exception 'minor_required' using errcode = 'P0001';
  end if;
  return new;
end $$;
comment on function private.check_daily_limit() is 'Raises minor_required unless the person is a child under 18 (DIP-S2.3 D-5).';

create trigger daily_limits_minor
  before insert or update on public.daily_limits
  for each row execute function private.check_daily_limit();

create function private.check_purchase_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_child_budget(new.household_id, new.budget_id, new.child_person_id);

  if tg_op = 'INSERT' and not private.is_minor(new.child_person_id) then
    raise exception 'minor_required' using errcode = 'P0001';
  end if;

  if new.balance_record_id is null then
    select br.id into new.balance_record_id
      from public.balance_records br
      where br.budget_id = new.budget_id
        and br.is_main_spending
        and br.archived_at is null
        and br.deleted_at is null;
    if new.balance_record_id is null then
      raise exception 'account_required' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
comment on function private.check_purchase_request() is 'Child''s own budget; under 18 on insert (minor_required); default account is the main spending account (account_required when none) (DIP-S2.3 D-6).';

create trigger purchase_requests_rules
  before insert or update of household_id, budget_id, child_person_id, balance_record_id on public.purchase_requests
  for each row execute function private.check_purchase_request();

-- Runs before transactions_people (trigger names sort that way).
create function private.set_transaction_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  v_limit numeric(12,2);
  v_today date;
  v_day date;
  v_spent numeric;
  v_check boolean;
begin
  if tg_op = 'UPDATE' then
    if new.source is distinct from old.source
       or new.purchase_request_id is distinct from old.purchase_request_id then
      raise exception 'source_change_not_allowed' using errcode = 'P0001';
    end if;
    new.approval_status := old.approval_status;
    v_check := old.approval_status = 'not_needed'
      and ((new.amount, new.direction, new.occurred_on) is distinct from (old.amount, old.direction, old.occurred_on)
           or (old.deleted_at is not null and new.deleted_at is null));
  else
    if new.source = 'system' and coalesce(current_setting('role', true), '') <> 'service_role' then
      raise exception 'system_source_not_allowed' using errcode = 'P0001';
    end if;
    if new.source = 'request' then
      perform 1 from public.purchase_requests r
        where r.id = new.purchase_request_id
          and r.budget_id = new.budget_id
          and r.status = 'approved';
      if not found then
        raise exception 'request_not_approved' using errcode = 'P0001';
      end if;
      new.approval_status := 'approved';
      return new;
    end if;
    new.approval_status := 'not_needed';
    v_check := true;
  end if;

  -- Daily limit (DIP-S2.3 D-8): the child's own live manual expense.
  if not v_check or new.source <> 'manual' or new.direction <> 'expense' or new.deleted_at is not null then
    return new;
  end if;

  select b.owner_person_id into v_owner
    from public.budgets b
    where b.id = new.budget_id and b.kind = 'personal';
  if v_owner is null
     or v_owner is distinct from private.current_person_id(new.household_id)
     or not private.is_minor(v_owner) then
    return new;
  end if;

  select l.amount into v_limit
    from public.daily_limits l
    where l.child_person_id = v_owner
    for update;
  if v_limit is null then
    return new;
  end if;

  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = new.household_id;
  v_day := least(new.occurred_on, v_today);

  select coalesce(sum(t.amount), 0) into v_spent
    from public.transactions t
    where t.budget_id = new.budget_id
      and t.direction = 'expense'
      and t.deleted_at is null
      and t.id <> new.id
      and (case when v_day = v_today then t.occurred_on >= v_today else t.occurred_on = v_day end);

  if v_spent + new.amount > v_limit then
    new.approval_status := 'not_approved';
  end if;
  return new;
end $$;
comment on function private.set_transaction_approval() is 'Sets approval_status (never from the client), checks source rules and the daily limit (DIP-S2.3 D-7, D-8, D-9).';

create trigger transactions_approval
  before insert or update on public.transactions
  for each row execute function private.set_transaction_approval();

-- Replaces S2.2's function to add the named system path (DIP-S2.3 D-9); everything else unchanged.
create or replace function private.set_transaction_people() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid := private.current_person_id(new.household_id);
begin
  if v_person is null then
    if not (new.source = 'system' and coalesce(current_setting('role', true), '') = 'service_role') then
      raise exception 'person_required' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := v_person;
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := v_person;
  new.updated_at := now();
  return new;
end $$;
comment on function private.set_transaction_people() is 'Sets created_by, updated_by and their times from the signed-in person; raises person_required when there is none, except a system row written by the service role (DIP-S2.2 D-8, DIP-S2.3 D-9).';

create function private.notify_visibility_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.current_person_id(new.id);
begin
  insert into public.notices (household_id, recipient_person_id, kind, payload)
  select new.id, p.id, 'visibility_changed',
         jsonb_build_object('changed_by', v_actor, 'old', old.parent_visibility, 'new', new.parent_visibility)
    from public.people p
    where p.household_id = new.id
      and p.role = 'parent'
      and p.status = 'active'
      and p.deleted_at is null
      and p.id is distinct from v_actor;
  return null;
end $$;
comment on function private.notify_visibility_change() is 'Writes one visibility_changed notice for every other active parent (DIP-S2.3 D-10).';

create trigger households_visibility_notice
  after update of parent_visibility on public.households
  for each row
  when (old.parent_visibility is distinct from new.parent_visibility)
  execute function private.notify_visibility_change();

revoke all on function private.is_minor(uuid) from public, anon, authenticated;
revoke all on function private.require_child_budget(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.check_allowance_schedule() from public, anon, authenticated;
revoke all on function private.check_daily_limit() from public, anon, authenticated;
revoke all on function private.check_purchase_request() from public, anon, authenticated;
revoke all on function private.set_transaction_approval() from public, anon, authenticated;
revoke all on function private.set_transaction_people() from public, anon, authenticated;
revoke all on function private.notify_visibility_change() from public, anon, authenticated;

-- 10. Row level security: on, no policies until S2.4 ------------------------------------------
alter table public.allowance_schedules enable row level security;
alter table public.allowance_entries enable row level security;
alter table public.daily_limits enable row level security;
alter table public.purchase_requests enable row level security;
alter table public.notices enable row level security;
