-- STEW-167 Edit or delete money put into or taken out of a goal (documentation/dips/DIP-STEW-167.md;
-- approved Dec 16 with B-1 (a), B-2 (leftover moves stay fixed), B-3 (no period lock)).
-- Both halves of a goal move stay locked to clients (transfer_locked). Two functions change them
-- together: change_goal_move (amount, date, note) and set_goal_move_deleted (delete and Undo).
-- They run as the owner, so the transfer lock lets them through, and they check who may first.
-- One-time DDL; no user input.

-- The goal move behind a transfer id, locked, after every check on who may (D-2, D-3).
-- Returns the goal half and the account half; raises not_allowed, budget_unavailable,
-- move_unavailable, goal_unavailable or account_unavailable.
create function private.lock_goal_move(
  p_transfer_id uuid,
  out o_goal public.balance_records,
  out o_account public.balance_records,
  out o_goal_half public.transactions,
  out o_account_half public.transactions
)
language plpgsql security definer set search_path = '' as $$
declare
  v_budget_id uuid;
  v_budget public.budgets;
  v_count integer;
begin
  -- A move the caller can't see reads as not allowed, saying nothing of other households.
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

  -- Leftover moves stay fixed (B-2).
  if exists (select 1 from public.leftover_moves m where m.transfer_id = p_transfer_id) then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  -- The goal row first, as move_goal_money does, so changes on one goal run one at a time;
  -- then both halves.
  select r.* into o_goal from public.balance_records r
    where r.kind = 'goal'
      and r.id in (select t.balance_record_id from public.transactions t where t.transfer_id = p_transfer_id)
    for update;
  if not found then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select count(*) into v_count from (
    select t.id from public.transactions t where t.transfer_id = p_transfer_id for update
  ) locked;
  if v_count <> 2 then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select t.* into o_goal_half from public.transactions t
    where t.transfer_id = p_transfer_id and t.balance_record_id = o_goal.id;
  select t.* into o_account_half from public.transactions t
    where t.transfer_id = p_transfer_id and t.balance_record_id <> o_goal.id;
  if o_goal_half.id is null or o_account_half.id is null
     or o_goal_half.budget_id <> o_account_half.budget_id
     or o_goal_half.direction = o_account_half.direction then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select r.* into o_account from public.balance_records r where r.id = o_account_half.balance_record_id;
  if o_account.kind not in ('account', 'savings') then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  if o_goal.archived_at is not null or o_goal.deleted_at is not null then
    raise exception 'goal_unavailable' using errcode = 'P0001';
  end if;
  if o_account.archived_at is not null or o_account.deleted_at is not null then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;
end $$;
comment on function private.lock_goal_move(uuid) is 'STEW-167: the goal move behind a transfer id, with the goal row and both halves locked, once the caller may edit its budget. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable.';

-- The goal's balance with one half's effect swapped for another (D-6). A deleted half adds 0.
create function private.goal_balance_after(p_goal_id uuid, p_old_effect numeric, p_new_effect numeric)
returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select t.current_balance from public.balance_record_totals t where t.balance_record_id = p_goal_id), 0)
         - p_old_effect + p_new_effect
$$;
comment on function private.goal_balance_after(uuid, numeric, numeric) is 'STEW-167: a goal''s balance after one of its entries changes effect (income +, expense -, deleted 0).';

