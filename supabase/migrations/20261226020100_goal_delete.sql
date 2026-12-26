-- STEW-199 Members can delete a savings goal and choose where its money goes (documentation/dips/DIP-STEW-199.md;
-- approved Dec 26 with B-1 (a), B-2 (a) and the reviewer's conditions: no pickers when the budget has no live
-- account; a notice to the child when a parent deletes their goal; refuse when the amounts changed since the
-- preview). One-time DDL; no user input.

-- 1. Where a goal's money came from (D-2) -----------------------------------------------------------
-- One row per live Spending or Holding account of the goal's budget that moved more in than it took back
-- (live entries only, leftover moves included), capped so the rows never add up to more than the goal's
-- balance: the account that moved money in most recently is filled first.
create function private.goal_sources(p_goal steward.balance_records, p_balance numeric)
returns table (account_id uuid, account_name text, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_left numeric := greatest(p_balance, 0);
  r record;
begin
  for r in
    with halves as (
      select g.direction as goal_dir, g.amount, g.created_at, o.balance_record_id as other_id
      from steward.transactions g
      join steward.transactions o on o.transfer_id = g.transfer_id and o.id <> g.id
      where g.balance_record_id = p_goal.id and g.transfer_id is not null
        and g.deleted_at is null and o.deleted_at is null
    ), per as (
      select h.other_id,
             sum(case h.goal_dir when 'income' then h.amount else -h.amount end) as net,
             max(h.created_at) filter (where h.goal_dir = 'income') as last_in
      from halves h group by h.other_id
    )
    select br.id, br.name, per.net
    from per join steward.balance_records br on br.id = per.other_id
    where br.budget_id = p_goal.budget_id and br.kind in ('account', 'savings')
      and br.archived_at is null and br.deleted_at is null and per.net > 0
    order by per.last_in desc nulls last, br.id
  loop
    exit when v_left <= 0;
    account_id := r.id;
    account_name := r.name;
    amount := least(r.net, v_left);
    v_left := v_left - amount;
    return next;
  end loop;
end $$;
comment on function private.goal_sources(steward.balance_records, numeric) is
  'STEW-199 D-2: the live Spending and Holding accounts a goal''s money came from, net, capped at the balance (most recent first).';
revoke all on function private.goal_sources(steward.balance_records, numeric) from public, anon, authenticated;

-- The goal, checked for the caller: not_allowed, budget_unavailable or goal_unavailable.
create function private.goal_for_delete(p_goal uuid, p_lock boolean)
returns steward.balance_records
language plpgsql security definer set search_path = '' as $$
declare
  v_goal steward.balance_records;
  v_budget steward.budgets;
begin
  select * into v_goal from steward.balance_records r where r.id = p_goal;
  if not found or not private.can_view_budget(v_goal.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_budget from steward.budgets b where b.id = v_goal.budget_id;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if not private.can_edit_budget(v_goal.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_lock then
    perform 1 from steward.balance_records r where r.id = p_goal for update;
    select * into v_goal from steward.balance_records r where r.id = p_goal;
  end if;
  if v_goal.kind <> 'goal' or v_goal.archived_at is not null or v_goal.deleted_at is not null then
    raise exception 'goal_unavailable' using errcode = 'P0001';
  end if;
  return v_goal;
end $$;
revoke all on function private.goal_for_delete(uuid, boolean) from public, anon, authenticated;

create function private.goal_balance(p_goal uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select br.opening_balance + coalesce(sum(case t.direction when 'income' then t.amount else -t.amount end)
                                         filter (where t.id is not null and t.deleted_at is null), 0)
  from steward.balance_records br
  left join steward.transactions t on t.balance_record_id = br.id
  where br.id = p_goal
  group by br.id
$$;
revoke all on function private.goal_balance(uuid) from public, anon, authenticated;

-- The preview as one JSON value; its fingerprint is what delete_goal checks (reviewer's condition 3).
create function private.goal_delete_view(p_goal steward.balance_records)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_balance numeric := private.goal_balance(p_goal.id);
  v_sources jsonb;
  v_sum numeric;
  v_has_account boolean;
begin
  select coalesce(jsonb_agg(jsonb_build_object('account_id', s.account_id, 'name', s.account_name, 'amount', s.amount)
                            order by s.amount desc, s.account_id), '[]'::jsonb),
         coalesce(sum(s.amount), 0)
    into v_sources, v_sum
    from private.goal_sources(p_goal, v_balance) s;
  select exists (select 1 from steward.balance_records r
                 where r.budget_id = p_goal.budget_id and r.kind in ('account', 'savings')
                   and r.archived_at is null and r.deleted_at is null)
    into v_has_account;
  return jsonb_build_object(
    'goal_id', p_goal.id,
    'name', p_goal.name,
    'balance', v_balance,
    'sources', v_sources,
    'rest', v_balance - v_sum,
    'has_account', v_has_account,
    'fingerprint', md5(v_balance::text || '|' || v_sources::text));
end $$;
revoke all on function private.goal_delete_view(steward.balance_records) from public, anon, authenticated;

-- 2. The preview the phone shows before asking (D-2, D-4) ---------------------------------------------
create function steward.goal_delete_preview(p_goal uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return private.goal_delete_view(private.goal_for_delete(p_goal, false));
end $$;
comment on function steward.goal_delete_preview(uuid) is
  'STEW-199: what deleting a goal would move: balance, the accounts its money came from (net), the rest, whether the budget has a live account, and a fingerprint for delete_goal. Raises not_allowed, budget_unavailable, goal_unavailable.';
revoke all on function steward.goal_delete_preview(uuid) from public, anon;
grant execute on function steward.goal_delete_preview(uuid) to authenticated;

-- 3. Delete: move the money, then soft-delete the goal (D-3) --------------------------------------------
create function steward.delete_goal(p_goal uuid, p_mode text, p_to uuid default null, p_fingerprint text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_goal steward.balance_records;
  v_to steward.balance_records;
  v_view jsonb;
  v_balance numeric;
  v_rest numeric;
  v_today date;
  v_moves jsonb := '[]'::jsonb;
  v_owner steward.people;
  v_me uuid := (select c.person_id from private.current_person() c limit 1);
  v_me_name text;
  s record;
begin
  if p_mode is null or p_mode not in ('sources', 'one') then
    raise exception 'mode_invalid' using errcode = 'P0001';
  end if;
  v_goal := private.goal_for_delete(p_goal, true);

  -- Every account money could go to is locked in id order, so moves on this budget run one at a time.
  perform 1 from steward.balance_records r
    where r.budget_id = v_goal.budget_id and r.kind in ('account', 'savings') and r.deleted_at is null
    order by r.id for update;

  -- The amounts the person saw (reviewer's condition 3).
  v_view := private.goal_delete_view(v_goal);
  if p_fingerprint is null or p_fingerprint <> v_view ->> 'fingerprint' then
    raise exception 'goal_changed' using errcode = 'P0001';
  end if;
  v_balance := (v_view ->> 'balance')::numeric;
  v_rest := (v_view ->> 'rest')::numeric;

  if v_balance > 0 and (p_mode = 'one' or v_rest > 0) then
    if p_to is null and p_mode = 'one' then
      raise exception 'account_unavailable' using errcode = 'P0001';
    elsif p_to is null then
      raise exception 'rest_needs_account' using errcode = 'P0001';
    end if;
    select * into v_to from steward.balance_records r where r.id = p_to;
    if v_to.id is null or v_to.budget_id <> v_goal.budget_id or v_to.kind not in ('account', 'savings')
       or v_to.archived_at is not null or v_to.deleted_at is not null then
      raise exception 'account_unavailable' using errcode = 'P0001';
    end if;
  end if;

  select (now() at time zone h.time_zone)::date into v_today from steward.households h where h.id = v_goal.household_id;

  if v_balance > 0 then
    if p_mode = 'sources' then
      for s in select (e ->> 'account_id')::uuid as id, e ->> 'name' as name, (e ->> 'amount')::numeric as amount
               from jsonb_array_elements(v_view -> 'sources') e loop
        perform private.goal_delete_move(v_goal, s.id, s.amount, v_today);
        v_moves := v_moves || jsonb_build_object('name', s.name, 'amount', s.amount);
      end loop;
      if v_rest > 0 then
        perform private.goal_delete_move(v_goal, v_to.id, v_rest, v_today);
        v_moves := v_moves || jsonb_build_object('name', v_to.name, 'amount', v_rest);
      end if;
    else
      perform private.goal_delete_move(v_goal, v_to.id, v_balance, v_today);
      v_moves := v_moves || jsonb_build_object('name', v_to.name, 'amount', v_balance);
    end if;
  end if;

  if private.goal_balance(v_goal.id) <> 0 then
    raise exception 'goal_not_empty' using errcode = 'P0001';
  end if;
  update steward.balance_records r set deleted_at = now() where r.id = v_goal.id;

  -- A parent deleting a child's goal tells the child (reviewer's condition 2); deleting your own tells no one.
  select o.* into v_owner from steward.budgets b join steward.people o on o.id = b.owner_person_id
    where b.id = v_goal.budget_id;
  if v_owner.id is not null and v_owner.role = 'child' and v_owner.id is distinct from v_me then
    select p.display_name into v_me_name from steward.people p where p.id = v_me;
    insert into steward.notices (household_id, recipient_person_id, kind, payload)
    values (v_goal.household_id, v_owner.id, 'goal_deleted',
            jsonb_build_object('goal_name', v_goal.name, 'budget_id', v_goal.budget_id, 'deleted_by', v_me, 'deleted_by_name', v_me_name,
                               'balance', v_balance, 'moves', v_moves));
  end if;

  return jsonb_build_object('balance', v_balance, 'moves', v_moves);
end $$;
comment on function steward.delete_goal(uuid, text, uuid, text) is
  'STEW-199: moves a goal''s money back to where it came from (p_mode sources, the rest to p_to) or all to p_to (one), then soft-deletes the goal. p_fingerprint must match goal_delete_preview. Raises not_allowed, budget_unavailable, goal_unavailable, mode_invalid, goal_changed, account_unavailable, rest_needs_account, goal_not_empty.';
revoke all on function steward.delete_goal(uuid, text, uuid, text) from public, anon;
grant execute on function steward.delete_goal(uuid, text, uuid, text) to authenticated;

-- One move out of the goal, as move_money writes it (STEW-168 texts), dated today.
create function private.goal_delete_move(p_goal steward.balance_records, p_to uuid, p_amount numeric, p_today date)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_to steward.balance_records;
  v_texts record;
  v_transfer uuid := gen_random_uuid();
begin
  select * into v_to from steward.balance_records r where r.id = p_to;
  select * into v_texts from private.move_texts(p_goal, v_to);
  insert into steward.transactions
    (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
  values
    (p_goal.household_id, p_goal.budget_id, p_goal.id, 'expense', p_amount, v_texts.o_from_text, p_today, v_transfer),
    (p_goal.household_id, p_goal.budget_id, v_to.id, 'income', p_amount, v_texts.o_to_text, p_today, v_transfer);
end $$;
revoke all on function private.goal_delete_move(steward.balance_records, uuid, numeric, date) from public, anon, authenticated;
