-- S7.5 Approve or decline requests (DIP-S7.5 D-1, D-2).
-- A parent who can edit the child's budget answers a pending request. Approve records what was
-- approved on the request and adds exactly one expense, tagged approved and created by that parent
-- (set_transaction_approval and set_transaction_people do the tagging). Decline spends nothing.
-- History is written by the existing triggers (request_decided on the request, the expense's own
-- row). The row lock and the pending check make the second answer fail (AC4).

-- The checks both answers share: the request exists and its budget is one the caller can see,
-- the caller is a parent who can edit that budget, and the request is still pending (locked).
create function private.lock_request_to_answer(p_request_id uuid) returns public.purchase_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_request public.purchase_requests;
  v_me record;
begin
  select * into v_request from public.purchase_requests r where r.id = p_request_id;
  if not found or not private.can_view_budget(v_request.budget_id) then
    raise exception 'request_not_found' using errcode = 'P0001';
  end if;

  select * into v_me from private.current_person() limit 1;
  if v_me.person_id is null or v_me.role <> 'parent' or v_me.household_id <> v_request.household_id
     or not private.can_edit_budget(v_request.budget_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_request from public.purchase_requests r where r.id = p_request_id for update;
  if v_request.status <> 'pending' then
    raise exception 'request_not_pending' using errcode = 'P0001';
  end if;
  return v_request;
end $$;
comment on function private.lock_request_to_answer(uuid) is 'S7.5: the pending request, locked, when the caller is a parent who can edit its budget. request_not_found, not_allowed or request_not_pending otherwise.';
revoke all on function private.lock_request_to_answer(uuid) from public, anon, authenticated;

create function public.approve_purchase_request(p_request_id uuid, p_category_id uuid, p_balance_record_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_request public.purchase_requests;
  v_me uuid;
  v_today date;
  v_transaction uuid := gen_random_uuid();
begin
  v_request := private.lock_request_to_answer(p_request_id);
  v_me := private.current_person_id(v_request.household_id);

  perform 1 from public.budgets b
    where b.id = v_request.budget_id and b.archived_at is null and b.deleted_at is null;
  if not found then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;

  perform 1 from public.balance_records r
    where r.id = p_balance_record_id
      and r.budget_id = v_request.budget_id
      and r.kind in ('account', 'savings')
      and r.archived_at is null
      and r.deleted_at is null;
  if not found then
    raise exception 'account_unavailable' using errcode = 'P0001';
  end if;

  if p_category_id is not null then
    perform 1 from public.categories c
      where c.id = p_category_id and c.household_id = v_request.household_id and c.deleted_at is null;
    if not found then
      raise exception 'category_unavailable' using errcode = 'P0001';
    end if;
  end if;

  update public.purchase_requests
    set status = 'approved', decided_by = v_me, decided_at = now(),
        category_id = p_category_id, balance_record_id = p_balance_record_id
    where id = v_request.id;

  select (now() at time zone h.time_zone)::date into v_today
    from public.households h where h.id = v_request.household_id;

  insert into public.transactions
    (id, household_id, budget_id, balance_record_id, category_id, direction, amount, description,
     occurred_on, source, purchase_request_id)
  values
    (v_transaction, v_request.household_id, v_request.budget_id, p_balance_record_id, p_category_id,
     'expense', v_request.amount, v_request.description, v_today, 'request', v_request.id);

  return jsonb_build_object('id', v_request.id, 'status', 'approved', 'transaction_id', v_transaction);
end $$;
comment on function public.approve_purchase_request(uuid, uuid, uuid) is 'A parent who can edit the child''s budget approves a pending request (S7.5): records the category and account approved and adds one expense tagged approved by them. request_not_found, not_allowed, request_not_pending, budget_unavailable, account_unavailable, category_unavailable.';

create function public.decline_purchase_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_request public.purchase_requests;
begin
  v_request := private.lock_request_to_answer(p_request_id);
  update public.purchase_requests
    set status = 'declined', decided_by = private.current_person_id(v_request.household_id), decided_at = now()
    where id = v_request.id;
  return jsonb_build_object('id', v_request.id, 'status', 'declined');
end $$;
comment on function public.decline_purchase_request(uuid) is 'A parent who can edit the child''s budget declines a pending request (S7.5). Nothing is spent. request_not_found, not_allowed, request_not_pending.';

revoke all on function public.approve_purchase_request(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.approve_purchase_request(uuid, uuid, uuid) to authenticated;
revoke all on function public.decline_purchase_request(uuid) from public, anon, authenticated;
grant execute on function public.decline_purchase_request(uuid) to authenticated;
