-- S2.6 Audit history (documentation/dips/DIP-S2.6.md). One-time DDL; no user input.
-- Triggers write one row for each listed change; nobody may change or delete a row while
-- its household exists.

-- 1. Type ------------------------------------------------------------------------------
create type public.audit_kind as enum (
  'visibility_changed', 'owner_changed', 'role_changed', 'person_status_changed',
  'child_budget_edit', 'request_decided'
);

-- 2. Table -----------------------------------------------------------------------------
-- budget_id, actor_person_id and row_id have no foreign key: history outlives the rows it
-- describes, and a key's ON DELETE action would change or delete history (D-3).
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  budget_id uuid,
  actor_person_id uuid,
  kind public.audit_kind not null,
  table_name text not null
    constraint audit_events_table_name check (table_name in (
      'households', 'people', 'purchase_requests', 'transactions', 'balance_records', 'budget_lines')),
  row_id uuid not null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  constraint audit_events_has_value check (before is not null or after is not null),
  constraint audit_events_budget_kinds check (
    (kind in ('child_budget_edit', 'request_decided')) = (budget_id is not null))
);
create index audit_events_household_created_idx on public.audit_events (household_id, created_at);
create index audit_events_budget_idx on public.audit_events (budget_id) where budget_id is not null;
comment on table public.audit_events is 'Append-only history (FC-32): who (actor_person_id; null when no person was signed in), what (kind, table_name, row_id), when (created_at), the old and new value (before, after) and the household. Rows go only with their household.';

-- 3. Append-only ------------------------------------------------------------------------
create function private.guard_audit_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE'
     and not exists (select 1 from public.households h where h.id = old.household_id) then
    return old;  -- the household itself is being deleted (cascade; AC4)
  end if;
  raise exception 'audit_append_only' using errcode = 'P0001';
end $$;
comment on function private.guard_audit_events() is 'Refuses every update, and every delete while the row''s household exists (D-4).';

create trigger audit_events_append_only
  before update or delete on public.audit_events
  for each row execute function private.guard_audit_events();

create function private.refuse_audit_truncate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'audit_append_only' using errcode = 'P0001';
end $$;
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement execute function private.refuse_audit_truncate();

