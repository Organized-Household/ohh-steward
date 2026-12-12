-- S2.2 Budgets, periods, categories, accounts, goals and transactions tables
-- (documentation/dips/DIP-S2.2.md). One-time DDL; no user input. Access policies come
-- in S2.4: until then row level security is on with no policies.

-- 1. Types --------------------------------------------------------------------------
create type public.budget_kind as enum ('personal', 'household');
create type public.balance_record_kind as enum ('account', 'savings', 'goal');
create type public.transaction_direction as enum ('expense', 'income');

-- 2. Budgets ------------------------------------------------------------------------
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  kind public.budget_kind not null,
  owner_person_id uuid,
  name text not null,
  currency char(3) not null default 'CAD' references public.currency (code),
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint budgets_name_length
    check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1),
  constraint budgets_kind_owner check ((kind = 'personal') = (owner_person_id is not null)),
  constraint budgets_owner_in_household foreign key (household_id, owner_person_id)
    references public.people (household_id, id) on delete cascade,
  constraint budgets_household_id_id_key unique (household_id, id),
  constraint budgets_id_currency_key unique (id, currency)
);
comment on table public.budgets is 'One personal budget per person and one household budget per household, created by the database. At most 6 live (not archived, not deleted) budgets per household.';
comment on column public.budgets.currency is 'The budget''s one currency. Starts as CAD (PSDD A9); can change only while the budget has no balance records.';

create unique index budgets_one_personal_per_person
  on public.budgets (owner_person_id) where kind = 'personal';
create unique index budgets_one_household_budget
  on public.budgets (household_id) where kind = 'household';

-- 3. Categories (one list per household) ----------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint categories_name_length
    check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1),
  constraint categories_household_id_id_key unique (household_id, id)
);
comment on table public.categories is 'The household''s category list, shared by every budget. Deleting sets deleted_at; past transactions keep the label.';

-- 4. Periods (monthly) ----------------------------------------------------------------
create table public.periods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  start_date date not null,
  end_date date not null,
  constraint periods_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint periods_budget_start_key unique (budget_id, start_date),
  constraint periods_household_id_id_key unique (household_id, id),
  constraint periods_monthly check (
    extract(day from start_date) = 1
    and end_date = (start_date + interval '1 month' - interval '1 day')::date
  )
);
comment on table public.periods is 'Monthly budget periods. Creating them and copying planned amounts forward is S6.5.';

-- 5. Planned amounts per category and period ----------------------------------------------
create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  period_id uuid not null,
  category_id uuid not null,
  planned_amount numeric(12, 2) not null,
  constraint budget_lines_planned_amount_range check (planned_amount >= 0 and planned_amount <= 1000000),
  constraint budget_lines_period foreign key (household_id, period_id)
    references public.periods (household_id, id) on delete cascade,
  constraint budget_lines_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id),
  constraint budget_lines_period_category_key unique (period_id, category_id)
);
create index budget_lines_category_id_idx on public.budget_lines (category_id);

-- 6. Balance records (account, savings, savings goal) ---------------------------------------
create table public.balance_records (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  kind public.balance_record_kind not null,
  name text not null,
  currency char(3) not null,
  opening_balance numeric(12, 2) not null default 0,
  target_amount numeric(12, 2),
  target_date date,
  is_main_spending boolean not null default false,
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint balance_records_name_length
    check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1),
  constraint balance_records_opening_balance_range check (opening_balance >= 0 and opening_balance <= 1000000),
  constraint balance_records_target_amount_range check (target_amount > 0 and target_amount <= 1000000),
  constraint balance_records_goal_target
    check ((kind = 'goal') = (target_amount is not null) and (target_date is null or kind = 'goal')),
  constraint balance_records_main_is_account check (not is_main_spending or kind = 'account'),
  constraint balance_records_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint balance_records_budget_currency foreign key (budget_id, currency)
    references public.budgets (id, currency) on update restrict on delete cascade,
  constraint balance_records_budget_id_id_key unique (budget_id, id)
);
comment on table public.balance_records is 'Accounts, savings and savings goals inside one budget, in the budget''s currency. Current balance: view balance_record_totals.';

