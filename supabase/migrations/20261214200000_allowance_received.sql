-- S7.2 Allowance: expected and received (documentation/dips/DIP-S7.2.md). One-time DDL; no user input.
-- B-1 (a): each entry keeps the amount that was due that day.
-- B-2 (a): a change to the day, frequency, start date or a restart creates no back-dated entries.
-- D-2: a parent's change to a schedule is recorded in history.
-- D-3: mark_allowance_received pays an expected entry out once.

-- 1. The amount on the entry (B-1) -----------------------------------------------------------
alter table public.allowance_entries add column amount numeric(12,2);
update public.allowance_entries e
  set amount = s.amount
  from public.allowance_schedules s
  where s.id = e.schedule_id;
alter table public.allowance_entries
  alter column amount set not null,
  add constraint allowance_entries_amount_range check (amount > 0 and amount <= 10000);
comment on column public.allowance_entries.amount is 'The schedule''s amount on the day the entry was created; a later change to the schedule leaves it as it is (DIP-S7.2 B-1).';

-- 2. Where the job starts (B-2) --------------------------------------------------------------
alter table public.allowance_schedules add column entries_from date;
update public.allowance_schedules s
  set entries_from = (s.created_at at time zone h.time_zone)::date
  from public.households h
  where h.id = s.household_id;
alter table public.allowance_schedules alter column entries_from set not null;
comment on column public.allowance_schedules.entries_from is 'The first day the job may create an entry for: the household''s today when the schedule was saved, and again whenever its frequency, day or start date changes or it is started again. Set by a trigger only (DIP-S7.2 B-2).';

create function private.set_allowance_entries_from() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
begin
  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = new.household_id;
  if tg_op = 'INSERT' then
    -- Clients have no column grant for entries_from, so only the database itself can give one.
    new.entries_from := coalesce(new.entries_from, v_today);
  elsif (new.frequency, new.day, new.start_date) is distinct from (old.frequency, old.day, old.start_date)
     or (new.active and not old.active) then
    new.entries_from := v_today;
  else
    new.entries_from := old.entries_from;
  end if;
  return new;
end $$;
comment on function private.set_allowance_entries_from() is 'Sets entries_from to the household''s today on insert (clients cannot send it) and when frequency, day or start date changes or the schedule is started again; otherwise keeps it (DIP-S7.2 B-2).';

create trigger allowance_schedules_entries_from
  before insert or update on public.allowance_schedules
  for each row execute function private.set_allowance_entries_from();