-- 4. Writing a row ------------------------------------------------------------------------
create function private.write_audit_event(
  p_household_id uuid, p_budget_id uuid, p_actor uuid, p_kind public.audit_kind,
  p_table text, p_row_id uuid, p_before jsonb, p_after jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_before is not distinct from p_after then
    return;  -- none of the recorded columns changed
  end if;
  if not exists (select 1 from public.households h where h.id = p_household_id) then
    return;  -- the household is being deleted
  end if;
  insert into public.audit_events (household_id, budget_id, actor_person_id, kind, table_name, row_id, before, after)
  values (p_household_id, p_budget_id, p_actor, p_kind, p_table, p_row_id, p_before, p_after);
end $$;
comment on function private.write_audit_event(uuid, uuid, uuid, public.audit_kind, text, uuid, jsonb, jsonb) is 'Inserts one history row; skips when nothing recorded changed or the household is gone.';

-- 5. Household and people changes (household-level rows, budget_id null) ------------------
create function private.audit_household_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.current_person_id(new.id);
begin
  if old.parent_visibility is distinct from new.parent_visibility then
    perform private.write_audit_event(new.id, null, v_actor, 'visibility_changed', 'households', new.id,
      jsonb_build_object('parent_visibility', old.parent_visibility),
      jsonb_build_object('parent_visibility', new.parent_visibility));
  end if;
  if old.owner_person_id is distinct from new.owner_person_id then
    perform private.write_audit_event(new.id, null, v_actor, 'owner_changed', 'households', new.id,
      jsonb_build_object('owner_person_id', old.owner_person_id),
      jsonb_build_object('owner_person_id', new.owner_person_id));
  end if;
  return null;
end $$;
create trigger households_audit
  after update of parent_visibility, owner_person_id on public.households
  for each row execute function private.audit_household_change();

create function private.audit_person_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.current_person_id(new.household_id);
begin
  if old.role is distinct from new.role then
    perform private.write_audit_event(new.household_id, null, v_actor, 'role_changed', 'people', new.id,
      jsonb_build_object('role', old.role), jsonb_build_object('role', new.role));
  end if;
  if old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at then
    perform private.write_audit_event(new.household_id, null, v_actor, 'person_status_changed', 'people', new.id,
      jsonb_build_object('status', old.status, 'deleted_at', old.deleted_at),
      jsonb_build_object('status', new.status, 'deleted_at', new.deleted_at));
  end if;
  return null;
end $$;
create trigger people_audit
  after update of role, status, deleted_at on public.people
  for each row execute function private.audit_person_change();

-- 6. Purchase request decisions -----------------------------------------------------------
create function private.audit_request_decision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.write_audit_event(new.household_id, new.budget_id,
    private.current_person_id(new.household_id), 'request_decided', 'purchase_requests', new.id,
    jsonb_build_object('status', old.status),
    jsonb_build_object('status', new.status, 'decided_by', new.decided_by, 'decided_at', new.decided_at));
  return null;
end $$;
create trigger purchase_requests_audit
  after update of status on public.purchase_requests
  for each row
  when (old.status = 'pending' and new.status in ('approved', 'declined'))
  execute function private.audit_request_decision();

-- 7. Parent edits in a child's budget -------------------------------------------------------
-- The signed-in person when they are a parent changing a child's personal budget; else null.
create function private.parent_editing_child_budget(p_budget_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select me.id
  from public.budgets b
  join public.people o on o.id = b.owner_person_id and o.role = 'child'
  join public.people me on me.id = private.current_person_id(b.household_id) and me.role = 'parent'
  where b.id = p_budget_id
    and b.kind = 'personal'
    and me.id <> o.id
$$;
comment on function private.parent_editing_child_budget(uuid) is 'The signed-in parent when the budget is a child''s personal budget; null otherwise.';

-- Recorded columns only, never transaction text (Backlog S2.6 §7; D-6).
create function private.audit_record(p_table text, p_row jsonb) returns jsonb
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
  end
$$;

create function private.audit_child_budget_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_budget uuid;
  v_actor uuid;
begin
  if tg_table_name = 'budget_lines' then
    select p.budget_id into v_budget from public.periods p where p.id = (v_row ->> 'period_id')::uuid;
  else
    v_budget := (v_row ->> 'budget_id')::uuid;
  end if;
  v_actor := private.parent_editing_child_budget(v_budget);
  if v_actor is not null then
    perform private.write_audit_event((v_row ->> 'household_id')::uuid, v_budget, v_actor,
      'child_budget_edit', tg_table_name, (v_row ->> 'id')::uuid,
      private.audit_record(tg_table_name, case when tg_op = 'INSERT' then null else to_jsonb(old) end),
      private.audit_record(tg_table_name, case when tg_op = 'DELETE' then null else to_jsonb(new) end));
  end if;
  return null;
end $$;
comment on function private.audit_child_budget_edit() is 'Records an insert, update or delete by a parent in a child''s personal budget (ATD §3.7).';

create trigger transactions_audit
  after insert or update or delete on public.transactions
  for each row execute function private.audit_child_budget_edit();
create trigger balance_records_audit
  after insert or update or delete on public.balance_records
  for each row execute function private.audit_child_budget_edit();
create trigger budget_lines_audit
  after insert or update or delete on public.budget_lines
  for each row execute function private.audit_child_budget_edit();

revoke all on function private.guard_audit_events() from public, anon, authenticated;
revoke all on function private.refuse_audit_truncate() from public, anon, authenticated;
revoke all on function private.write_audit_event(uuid, uuid, uuid, public.audit_kind, text, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.audit_household_change() from public, anon, authenticated;
revoke all on function private.audit_person_change() from public, anon, authenticated;
revoke all on function private.audit_request_decision() from public, anon, authenticated;
revoke all on function private.parent_editing_child_budget(uuid) from public, anon, authenticated;
revoke all on function private.audit_record(text, jsonb) from public, anon, authenticated;
revoke all on function private.audit_child_budget_edit() from public, anon, authenticated;

-- 8. Access (AC3; same grant pattern as DIP-S2.4 D-4) ------------------------------------
alter table public.audit_events enable row level security;
revoke all on table public.audit_events from anon, authenticated;
grant select on table public.audit_events to anon, authenticated;

-- The household's parents only (ATD §3.7; DVP row 11 item 3), and rows about a budget only when
-- the reader can see that budget under S2.4 (AC3).
create policy audit_events_read on public.audit_events for select to authenticated
  using (
    exists (select 1 from private.current_person() me
            where me.household_id = audit_events.household_id and me.role = 'parent')
    and (budget_id is null or private.can_view_budget(budget_id))
  );