create unique index balance_records_one_main_spending
  on public.balance_records (budget_id)
  where is_main_spending and archived_at is null and deleted_at is null;

-- 7. Transactions -------------------------------------------------------------------------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  balance_record_id uuid not null,
  category_id uuid,
  direction public.transaction_direction not null default 'expense',
  amount numeric(12, 2) not null,
  description text not null,
  occurred_on date not null,
  occurred_at_time time,
  store text,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint transactions_amount_range check (amount > 0 and amount <= 1000000),
  constraint transactions_description_length
    check (char_length(description) between 1 and 200 and char_length(btrim(description)) >= 1),
  constraint transactions_store_length
    check (store is null or (char_length(store) between 1 and 200 and char_length(btrim(store)) >= 1)),
  constraint transactions_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint transactions_record_in_budget foreign key (budget_id, balance_record_id)
    references public.balance_records (budget_id, id) on delete cascade,
  constraint transactions_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id),
  constraint transactions_created_by foreign key (household_id, created_by)
    references public.people (household_id, id) on delete set null (created_by),
  constraint transactions_updated_by foreign key (household_id, updated_by)
    references public.people (household_id, id) on delete set null (updated_by)
);
comment on table public.transactions is 'Money in or out of one balance record. created_by and updated_by are set from the caller by trigger; deleting sets deleted_at.';
comment on column public.transactions.created_by is 'Set by trigger from the signed-in person; empty only after that person''s account is deleted.';

create index transactions_budget_occurred_on_idx on public.transactions (budget_id, occurred_on);
create index transactions_balance_record_id_idx on public.transactions (balance_record_id);
create index transactions_category_id_idx on public.transactions (category_id);
create index transactions_household_id_idx on public.transactions (household_id);

-- 8. Functions and triggers -----------------------------------------------------------------

-- The caller's active person in a household, from Supabase Auth. Null when none.
create function private.current_person_id(p_household_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id
  from public.people p
  where p.auth_user_id = auth.uid()
    and p.household_id = p_household_id
    and p.status = 'active'
    and p.deleted_at is null
$$;
comment on function private.current_person_id(uuid) is 'The signed-in caller''s active person in the household, or null. S2.4 builds current_person() on it.';

-- A new person gets their personal budget; archived from the start if not active.
create function private.create_personal_budget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.budgets (household_id, kind, owner_person_id, name, archived_at)
  values (
    new.household_id, 'personal', new.id, new.display_name,
    case when new.status = 'active' and new.deleted_at is null then null else now() end
  );
  return null;
end $$;
comment on function private.create_personal_budget() is 'Creates exactly one personal budget for each new person (S2.2 AC1).';

create trigger people_personal_budget
  after insert on public.people
  for each row execute function private.create_personal_budget();

-- A new household gets its household budget.
create function private.create_household_budget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.budgets (household_id, kind, name) values (new.id, 'household', 'Household');
  return null;
end $$;
comment on function private.create_household_budget() is 'Creates exactly one household budget for each new household (S2.2 AC1).';

create trigger households_household_budget
  after insert on public.households
  for each row execute function private.create_household_budget();

-- A personal budget is archived while its person is not active, and comes back with them.
create function private.follow_person_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_was_active boolean := old.status = 'active' and old.deleted_at is null;
  v_is_active boolean := new.status = 'active' and new.deleted_at is null;
begin
  if v_was_active and not v_is_active then
    update public.budgets set archived_at = now()
      where owner_person_id = new.id and kind = 'personal' and archived_at is null;
  elsif v_is_active and not v_was_active then
    update public.budgets set archived_at = null
      where owner_person_id = new.id and kind = 'personal' and archived_at is not null;
  end if;
  return null;
end $$;
comment on function private.follow_person_status() is 'Keeps the 5-person and 6-budget limits in step (DIP-S2.2 D-3).';

create trigger people_budget_follows_status
  after update of status, deleted_at on public.people
  for each row execute function private.follow_person_status();

-- Fixed fields and the 6-budget limit. Locks the household row like the people limit.
create function private.check_budget_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_live integer;
begin
  if tg_op = 'UPDATE' and (
       new.household_id is distinct from old.household_id
       or new.kind is distinct from old.kind
       or new.owner_person_id is distinct from old.owner_person_id
     ) then
    raise exception 'budget_change_not_allowed' using errcode = 'P0001';
  end if;

  if new.archived_at is null and new.deleted_at is null
     and (tg_op = 'INSERT' or not (old.archived_at is null and old.deleted_at is null)) then
    perform 1 from public.households where id = new.household_id for update;
    select count(*) into v_live
      from public.budgets
      where household_id = new.household_id
        and archived_at is null
        and deleted_at is null
        and id <> new.id;
    if v_live >= 6 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'budgets', hint = 'All 6 budgets are used';
    end if;
  end if;

  return new;
end $$;
comment on function private.check_budget_rules() is 'Raises limit_reached (detail budgets) past 6 live budgets; budget_change_not_allowed when household, kind or owner would change.';

create trigger budgets_rules
  before insert or update on public.budgets
  for each row execute function private.check_budget_rules();

-- A budget goes only with its person or its household.
create function private.guard_budget_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.households where id = old.household_id)
     and (old.owner_person_id is null
          or exists (select 1 from public.people where id = old.owner_person_id)) then
    raise exception 'budget_delete_not_allowed' using errcode = 'P0001';
  end if;
  return old;
