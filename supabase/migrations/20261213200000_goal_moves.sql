-- S6.8 Savings goals (DIP-S6.8 B-1 (a), D-8; reviewer additions 1 to 3).
-- A goal is a balance record of kind 'goal' (S2.2). Clients create one with a plain insert.
-- Moving money between an account and a goal is two linked entries saved together by
-- move_goal_money(): an expense where the money leaves and income where it arrives, sharing
-- one transfer_id. A move is not spending (period_spending leaves it out) and is not checked
-- against a child's daily limit. Clients can't set transfer_id and can't change either half.

-- 1. The link between the two halves of a move ---------------------------------------------
alter table public.transactions add column transfer_id uuid;
comment on column public.transactions.transfer_id is 'Set only by move_goal_money(): both halves of one move between an account and a savings goal share it. Never granted to clients.';
create index transactions_transfer_id_idx on public.transactions (transfer_id) where transfer_id is not null;

-- 2. Neither half of a move can be changed by a client ------------------------------------
-- Runs with the caller's rights, so current_user is the client's role on a PostgREST update.
-- Covers every column a client may update, including a soft delete or a restore (addition 3).
create function private.refuse_transfer_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.transfer_id is not null and current_user in ('authenticated', 'anon') then
    raise exception 'transfer_locked' using errcode = 'P0001';
  end if;
  return new;
end $$;
comment on function private.refuse_transfer_change() is 'Raises transfer_locked when a client updates either half of a goal move (DIP-S6.8 B-1 (a) 4).';

create trigger transactions_transfer_lock
  before update on public.transactions
  for each row execute function private.refuse_transfer_change();

-- 3. A move is not checked against the daily limit -----------------------------------------
-- Same as S2.3's function; the only change is "or new.transfer_id is not null" in the early return.
create or replace function private.set_transaction_approval() returns trigger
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

  -- Daily limit (DIP-S2.3 D-8): the child's own live manual expense. A goal move is not spending.
  if not v_check or new.source <> 'manual' or new.direction <> 'expense' or new.deleted_at is not null
     or new.transfer_id is not null then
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
      and t.transfer_id is null
      and t.id <> new.id
      and (case when v_day = v_today then t.occurred_on >= v_today else t.occurred_on = v_day end);

  if v_spent + new.amount > v_limit then
    new.approval_status := 'not_approved';
  end if;
  return new;
end $$;
comment on function private.set_transaction_approval() is 'Sets approval_status (never from the client), checks source rules and the daily limit (DIP-S2.3 D-7, D-8, D-9). Goal moves skip the daily limit and are left out of the day''s total (DIP-S6.8).';

-- 4. A move is not spending ----------------------------------------------------------------
create or replace view public.period_spending with (security_invoker = true) as
select
  p.id as period_id,
  p.budget_id,
  t.category_id,
  sum(t.amount) as spent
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
group by p.id, p.budget_id, t.category_id;
comment on view public.period_spending is 'Expenses per period and category (null category = none), deleted transactions, goal moves and archived budgets left out. Runs with the caller''s rights.';

revoke all on table public.period_spending from anon, authenticated;
grant select on table public.period_spending to authenticated;

-- 5. Put money into a goal or take it out (AC2, AC4) ----------------------------------------
-- p_direction 'in' moves money from the account into the goal; 'out' moves it back.
create function public.move_goal_money(p_goal_id uuid, p_account_id uuid, p_amount numeric, p_direction text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_goal public.balance_records;
  v_account public.balance_records;
  v_budget public.budgets;
  v_balance numeric;
  v_today date;
  v_transfer uuid := gen_random_uuid();
begin
  if p_direction is null or p_direction not in ('in', 'out') then
    raise exception 'direction_invalid' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then
    raise exception 'amount_invalid' using errcode = 'P0001';
  end if;

  -- Who may: anyone who can edit the goal's budget. A budget the caller can't see reads as
  -- not allowed, so the call says nothing about another household.
  select * into v_goal from public.balance_records r where r.id = p_goal_id;
  if not found or not private.can_view_budget(v_goal.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_budget from public.budgets b where b.id = v_goal.budget_id;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if not private.can_edit_budget(v_goal.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Both moves lock the goal row, so moves on one goal happen one at a time (addition 2).
  select * into v_goal from public.balance_records r where r.id = p_goal_id for update;
  if v_goal.kind <> 'goal' or v_goal.archived_at is not null or v_goal.deleted_at is not null then
    raise exception 'goal_unavailable' using errcode = 'P0001';
  end if;

  select * into v_account from public.balance_records r where r.id = p_account_id;
  if not found or v_account.budget_id <> v_goal.budget_id or v_account.kind not in ('account', 'savings')
     or v_account.archived_at is not null or v_account.deleted_at is not null then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;

  if p_direction = 'out' then
    select t.current_balance into v_balance
      from public.balance_record_totals t where t.balance_record_id = v_goal.id;
    if p_amount > coalesce(v_balance, 0) then
      raise exception 'goal_balance_too_low' using errcode = 'P0001';
    end if;
  end if;

  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = v_goal.household_id;

  insert into public.transactions
    (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
  values
    (v_goal.household_id, v_goal.budget_id,
     case p_direction when 'in' then v_account.id else v_goal.id end,
     'expense', p_amount,
     case p_direction when 'in' then 'Put into ' || v_goal.name else 'Taken out to ' || v_account.name end,
     v_today, v_transfer),
    (v_goal.household_id, v_goal.budget_id,
     case p_direction when 'in' then v_goal.id else v_account.id end,
     'income', p_amount,
     case p_direction when 'in' then 'Put in from ' || v_account.name else 'Taken out of ' || v_goal.name end,
     v_today, v_transfer);

  return v_transfer;
end $$;
comment on function public.move_goal_money(uuid, uuid, numeric, text) is 'Moves money between an account and a savings goal in the same budget as two linked entries (DIP-S6.8 B-1 (a)). Raises not_allowed, budget_unavailable, goal_unavailable, account_unavailable, amount_invalid, direction_invalid and goal_balance_too_low.';

revoke all on function private.refuse_transfer_change() from public, anon, authenticated;
revoke all on function public.move_goal_money(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.move_goal_money(uuid, uuid, numeric, text) to authenticated;
