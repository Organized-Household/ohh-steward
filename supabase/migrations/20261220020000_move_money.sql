-- STEW-168 Holding accounts and moving money between any two accounts (documentation/dips/DIP-STEW-168.md;
-- approved Dec 20 with B-1 (a) no balance check on Spending or Holding, B-2 (a) "Holding" on
-- screen, B-3 (a) change and delete in this story). One-time DDL; no user input.
-- A holding account is the savings kind (D-1); nothing about the data changes.

-- 1. The move behind a transfer id, locked (D-5) ----------------------------------------------
-- Replaces STEW-167's private.lock_goal_move: either side may now be an account, a holding
-- account or a goal. Who may and what is refused are unchanged: not_allowed (also for an unknown
-- id), budget_unavailable, move_unavailable (a leftover move, or halves that don't form a move),
-- goal_unavailable, account_unavailable. Both records are locked in id order, then both halves.
-- o_from and o_from_half are where the money leaves (the expense half); o_to and o_to_half where it
-- arrives (the income half).
drop function private.lock_goal_move(uuid);

create function private.lock_move(
  p_transfer_id uuid,
  out o_from public.balance_records,
  out o_to public.balance_records,
  out o_from_half public.transactions,
  out o_to_half public.transactions
)
language plpgsql security definer set search_path = '' as $$
declare
  v_budget_id uuid;
  v_budget public.budgets;
  v_count integer;
begin
  select t.budget_id into v_budget_id from public.transactions t
    where t.transfer_id = p_transfer_id limit 1;
  if p_transfer_id is null or v_budget_id is null or not private.can_view_budget(v_budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_budget from public.budgets b where b.id = v_budget_id;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if not private.can_edit_budget(v_budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.leftover_moves m where m.transfer_id = p_transfer_id) then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  perform 1 from public.balance_records r
    where r.id in (select t.balance_record_id from public.transactions t where t.transfer_id = p_transfer_id)
    order by r.id
    for update;
  select count(*) into v_count from (
    select t.id from public.transactions t where t.transfer_id = p_transfer_id for update
  ) locked;
  if v_count <> 2 then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select t.* into o_from_half from public.transactions t
    where t.transfer_id = p_transfer_id and t.direction = 'expense';
  select t.* into o_to_half from public.transactions t
    where t.transfer_id = p_transfer_id and t.direction = 'income';
  if o_from_half.id is null or o_to_half.id is null
     or o_from_half.budget_id <> o_to_half.budget_id
     or o_from_half.balance_record_id = o_to_half.balance_record_id then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select r.* into o_from from public.balance_records r where r.id = o_from_half.balance_record_id;
  select r.* into o_to from public.balance_records r where r.id = o_to_half.balance_record_id;
  if o_from.kind not in ('account', 'savings', 'goal') or o_to.kind not in ('account', 'savings', 'goal') then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  if (o_from.kind = 'goal' and (o_from.archived_at is not null or o_from.deleted_at is not null))
     or (o_to.kind = 'goal' and (o_to.archived_at is not null or o_to.deleted_at is not null)) then
    raise exception 'goal_unavailable' using errcode = 'P0001';
  end if;
  if o_from.archived_at is not null or o_from.deleted_at is not null
     or o_to.archived_at is not null or o_to.deleted_at is not null then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;
end $$;
comment on function private.lock_move(uuid) is 'STEW-168: the move behind a transfer id (Put in, Take out or Move money), with both records and both halves locked, once the caller may edit its budget. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable.';

-- Raises goal_balance_too_low when a goal on either side would fall below zero with these effects
-- in place of the halves' current ones (D-3). A deleted half's effect is 0.
create function private.check_move_goals(
  p_from public.balance_records, p_to public.balance_records,
  p_old_from numeric, p_new_from numeric, p_old_to numeric, p_new_to numeric
) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if (p_from.kind = 'goal' and private.goal_balance_after(p_from.id, p_old_from, p_new_from) < 0)
     or (p_to.kind = 'goal' and private.goal_balance_after(p_to.id, p_old_to, p_new_to) < 0) then
    raise exception 'goal_balance_too_low' using errcode = 'P0001';
  end if;
end $$;
comment on function private.check_move_goals(public.balance_records, public.balance_records, numeric, numeric, numeric, numeric) is 'STEW-168: refuses a change that would leave a goal on either side of a move below zero.';

-- The automatic descriptions of a move (D-5): goal moves keep STEW-167's words.
create function private.move_texts(p_from public.balance_records, p_to public.balance_records,
                                   out o_from_text text, out o_to_text text)
language sql immutable set search_path = '' as $$
  select
    case when p_to.kind = 'goal' and p_from.kind <> 'goal' then 'Put into ' || p_to.name
         when p_from.kind = 'goal' and p_to.kind <> 'goal' then 'Taken out to ' || p_to.name
         else 'Moved to ' || p_to.name end,
    case when p_to.kind = 'goal' and p_from.kind <> 'goal' then 'Put in from ' || p_from.name
         when p_from.kind = 'goal' and p_to.kind <> 'goal' then 'Taken out of ' || p_from.name
         else 'Moved from ' || p_from.name end
$$;

-- 2. Move money between any two of a budget's accounts (D-2 to D-4) ----------------------------
create function public.move_money(p_from uuid, p_to uuid, p_amount numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_from public.balance_records;
  v_to public.balance_records;
  v_budget public.budgets;
  v_texts record;
  v_today date;
  v_transfer uuid := gen_random_uuid();
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then
    raise exception 'amount_invalid' using errcode = 'P0001';
  end if;

  -- Who may: anyone who can edit the budget; one the caller can't see reads as not allowed.
  select * into v_from from public.balance_records r where r.id = p_from;
  if not found or not private.can_view_budget(v_from.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_budget from public.budgets b where b.id = v_from.budget_id;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if not private.can_edit_budget(v_from.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_to is null or p_to = p_from then
    raise exception 'move_same_account' using errcode = 'P0001';
  end if;

  -- Both records, locked in id order, so moves on a goal run one at a time (D-4).
  perform 1 from public.balance_records r where r.id in (p_from, p_to) order by r.id for update;
  select * into v_from from public.balance_records r where r.id = p_from;
  select * into v_to from public.balance_records r where r.id = p_to;
  if v_to.id is null or v_to.budget_id <> v_from.budget_id then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;
  if (v_from.kind = 'goal' and (v_from.archived_at is not null or v_from.deleted_at is not null))
     or (v_to.kind = 'goal' and (v_to.archived_at is not null or v_to.deleted_at is not null)) then
    raise exception 'goal_unavailable' using errcode = 'P0001';
  end if;
  if v_from.kind not in ('account', 'savings', 'goal') or v_to.kind not in ('account', 'savings', 'goal')
     or v_from.archived_at is not null or v_from.deleted_at is not null
     or v_to.archived_at is not null or v_to.deleted_at is not null then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;

  -- A goal never goes below zero; Spending and Holding aren't checked (B-1 (a)).
  perform private.check_move_goals(v_from, v_to, 0, -p_amount, 0, p_amount);

  select * into v_texts from private.move_texts(v_from, v_to);
  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = v_from.household_id;

  insert into public.transactions
    (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
  values
    (v_from.household_id, v_from.budget_id, v_from.id, 'expense', p_amount, v_texts.o_from_text, v_today, v_transfer),
    (v_from.household_id, v_from.budget_id, v_to.id, 'income', p_amount, v_texts.o_to_text, v_today, v_transfer);
  return v_transfer;
end $$;
comment on function public.move_money(uuid, uuid, numeric) is 'STEW-168: moves money between two live accounts, holding accounts or goals of one budget as two linked entries (not spending). Raises not_allowed, budget_unavailable, move_same_account, account_unavailable, goal_unavailable, amount_invalid and goal_balance_too_low.';

-- 3. Change and delete cover every move (D-5, B-3 (a)) ------------------------------------------
-- Same names, arguments and refusals as STEW-167, so the Goal screen keeps working.
create or replace function public.change_goal_move(p_transfer_id uuid, p_amount numeric, p_occurred_on date, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_move record;
  v_from public.balance_records;
  v_to public.balance_records;
  v_from_half public.transactions;
  v_to_half public.transactions;
  v_texts record;
  v_today date;
  v_first date;
  v_note text := nullif(btrim(p_note), '');
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then
    raise exception 'amount_invalid' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 120 then
    raise exception 'note_invalid' using errcode = 'P0001';
  end if;

  select * into v_move from private.lock_move(p_transfer_id);
  v_from := v_move.o_from;
  v_to := v_move.o_to;
  v_from_half := v_move.o_from_half;
  v_to_half := v_move.o_to_half;
  if v_from_half.deleted_at is not null or v_to_half.deleted_at is not null then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  -- A real day up to today, not before the goal was made (STEW-167 D-4); for a move with no goal,
  -- not before the newer of its two accounts was made.
  select (now() at time zone h.time_zone)::date,
         (coalesce(greatest(case when v_from.kind = 'goal' then v_from.created_at end,
                            case when v_to.kind = 'goal' then v_to.created_at end),
                   greatest(v_from.created_at, v_to.created_at)) at time zone h.time_zone)::date
    into v_today, v_first
    from public.households h where h.id = v_from.household_id;
  if p_occurred_on is null or p_occurred_on > v_today or p_occurred_on < v_first then
    raise exception 'date_invalid' using errcode = 'P0001';
  end if;

  perform private.check_move_goals(v_from, v_to, -v_from_half.amount, -p_amount, v_to_half.amount, p_amount);

  select * into v_texts from private.move_texts(v_from, v_to);
  update public.transactions t
    set amount = p_amount,
        occurred_on = p_occurred_on,
        description = case
          when p_note is null then t.description
          when v_note is null then case when t.id = v_from_half.id then v_texts.o_from_text else v_texts.o_to_text end
          else v_note end
    where t.id in (v_from_half.id, v_to_half.id);
  return p_transfer_id;
end $$;
comment on function public.change_goal_move(uuid, numeric, date, text) is 'STEW-167, STEW-168: changes the amount, date and note of both halves of a move (Put in, Take out or Move money) together. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable, amount_invalid, date_invalid, note_invalid and goal_balance_too_low.';

create or replace function public.set_goal_move_deleted(p_transfer_id uuid, p_deleted boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_move record;
  v_from_half public.transactions;
  v_to_half public.transactions;
begin
  if p_deleted is null then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select * into v_move from private.lock_move(p_transfer_id);
  v_from_half := v_move.o_from_half;
  v_to_half := v_move.o_to_half;
  if (v_from_half.deleted_at is null) <> p_deleted or (v_to_half.deleted_at is null) <> p_deleted then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  if p_deleted then
    perform private.check_move_goals(v_move.o_from, v_move.o_to, -v_from_half.amount, 0, v_to_half.amount, 0);
  else
    perform private.check_move_goals(v_move.o_from, v_move.o_to, 0, -v_from_half.amount, 0, v_to_half.amount);
  end if;

  update public.transactions t
    set deleted_at = case when p_deleted then now() else null end
    where t.id in (v_from_half.id, v_to_half.id);
  return p_transfer_id;
end $$;
comment on function public.set_goal_move_deleted(uuid, boolean) is 'STEW-167, STEW-168: deletes both halves of a move together, or brings both back. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable and goal_balance_too_low.';

revoke all on function private.lock_move(uuid) from public, anon, authenticated;
revoke all on function private.check_move_goals(public.balance_records, public.balance_records, numeric, numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function private.move_texts(public.balance_records, public.balance_records) from public, anon, authenticated;
revoke all on function public.move_money(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.move_money(uuid, uuid, numeric) to authenticated;