end $$;
comment on function private.guard_budget_delete() is 'Refuses deleting a budget on its own; cascades from its person or household pass.';

create trigger budgets_delete_guard
  before delete on public.budgets
  for each row execute function private.guard_budget_delete();

-- "Added by" and "changed by" come from the caller, never from the client.
create function private.set_transaction_people() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid := private.current_person_id(new.household_id);
begin
  if v_person is null then
    raise exception 'person_required' using errcode = 'P0001';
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
comment on function private.set_transaction_people() is 'Sets created_by, updated_by and their times from the signed-in person; raises person_required when there is none (DIP-S2.2 D-8).';

create trigger transactions_people
  before insert or update on public.transactions
  for each row execute function private.set_transaction_people();

revoke all on function private.current_person_id(uuid) from public, anon, authenticated;
revoke all on function private.create_personal_budget() from public, anon, authenticated;
revoke all on function private.create_household_budget() from public, anon, authenticated;
revoke all on function private.follow_person_status() from public, anon, authenticated;
revoke all on function private.check_budget_rules() from public, anon, authenticated;
revoke all on function private.guard_budget_delete() from public, anon, authenticated;
revoke all on function private.set_transaction_people() from public, anon, authenticated;

-- 9. Current balance per record (runs with the caller's rights) ---------------------------------
create view public.balance_record_totals with (security_invoker = true) as
select
  br.id as balance_record_id,
  br.household_id,
  br.budget_id,
  br.opening_balance,
  br.opening_balance + coalesce(
    sum(case t.direction when 'income' then t.amount else -t.amount end)
      filter (where t.id is not null and t.deleted_at is null),
    0
  ) as current_balance
from public.balance_records br
left join public.transactions t on t.balance_record_id = br.id
group by br.id;
comment on view public.balance_record_totals is 'Opening and current balance (opening + income - expense, deleted transactions left out) for each balance record.';

-- 10. Row level security: on, no policies until S2.4 -------------------------------------------
alter table public.budgets enable row level security;
alter table public.categories enable row level security;
alter table public.periods enable row level security;
alter table public.budget_lines enable row level security;
alter table public.balance_records enable row level security;
alter table public.transactions enable row level security;
