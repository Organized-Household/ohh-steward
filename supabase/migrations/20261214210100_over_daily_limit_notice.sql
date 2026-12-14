-- S7.3 Daily spending limit and "not approved" (documentation/dips/DIP-S7.3.md B-2 (a)).
-- One-time DDL; no user input. Parents see an over-limit entry on Home as a notice:
--   * The marking itself is unchanged: private.set_transaction_approval() (DIP-S2.3 D-8, DIP-S6.8)
--     still decides "not approved"; it records and never blocks (story boundary).
--   * When an entry becomes not_approved (saved over the limit, or edited until it goes over),
--     each active parent of the household gets one over_daily_limit notice. An edit to an entry
--     that is already not_approved sends nothing new.
--   * The trigger function is private, security definer with a fixed search_path, and not
--     callable by any client role. Notices stay readable only by their recipient (S2.4).

-- 1. The notice's payload --------------------------------------------------------------------
alter table public.notices add constraint notices_over_daily_limit_payload check (
  kind <> 'over_daily_limit'
  or (jsonb_typeof(payload) = 'object'
      and coalesce(jsonb_typeof(payload -> 'transaction_id'), '') = 'string'
      and coalesce(jsonb_typeof(payload -> 'budget_id'), '') = 'string'
      and coalesce(jsonb_typeof(payload -> 'child_person_id'), '') = 'string'
      and coalesce(jsonb_typeof(payload -> 'amount'), '') = 'number'
      and coalesce(jsonb_typeof(payload -> 'occurred_on'), '') = 'string'
      and (payload - array['transaction_id', 'budget_id', 'child_person_id', 'amount', 'occurred_on']) = '{}'::jsonb));
comment on table public.notices is 'In-app notices for one person. visibility_changed: payload {changed_by, old, new}. child_deleted_account: payload {name}. over_daily_limit: payload {transaction_id, budget_id, child_person_id, amount, occurred_on}. created_at is when.';

-- 2. One notice per active parent when an entry becomes not_approved --------------------------
create function private.notify_over_daily_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_child uuid;
begin
  select b.owner_person_id into v_child
    from public.budgets b
    where b.id = new.budget_id;
  if v_child is null then
    return null;
  end if;

  insert into public.notices (household_id, recipient_person_id, kind, payload)
  select p.household_id, p.id, 'over_daily_limit',
         jsonb_build_object(
           'transaction_id', new.id,
           'budget_id', new.budget_id,
           'child_person_id', v_child,
           'amount', new.amount,
           'occurred_on', new.occurred_on)
  from public.people p
  where p.household_id = new.household_id
    and p.role = 'parent'
    and p.status = 'active'
    and p.deleted_at is null;
  return null;
end $$;
comment on function private.notify_over_daily_limit() is 'Leaves an over_daily_limit notice for each active parent when a child''s entry becomes not_approved (DIP-S7.3 B-2).';
revoke all on function private.notify_over_daily_limit() from public, anon, authenticated;

create trigger transactions_over_daily_limit_insert
  after insert on public.transactions
  for each row when (new.approval_status = 'not_approved')
  execute function private.notify_over_daily_limit();
create trigger transactions_over_daily_limit_update
  after update on public.transactions
  for each row when (new.approval_status = 'not_approved' and old.approval_status is distinct from 'not_approved')
  execute function private.notify_over_daily_limit();