-- 1. Change the amount, date or note of a goal move (D-4, D-5, D-6) ----------------------------
-- p_note null keeps the descriptions; '' puts back the automatic ones; text names both halves.
create function public.change_goal_move(p_transfer_id uuid, p_amount numeric, p_occurred_on date, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_goal public.balance_records;
  v_account public.balance_records;
  v_goal_half public.transactions;
  v_account_half public.transactions;
  v_move record;
  v_today date;
  v_created date;
  v_note text := nullif(btrim(p_note), '');
  v_put_in boolean;
  v_goal_text text;
  v_account_text text;
  v_sign numeric;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then
    raise exception 'amount_invalid' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 120 then
    raise exception 'note_invalid' using errcode = 'P0001';
  end if;

  select * into v_move from private.lock_goal_move(p_transfer_id);
  v_goal := v_move.o_goal;
  v_account := v_move.o_account;
  v_goal_half := v_move.o_goal_half;
  v_account_half := v_move.o_account_half;
  if v_goal_half.deleted_at is not null or v_account_half.deleted_at is not null then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  -- A real day from the goal's first day up to today, in the household's time zone (D-4).
  select (now() at time zone h.time_zone)::date, (v_goal.created_at at time zone h.time_zone)::date
    into v_today, v_created
    from public.households h where h.id = v_goal.household_id;
  if p_occurred_on is null or p_occurred_on > v_today or p_occurred_on < v_created then
    raise exception 'date_invalid' using errcode = 'P0001';
  end if;

  -- The goal never goes below zero (D-6).
  v_put_in := v_goal_half.direction = 'income';
  v_sign := case when v_put_in then 1 else -1 end;
  if private.goal_balance_after(v_goal.id, v_sign * v_goal_half.amount, v_sign * p_amount) < 0 then
    raise exception 'goal_balance_too_low' using errcode = 'P0001';
  end if;

  -- Descriptions (D-5): keep, put back the automatic text, or the note on both halves.
  if p_note is null then
    v_goal_text := v_goal_half.description;
    v_account_text := v_account_half.description;
  elsif v_note is null then
    v_goal_text := case when v_put_in then 'Put in from ' || v_account.name else 'Taken out to ' || v_account.name end;
    v_account_text := case when v_put_in then 'Put into ' || v_goal.name else 'Taken out of ' || v_goal.name end;
  else
    v_goal_text := v_note;
    v_account_text := v_note;
  end if;

  -- Both halves always keep one amount and one date.
  update public.transactions t
    set amount = p_amount,
        occurred_on = p_occurred_on,
        description = case when t.id = v_goal_half.id then v_goal_text else v_account_text end
    where t.id in (v_goal_half.id, v_account_half.id);
  return p_transfer_id;
end $$;
comment on function public.change_goal_move(uuid, numeric, date, text) is 'STEW-167: changes the amount, date and note of both halves of a goal move together. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable, amount_invalid, date_invalid, note_invalid and goal_balance_too_low.';

-- 2. Delete a goal move, or bring it back (Undo) (D-1, D-6) -------------------------------------
create function public.set_goal_move_deleted(p_transfer_id uuid, p_deleted boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_goal public.balance_records;
  v_account public.balance_records;
  v_goal_half public.transactions;
  v_account_half public.transactions;
  v_move record;
  v_effect numeric;
begin
  if p_deleted is null then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;
  select * into v_move from private.lock_goal_move(p_transfer_id);
  v_goal := v_move.o_goal;
  v_account := v_move.o_account;
  v_goal_half := v_move.o_goal_half;
  v_account_half := v_move.o_account_half;
  -- Both halves must be live to delete, and both deleted to bring back.
  if (v_goal_half.deleted_at is null) <> p_deleted or (v_account_half.deleted_at is null) <> p_deleted then
    raise exception 'move_unavailable' using errcode = 'P0001';
  end if;

  v_effect := case when v_goal_half.direction = 'income' then v_goal_half.amount else -v_goal_half.amount end;
  if private.goal_balance_after(v_goal.id,
       case when p_deleted then v_effect else 0 end,
       case when p_deleted then 0 else v_effect end) < 0 then
    raise exception 'goal_balance_too_low' using errcode = 'P0001';
  end if;

  update public.transactions t
    set deleted_at = case when p_deleted then now() else null end
    where t.id in (v_goal_half.id, v_account_half.id);
  return p_transfer_id;
end $$;
comment on function public.set_goal_move_deleted(uuid, boolean) is 'STEW-167: deletes both halves of a goal move together, or brings both back. Raises not_allowed, budget_unavailable, move_unavailable, goal_unavailable, account_unavailable and goal_balance_too_low.';

revoke all on function private.lock_goal_move(uuid) from public, anon, authenticated;
revoke all on function private.goal_balance_after(uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.change_goal_move(uuid, numeric, date, text) from public, anon, authenticated;
revoke all on function public.set_goal_move_deleted(uuid, boolean) from public, anon, authenticated;
grant execute on function public.change_goal_move(uuid, numeric, date, text) to authenticated;
grant execute on function public.set_goal_move_deleted(uuid, boolean) to authenticated;
