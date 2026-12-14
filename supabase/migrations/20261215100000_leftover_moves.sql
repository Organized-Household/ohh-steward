-- STEW-120 Leftover to savings (documentation/dips/DIP-STEW-120.md, B-1 to B-5 all (a), D-9).
-- One-time DDL; no user input. When the month that just ended had money left (planned Money out
-- minus spent), Home offers to move it from the budget's main spending account into a savings
-- account or goal. public.move_leftover makes the move as two linked entries (the same kind of
-- move as S6.8's goal moves: not spending, no daily-limit check, neither half changeable) and
-- records it in public.leftover_moves, whose unique period_id lets each month be moved once.

-- 1. One row per moved month (D-4, D-6) ------------------------------------------------------
create table public.leftover_moves (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  budget_id uuid not null,
  period_id uuid not null,
  transfer_id uuid not null,
  amount numeric(12, 2) not null,
  moved_by uuid,
  created_at timestamptz not null default now(),
  constraint leftover_moves_period_key unique (period_id),
  constraint leftover_moves_amount_range check (amount > 0 and amount <= 1000000),
  constraint leftover_moves_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint leftover_moves_period foreign key (household_id, period_id)
    references public.periods (household_id, id) on delete cascade
);
comment on table public.leftover_moves is 'The leftover of one ended month moved into savings (STEW-120). One row per period at most; written only by move_leftover(); read by anyone who can see the budget.';
create index leftover_moves_budget_id_idx on public.leftover_moves (budget_id);

alter table public.leftover_moves enable row level security;
revoke all on table public.leftover_moves from anon, authenticated;
grant select on table public.leftover_moves to authenticated;
create policy leftover_moves_read on public.leftover_moves for select to authenticated
  using (private.can_view_budget(budget_id));

-- 2. The move (D-1, D-4, D-5, D-9) -------------------------------------------------------------
create function public.move_leftover(p_period_id uuid, p_to_id uuid, p_amount numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid;
  v_period public.periods;
  v_budget public.budgets;
  v_today date;
  v_latest uuid;
  v_planned numeric;
  v_spent numeric;
  v_from public.balance_records;
  v_to public.balance_records;
  v_cash numeric;
  v_month text;
  v_transfer uuid := gen_random_uuid();
begin
  -- Who: the caller's own person, never a parameter (D-9 1).
  select me.person_id into v_me from private.current_person() me;
  if v_me is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- A period the caller can't see reads as not allowed, saying nothing of other households.
  select * into v_period from public.periods p where p.id = p_period_id;
  if not found or not private.can_view_budget(v_period.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_budget from public.budgets b where b.id = v_period.budget_id;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if not private.can_edit_budget(v_period.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then
    raise exception 'amount_invalid' using errcode = 'P0001';
  end if;

  -- Two calls at once for one month wait here, one after the other (D-9 4).
  perform 1 from public.periods p where p.id = v_period.id for update;
  if exists (select 1 from public.leftover_moves m where m.period_id = v_period.id) then
    raise exception 'already_moved' using errcode = 'P0001';
  end if;

  -- Only the budget's most recent ended month is offered (D-2).
  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = v_budget.household_id;
  select p.id into v_latest from public.periods p
    where p.budget_id = v_budget.id and p.end_date < v_today
    order by p.end_date desc limit 1;
  if v_latest is distinct from v_period.id then
    raise exception 'period_not_offered' using errcode = 'P0001';
  end if;

  -- What was left (D-1, D-9 2): planned on Money out categories minus live expense entries in
  -- the month, moves left out. Worked out here, never taken from the phone.
  select coalesce(sum(l.planned_amount), 0) into v_planned
    from public.budget_lines l
    join public.categories c on c.id = l.category_id
    where l.period_id = v_period.id and c.kind = 'expense';
  select coalesce(sum(t.amount), 0) into v_spent
    from public.transactions t
    where t.budget_id = v_budget.id
      and t.direction = 'expense'
      and t.deleted_at is null
      and t.transfer_id is null
      and t.occurred_on between v_period.start_date and v_period.end_date;
  if p_amount > v_planned - v_spent then
    raise exception 'amount_too_large' using errcode = 'P0001';
  end if;

  -- From the main spending account (B-2), to a live savings account or goal in this budget.
  select * into v_from from public.balance_records r
    where r.budget_id = v_budget.id and r.is_main_spending
      and r.archived_at is null and r.deleted_at is null
    for update;
  if not found then
    raise exception 'no_spending_account' using errcode = 'P0001';
  end if;
  select * into v_to from public.balance_records r where r.id = p_to_id;
  if not found or v_to.budget_id <> v_budget.id or v_to.kind not in ('savings', 'goal')
     or v_to.archived_at is not null or v_to.deleted_at is not null then
    raise exception 'savings_unavailable' using errcode = 'P0001';
  end if;

  -- The account can't go below zero (D-9 3).
  select t.current_balance into v_cash
    from public.balance_record_totals t where t.balance_record_id = v_from.id;
  if p_amount > coalesce(v_cash, 0) then
    raise exception 'not_enough_in_account' using errcode = 'P0001';
  end if;

  v_month := trim(to_char(v_period.start_date, 'FMMonth'));

  -- The record first, so a second call fails before anything else is written (D-9 4).
  insert into public.leftover_moves (household_id, budget_id, period_id, transfer_id, amount, moved_by)
    values (v_budget.household_id, v_budget.id, v_period.id, v_transfer, p_amount, v_me);

  insert into public.transactions
    (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
  values
    (v_budget.household_id, v_budget.id, v_from.id, 'expense', p_amount,
     'Leftover from ' || v_month || ' to ' || v_to.name, v_today, v_transfer),
    (v_budget.household_id, v_budget.id, v_to.id, 'income', p_amount,
     'Leftover from ' || v_month, v_today, v_transfer);

  return v_transfer;
end $$;
comment on function public.move_leftover(uuid, uuid, numeric) is 'Moves money left from the budget''s most recent ended month out of its main spending account into a savings account or goal, once per month, as two linked entries (STEW-120). Raises not_allowed, budget_unavailable, amount_invalid, already_moved, period_not_offered, amount_too_large, no_spending_account, savings_unavailable and not_enough_in_account.';

revoke all on function public.move_leftover(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.move_leftover(uuid, uuid, numeric) to authenticated;
