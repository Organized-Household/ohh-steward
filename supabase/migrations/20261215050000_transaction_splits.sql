-- S11.6 Split transactions (documentation/dips/DIP-S11.6.md). One spending entry split across
-- 2 to 10 categories. The entry keeps its amount, account and date; while it is split its own
-- category_id is null and each part carries a category and an amount. The parts always add up
-- to the entry (checked at commit), only someone who can edit the budget writes them, and
-- category totals count the parts instead of the entry.

-- 1. The table (D-1) ---------------------------------------------------------------------------
-- The parts' foreign key names the entry's household and budget, so a part can't point at an
-- entry in another budget and the access rules can read budget_id without a join.
create unique index transactions_household_budget_id_key
  on public.transactions (household_id, budget_id, id);

create table public.transaction_splits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  transaction_id uuid not null,
  category_id uuid not null,
  amount numeric(12, 2) not null,
  position smallint not null,
  created_at timestamptz not null default now(),
  constraint transaction_splits_amount_range check (amount > 0 and amount <= 1000000),
  constraint transaction_splits_position_range check (position between 1 and 10),
  constraint transaction_splits_entry foreign key (household_id, budget_id, transaction_id)
    references public.transactions (household_id, budget_id, id) on delete cascade,
  constraint transaction_splits_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id),
  constraint transaction_splits_category_once unique (transaction_id, category_id),
  constraint transaction_splits_position_once unique (transaction_id, position)
);
create index transaction_splits_budget_id_idx on public.transaction_splits (budget_id);
create index transaction_splits_category_id_idx on public.transaction_splits (category_id);
comment on table public.transaction_splits is 'S11.6: the parts of a split spending entry, 2 to 10, each in its own category, adding up to the entry''s amount (checked at commit). While an entry has parts its own category_id is null. Totals by category count the parts; balances count the entry once.';

-- 2. A part's category is live when it is added (build note 1) -------------------------------
-- Categories belong to the household and are shared by all its budgets. The foreign key keeps a
-- part in its own household; this refuses a category that was deleted before the save.
create function private.check_split_category() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.categories c
    where c.id = new.category_id and c.household_id = new.household_id and c.deleted_at is null
  ) then
    raise exception 'category_gone' using errcode = '23503';
  end if;
  return new;
end $$;
comment on function private.check_split_category() is 'Refuses a part whose category is not a live category of the entry''s household (DIP-S11.6 build note 1).';

create trigger transaction_splits_category_live
  before insert or update of category_id on public.transaction_splits
  for each row execute function private.check_split_category();