-- 3. The job copies the amount and starts at entries_from (S7.6 function, B-1 and B-2) -------
create or replace function private.create_due_allowance_entries(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_created integer;
begin
  with due as (
    select s.id as schedule_id, s.household_id, s.budget_id, s.amount, d.due_date
    from public.allowance_schedules s
    join public.households h on h.id = s.household_id
    join public.budgets b on b.id = s.budget_id
    join public.people c on c.id = s.child_person_id
    cross join lateral (
      select (p_now at time zone h.time_zone)::date as today,
             greatest(s.start_date, s.entries_from) as first_day
    ) w
    cross join lateral (
      select g::date as due_date
      from generate_series(w.first_day, w.today, interval '1 day') g
      where w.first_day <= w.today
    ) d
    where s.active
      and b.archived_at is null and b.deleted_at is null
      and c.status = 'active' and c.deleted_at is null
      and (c.first_signed_in_at is null
           or c.birth_date is null
           or d.due_date < (c.birth_date + interval '18 years')::date)
      and case s.frequency
            when 'weekly' then extract(isodow from d.due_date) = s.day
            when 'every_two_weeks' then extract(isodow from d.due_date) = s.day
              and d.due_date >= s.start_date
              and (d.due_date - s.start_date - ((s.day - extract(isodow from s.start_date)::int + 7) % 7)) % 14 = 0
            else extract(day from d.due_date) = least(s.day,
                   extract(day from (date_trunc('month', d.due_date::timestamp) + interval '1 month - 1 day'))::int)
          end
  )
  insert into public.allowance_entries (household_id, budget_id, schedule_id, due_date, amount)
  select household_id, budget_id, schedule_id, due_date, amount from due
  on conflict (schedule_id, due_date) do nothing;

  get diagnostics v_created = row_count;
  return v_created;
end $$;
comment on function private.create_due_allowance_entries(timestamptz) is 'Creates the missing expected allowance entries, every due date up to today in each household''s time zone, from the later of the start date and entries_from (DIP-S7.2 B-2), each with the schedule''s amount that day (B-1); skips inactive schedules, archived or deleted budgets and children who are not active; for a child who has signed in, stops at the 18th birthday. Idempotent by (schedule, due date). Returns how many it created. Run hourly by pg_cron (DIP-S7.6).';
revoke all on function private.create_due_allowance_entries(timestamptz) from public, anon, authenticated, service_role;

-- 4. History records a parent's change to a schedule (D-2) ------------------------------------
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
  end
$$;

alter table public.audit_events
  drop constraint audit_events_table_name,
  add constraint audit_events_table_name check (table_name in (
    'households', 'people', 'purchase_requests', 'transactions', 'balance_records', 'budget_lines',
    'allowance_schedules'));

create trigger allowance_schedules_audit
  after insert or update on public.allowance_schedules
  for each row execute function private.audit_child_budget_edit();

-- 5. Mark an expected entry received (D-3, B-3) -----------------------------------------------
create function public.mark_allowance_received(p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.allowance_entries;
  v_schedule public.allowance_schedules;
  v_budget public.budgets;
  v_me uuid;
  v_role public.person_role;
  v_today date;
  v_account uuid;
  v_transaction uuid;
begin
  -- Who may: the child whose budget it is, or a parent who can edit that budget. An entry the
  -- caller can't see reads as not found, so the call says nothing about another household.
  select * into v_entry from public.allowance_entries e where e.id = p_entry_id;
  if not found or not private.can_view_budget(v_entry.budget_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_budget from public.budgets b where b.id = v_entry.budget_id;
  select me.person_id, me.role into v_me, v_role
    from private.current_person() me where me.household_id = v_entry.household_id;
  if v_me is null
     or v_budget.kind <> 'personal'
     or not private.can_edit_budget(v_entry.budget_id)
     or not (v_budget.owner_person_id = v_me or v_role = 'parent') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- One at a time per entry: a second tap waits here, then finds it received.
  select * into v_entry from public.allowance_entries e where e.id = p_entry_id for update;
  if v_entry.status = 'received' then
    return jsonb_build_object('status', 'already_received', 'transaction_id', v_entry.received_transaction_id);
  end if;

  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = v_entry.household_id;
  if v_entry.due_date > v_today then
    raise exception 'not_due' using errcode = 'P0001';
  end if;

  -- The chosen account, or the child's main spending account when it is closed (B-3 (a)).
  select * into v_schedule from public.allowance_schedules s where s.id = v_entry.schedule_id;
  select r.id into v_account
    from public.balance_records r
    where r.id = v_schedule.destination_record_id
      and r.budget_id = v_entry.budget_id
      and r.kind in ('account', 'savings')
      and r.archived_at is null and r.deleted_at is null;
  if v_account is null then
    select r.id into v_account
      from public.balance_records r
      where r.budget_id = v_entry.budget_id
        and r.is_main_spending
        and r.archived_at is null and r.deleted_at is null;
  end if;
  if v_account is null then
    raise exception 'account_required' using errcode = 'P0001';
  end if;

  insert into public.transactions
    (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, source)
  values
    (v_entry.household_id, v_entry.budget_id, v_account, 'income', v_entry.amount, 'Allowance', v_today, 'allowance')
  returning id into v_transaction;

  update public.allowance_entries
    set status = 'received', received_transaction_id = v_transaction, received_by = v_me
    where id = v_entry.id;

  return jsonb_build_object('status', 'received', 'transaction_id', v_transaction);
end $$;
comment on function public.mark_allowance_received(uuid) is 'Pays an expected, due allowance entry out once as an income entry with source allowance in the child''s budget: the schedule''s account, or the main spending account when that one is closed (DIP-S7.2 D-3, B-3). The child or a parent who can edit the budget. Returns status received or already_received with the transaction id; raises not_found, not_allowed, not_due and account_required.';

revoke all on function private.set_allowance_entries_from() from public, anon, authenticated;
revoke all on function public.mark_allowance_received(uuid) from public, anon, authenticated;
grant execute on function public.mark_allowance_received(uuid) to authenticated;