-- 3. The parts add up (D-2; AC1) -------------------------------------------------------------
-- Runs at commit for every entry whose parts, amount, category, direction or goal-move link
-- changed. An entry with no parts is not split and passes (build note 3).
create function private.check_split_entry(p_transaction_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_parts integer;
  v_total numeric;
  v_entry record;
begin
  select count(*), coalesce(sum(s.amount), 0) into v_parts, v_total
  from public.transaction_splits s
  where s.transaction_id = p_transaction_id;
  if v_parts = 0 then
    return;
  end if;
  select t.amount, t.category_id, t.direction, t.transfer_id into v_entry
  from public.transactions t
  where t.id = p_transaction_id;
  if not found then
    return;  -- the entry itself is gone; its parts go with it
  end if;
  if v_parts < 2 or v_parts > 10
     or v_total <> v_entry.amount
     or v_entry.category_id is not null
     or v_entry.direction <> 'expense'
     or v_entry.transfer_id is not null then
    raise exception 'split_mismatch' using errcode = '23514';
  end if;
end $$;
comment on function private.check_split_entry(uuid) is 'Raises split_mismatch (23514) unless a split entry has 2 to 10 parts adding up to its amount, no category of its own, and is spending that is not a goal move (DIP-S11.6 D-2).';

create function private.check_split_parts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_split_entry(coalesce(new.transaction_id, old.transaction_id));
  if tg_op = 'UPDATE' and new.transaction_id <> old.transaction_id then
    perform private.check_split_entry(old.transaction_id);
  end if;
  return null;
end $$;

create function private.check_split_transaction() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_split_entry(new.id);
  return null;
end $$;

create constraint trigger transaction_splits_add_up
  after insert or update or delete on public.transaction_splits
  deferrable initially deferred
  for each row execute function private.check_split_parts();

create constraint trigger transactions_split_add_up
  after update of amount, category_id, direction, transfer_id on public.transactions
  deferrable initially deferred
  for each row execute function private.check_split_transaction();

-- 4. Access rules (D-4; AC3; build note 6) ---------------------------------------------------
alter table public.transaction_splits enable row level security;

create policy transaction_splits_read on public.transaction_splits for select to authenticated
  using (private.can_view_budget(budget_id));
create policy transaction_splits_insert on public.transaction_splits for insert to authenticated
  with check (private.can_edit_budget(budget_id));
create policy transaction_splits_delete on public.transaction_splits for delete to authenticated
  using (private.can_edit_budget(budget_id));

revoke all on table public.transaction_splits from anon, authenticated;
grant select on table public.transaction_splits to anon;
grant select on table public.transaction_splits to authenticated;
grant insert (household_id, budget_id, transaction_id, category_id, amount, position), delete
  on table public.transaction_splits to authenticated;

revoke all on function private.check_split_category() from public, anon, authenticated;
revoke all on function private.check_split_entry(uuid) from public, anon, authenticated;
revoke all on function private.check_split_parts() from public, anon, authenticated;
revoke all on function private.check_split_transaction() from public, anon, authenticated;

-- 5. History (D-6; build note 7) -------------------------------------------------------------
-- A parent's change in a child's budget is recorded for parts too: entry, category, amount and
-- position only, never text.
create or replace function private.audit_record(p_table text, p_row jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_row is null then null
    when p_table = 'transactions' then jsonb_build_object(
      'balance_record_id', p_row -> 'balance_record_id', 'category_id', p_row -> 'category_id',
      'direction', p_row -> 'direction', 'amount', p_row -> 'amount', 'occurred_on', p_row -> 'occurred_on',
      'occurred_at_time', p_row -> 'occurred_at_time', 'source', p_row -> 'source',
      'approval_status', p_row -> 'approval_status', 'purchase_request_id', p_row -> 'purchase_request_id',
      'deleted_at', p_row -> 'deleted_at')
    when p_table = 'balance_records' then jsonb_build_object(
      'kind', p_row -> 'kind', 'name', p_row -> 'name', 'opening_balance', p_row -> 'opening_balance',
      'target_amount', p_row -> 'target_amount', 'target_date', p_row -> 'target_date',
      'is_main_spending', p_row -> 'is_main_spending', 'archived_at', p_row -> 'archived_at',
      'deleted_at', p_row -> 'deleted_at')
    when p_table = 'budget_lines' then jsonb_build_object(
      'period_id', p_row -> 'period_id', 'category_id', p_row -> 'category_id',
      'planned_amount', p_row -> 'planned_amount')
    when p_table = 'allowance_schedules' then jsonb_build_object(
      'child_person_id', p_row -> 'child_person_id', 'amount', p_row -> 'amount',
      'frequency', p_row -> 'frequency', 'day', p_row -> 'day', 'start_date', p_row -> 'start_date',
      'destination_record_id', p_row -> 'destination_record_id', 'active', p_row -> 'active')
    when p_table = 'transaction_splits' then jsonb_build_object(
      'transaction_id', p_row -> 'transaction_id', 'category_id', p_row -> 'category_id',
      'amount', p_row -> 'amount', 'position', p_row -> 'position')
  end
$$;

alter table public.audit_events
  drop constraint audit_events_table_name,
  add constraint audit_events_table_name check (table_name in (
    'households', 'people', 'purchase_requests', 'transactions', 'balance_records', 'budget_lines',
    'allowance_schedules', 'transaction_splits'));

create trigger transaction_splits_audit
  after insert or update or delete on public.transaction_splits
  for each row execute function private.audit_child_budget_edit();

-- 6. Saving a split, or turning it back into one category, in one step (D-3) -----------------
-- Runs with the caller's rights: the table rules decide who may write. A wrong shape is 22023;
-- a refused write is 42501.
create function public.save_split_entry(
  p_balance_record_id uuid,
  p_amount numeric,
  p_description text,
  p_occurred_on date,
  p_direction public.transaction_direction,
  p_parts jsonb,
  p_entry_id uuid default null,
  p_budget_id uuid default null,
  p_category_id uuid default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_count integer;
  v_part jsonb;
  v_position integer := 0;
  v_id uuid;
  v_household uuid;
  v_budget uuid;
  v_amount numeric;
  v_category uuid;
begin
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then
    raise exception 'invalid_parts' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_parts);
  if v_count = 1 or v_count > 10 then
    raise exception 'invalid_parts' using errcode = '22023';
  end if;
  if v_count > 0 and (p_category_id is not null or p_direction <> 'expense') then
    raise exception 'invalid_parts' using errcode = '22023';
  end if;
  if (p_entry_id is null) = (p_budget_id is null) then
    raise exception 'invalid_entry' using errcode = '22023';
  end if;

  if p_entry_id is null then
    select b.household_id into v_household from public.budgets b where b.id = p_budget_id;
    if not found then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    insert into public.transactions
      (household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on)
    values
      (v_household, p_budget_id, p_balance_record_id, case when v_count = 0 then p_category_id end,
       p_direction, p_amount, p_description, p_occurred_on)
    returning id, household_id, budget_id into v_id, v_household, v_budget;
  else
    update public.transactions t
    set balance_record_id = p_balance_record_id,
        category_id = case when v_count = 0 then p_category_id end,
        direction = p_direction,
        amount = p_amount,
        description = p_description,
        occurred_on = p_occurred_on
    where t.id = p_entry_id
      and t.deleted_at is null
      and t.transfer_id is null
    returning t.id, t.household_id, t.budget_id into v_id, v_household, v_budget;
    if v_id is null then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
  end if;

  delete from public.transaction_splits s where s.transaction_id = v_id;

  for v_part in select value from jsonb_array_elements(p_parts) loop
    v_position := v_position + 1;
    if jsonb_typeof(v_part) <> 'object'
       or jsonb_typeof(v_part -> 'category_id') <> 'string'
       or jsonb_typeof(v_part -> 'amount') <> 'number' then
      raise exception 'invalid_parts' using errcode = '22023';
    end if;
    begin
      v_category := (v_part ->> 'category_id')::uuid;
      v_amount := (v_part ->> 'amount')::numeric;
    exception when others then
      raise exception 'invalid_parts' using errcode = '22023';
    end;
    if v_amount <> round(v_amount, 2) then
      raise exception 'invalid_parts' using errcode = '22023';
    end if;
    insert into public.transaction_splits (household_id, budget_id, transaction_id, category_id, amount, position)
    values (v_household, v_budget, v_id, v_category, v_amount, v_position);
  end loop;

  return v_id;
end $$;
comment on function public.save_split_entry(uuid, numeric, text, date, public.transaction_direction, jsonb, uuid, uuid, uuid) is 'S11.6: adds (p_budget_id) or changes (p_entry_id) a spending entry with its parts in one step, or with an empty p_parts turns it back into one category (p_category_id). Runs with the caller''s rights.';

revoke all on function public.save_split_entry(uuid, numeric, text, date, public.transaction_direction, jsonb, uuid, uuid, uuid) from public, anon;
grant execute on function public.save_split_entry(uuid, numeric, text, date, public.transaction_direction, jsonb, uuid, uuid, uuid) to authenticated;

-- 7. Totals count the parts (D-5; AC2; build notes 2 and 5) -----------------------------------
-- A split entry gives one row per part, in the part's category, on the entry's own date. The
-- entry's own category is null while it is split, so it never counts twice. household_totals
-- reads this view. Balances still add up the entry once.
create or replace view public.period_spending with (security_invoker = true) as
select
  p.id as period_id,
  p.budget_id,
  coalesce(s.category_id, t.category_id) as category_id,
  sum(coalesce(s.amount, t.amount)) as spent
from public.periods p
join public.budgets b
  on b.id = p.budget_id
 and b.archived_at is null
 and b.deleted_at is null
join public.transactions t
  on t.budget_id = p.budget_id
 and t.occurred_on between p.start_date and p.end_date
 and t.direction = 'expense'
 and t.deleted_at is null
 and t.transfer_id is null
left join public.transaction_splits s
  on s.transaction_id = t.id
group by p.id, p.budget_id, coalesce(s.category_id, t.category_id);
comment on view public.period_spending is 'Expenses per period and category (null category = none); a split entry counts each part in its own category (S11.6). Deleted transactions, goal moves and archived budgets left out. Runs with the caller''s rights.';
