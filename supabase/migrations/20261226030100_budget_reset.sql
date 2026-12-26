-- STEW-200 Reset one member's budget, with Undo (documentation/dips/DIP-STEW-200.md; approved Dec 26 with
-- B-1 (a), B-2 (a), B-3 (a) and the reviewer's conditions: archive only this budget's half of a pair that spans
-- two budgets; undo ends when anyone adds an entry or adds or changes an account or goal (opening balances
-- included) after the reset; undo brings back only what the reset archived). One-time DDL; no user input.

-- 1. Which reset archived an entry -------------------------------------------------------------------
alter table steward.transactions add column reset_id uuid;
comment on column steward.transactions.reset_id is
  'STEW-200: set by reset_budget() on the entries it archived, cleared by undo_budget_reset(). Never granted to clients.';
create index transactions_reset_id_idx on steward.transactions (reset_id) where reset_id is not null;

-- 2. The resets and the opening balances they set to 0 ------------------------------------------------
create table private.budget_resets (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  household_id uuid not null references steward.households (id) on delete cascade,
  budget_id uuid not null references steward.budgets (id) on delete cascade,
  reset_by uuid,
  reset_at timestamptz not null default now(),
  counts jsonb not null,
  records_fingerprint text not null default '',
  undone_at timestamptz,
  undone_by uuid
);
comment on table private.budget_resets is
  'STEW-200: one row per budget reset. records_fingerprint is the budget''s accounts and goals right after the reset; undo ends once it differs (reviewer''s condition 2).';
create index budget_resets_budget_idx on private.budget_resets (budget_id, seq desc);

create table private.budget_reset_openings (
  reset_id uuid not null references private.budget_resets (id) on delete cascade,
  balance_record_id uuid not null references steward.balance_records (id) on delete cascade,
  old_opening numeric(12, 2) not null,
  primary key (reset_id, balance_record_id)
);
comment on table private.budget_reset_openings is 'STEW-200: the opening balances a reset set to 0, put back by undo.';
revoke all on table private.budget_resets, private.budget_reset_openings from public, anon, authenticated;

-- 3. A client can't change or restore an entry a reset archived (D-4) ----------------------------------
-- Runs with the caller's rights, like the goal-move lock: reset_budget() and undo_budget_reset() run as the
-- owner and pass.
create function private.refuse_reset_entry_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.reset_id is not null and current_user in ('authenticated', 'anon') then
    raise exception 'reset_entry' using errcode = 'P0001';
  end if;
  return new;
end $$;
comment on function private.refuse_reset_entry_change() is
  'STEW-200 D-4: raises reset_entry when a client changes or restores an entry a budget reset archived; Undo reset brings it back.';
revoke all on function private.refuse_reset_entry_change() from public, anon, authenticated;
create trigger transactions_reset_lock
  before update on steward.transactions
  for each row execute function private.refuse_reset_entry_change();

-- 4. History can name a reset ---------------------------------------------------------------------------
alter table steward.audit_events
  drop constraint audit_events_table_name,
  add constraint audit_events_table_name check (table_name in (
    'households', 'people', 'purchase_requests', 'transactions', 'balance_records', 'budget_lines',
    'allowance_schedules', 'transaction_splits', 'budgets')),
  drop constraint audit_events_budget_kinds,
  add constraint audit_events_budget_kinds check (
    (kind in ('child_budget_edit', 'request_decided', 'budget_reset', 'budget_reset_undone')) = (budget_id is not null));

-- 5. Who may reset (D-1, B-1 (a)) -----------------------------------------------------------------------
-- The budget's own person when an adult; a parent for a child under 18 while they may edit that budget.
-- Never the household budget, another adult's budget, or a child under 18 on their own.
create function private.may_reset_budget(p_budget steward.budgets) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p_budget.kind = 'personal' and (
      (p_budget.owner_person_id = me.person_id and not private.is_minor(me.person_id))
      or (me.role = 'parent' and p_budget.owner_person_id <> me.person_id
          and private.is_minor(p_budget.owner_person_id) and private.can_edit_budget(p_budget.id)))
    from private.current_person() me
    where me.household_id = p_budget.household_id
  ), false)
$$;
revoke all on function private.may_reset_budget(steward.budgets) from public, anon, authenticated;

-- The budget, checked for the caller: not_allowed, budget_unavailable or household_budget. p_undo is for
-- undo_budget_reset (STEW-201 lets the owner undo a Household budget reset whatever the members' budgets hold).
create function private.budget_for_reset(p_budget uuid, p_lock boolean, p_undo boolean default false) returns steward.budgets
language plpgsql security definer set search_path = '' as $$
declare
  v_budget steward.budgets;
begin
  select * into v_budget from steward.budgets b where b.id = p_budget;
  if not found or not private.can_view_budget(p_budget) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null then
    raise exception 'budget_unavailable' using errcode = 'P0001';
  end if;
  if v_budget.kind = 'household' then
    raise exception 'household_budget' using errcode = 'P0001';
  end if;
  if not private.may_reset_budget(v_budget) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_lock then
    perform 1 from steward.budgets b where b.id = p_budget for update;
  end if;
  return v_budget;
end $$;
revoke all on function private.budget_for_reset(uuid, boolean, boolean) from public, anon, authenticated;

-- The budget's accounts, holding accounts and goals as one value: any add or change after a reset ends undo.
create function private.budget_records_fingerprint(p_budget uuid) returns text
language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(concat_ws('|', r.id, r.kind, r.name, r.opening_balance, r.target_amount, r.target_date,
                                           r.is_main_spending, r.archived_at, r.deleted_at), ',' order by r.id), ''))
  from steward.balance_records r
  where r.budget_id = p_budget
$$;
revoke all on function private.budget_records_fingerprint(uuid) from public, anon, authenticated;

-- What a reset would do now (D-5): counts, balances and the fingerprint reset_budget() checks.
create function private.budget_reset_counts(p_budget uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with live as (
    select t.id, t.amount, t.direction, t.balance_record_id, t.transfer_id
    from steward.transactions t
    where t.budget_id = p_budget and t.deleted_at is null
  ), recs as (
    select r.id, r.opening_balance
           + coalesce((select sum(case l.direction when 'income' then l.amount else -l.amount end)
                       from live l where l.balance_record_id = r.id), 0) as balance
    from steward.balance_records r
    where r.budget_id = p_budget and r.deleted_at is null
  )
  select jsonb_build_object(
    'entries', (select count(*) from live),
    'moves', (select count(distinct l.transfer_id) from live l where l.transfer_id is not null),
    'records', (select count(*) from recs),
    'balance', (select coalesce(sum(balance), 0) from recs),
    'fingerprint', md5(
      coalesce((select string_agg(concat_ws(':', l.id, l.amount, l.direction, l.balance_record_id), ',' order by l.id) from live l), '')
      || '|' || private.budget_records_fingerprint(p_budget)))
$$;
revoke all on function private.budget_reset_counts(uuid) from public, anon, authenticated;

-- Why the latest reset can't be undone, or null when it can (D-3, B-2 (a), reviewer's condition 2).
-- Every entry the reset archived is no longer live, so any live manual or request entry created at or after
-- the reset's time was added after it.
create function private.budget_undo_blocker(p_reset private.budget_resets) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_reset.id is null or p_reset.undone_at is not null then 'nothing_to_undo'
    when exists (select 1 from steward.transactions t
                 where t.budget_id = p_reset.budget_id and t.deleted_at is null
                   and t.source in ('manual', 'request') and t.created_at >= p_reset.reset_at) then 'undo_ended'
    when private.budget_records_fingerprint(p_reset.budget_id) <> p_reset.records_fingerprint then 'undo_ended'
    else null
  end
$$;
revoke all on function private.budget_undo_blocker(private.budget_resets) from public, anon, authenticated;

create function private.latest_budget_reset(p_budget uuid) returns private.budget_resets
language sql stable security definer set search_path = '' as $$
  select * from private.budget_resets r where r.budget_id = p_budget order by r.seq desc limit 1
$$;
revoke all on function private.latest_budget_reset(uuid) from public, anon, authenticated;

create function private.person_name(p_person uuid) returns text
language sql stable security definer set search_path = '' as $$
  select p.display_name from steward.people p where p.id = p_person
$$;
revoke all on function private.person_name(uuid) from public, anon, authenticated;

-- Who gets a notice when the caller resets or undoes this budget: its person, when that isn't the caller.
create function private.budget_reset_recipients(p_budget steward.budgets, p_me uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p_budget.owner_person_id where p_budget.owner_person_id is not null and p_budget.owner_person_id <> p_me
$$;
revoke all on function private.budget_reset_recipients(steward.budgets, uuid) from public, anon, authenticated;

-- 6. The preview the phone shows before asking (D-5, D-6) ------------------------------------------------
-- Anyone who can see the budget gets an answer; can_reset says whether they may reset or undo it.
create function steward.budget_reset_preview(p_budget uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_budget steward.budgets;
  v_me uuid := (select c.person_id from private.current_person() c limit 1);
  v_reset private.budget_resets;
  v_blocker text;
begin
  select * into v_budget from steward.budgets b where b.id = p_budget;
  if not found or not private.can_view_budget(p_budget) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_budget.archived_at is not null or v_budget.deleted_at is not null or not private.may_reset_budget(v_budget) then
    return jsonb_build_object('budget_id', p_budget, 'can_reset', false, 'can_undo', false);
  end if;
  v_reset := private.latest_budget_reset(p_budget);
  v_blocker := private.budget_undo_blocker(v_reset);
  return private.budget_reset_counts(p_budget) || jsonb_build_object(
    'budget_id', p_budget,
    'can_reset', true,
    'own', coalesce(v_budget.owner_person_id = v_me, false),
    'owner_name', coalesce(private.person_name(v_budget.owner_person_id), ''),
    'notifies_owner', exists (select 1 from private.budget_reset_recipients(v_budget, v_me)),
    'can_undo', v_blocker is null,
    'last_reset', case when v_reset.id is null then null else jsonb_build_object(
      'reset_at', v_reset.reset_at, 'reset_by_name', private.person_name(v_reset.reset_by),
      'counts', v_reset.counts, 'undone', v_reset.undone_at is not null) end);
end $$;
comment on function steward.budget_reset_preview(uuid) is
  'STEW-200: whether the caller may reset this budget and, if so, the counts (entries, moves, records, balance), whose it is, whether the owner gets a notice, whether the latest reset can be undone, and a fingerprint for reset_budget. Raises not_allowed.';
revoke all on function steward.budget_reset_preview(uuid) from public, anon;
grant execute on function steward.budget_reset_preview(uuid) to authenticated;

-- 7. Reset (D-2) -------------------------------------------------------------------------------------------
create function steward.reset_budget(p_budget uuid, p_fingerprint text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_budget steward.budgets;
  v_me uuid := (select c.person_id from private.current_person() c limit 1);
  v_now jsonb;
  v_counts jsonb;
  v_reset uuid;
begin
  v_budget := private.budget_for_reset(p_budget, true);
  v_now := private.budget_reset_counts(p_budget);
  if p_fingerprint is distinct from v_now ->> 'fingerprint' then
    raise exception 'budget_changed' using errcode = 'P0001';
  end if;
  if (v_now ->> 'entries')::int = 0
     and not exists (select 1 from steward.balance_records r
                     where r.budget_id = p_budget and r.deleted_at is null and r.opening_balance <> 0) then
    raise exception 'budget_empty' using errcode = 'P0001';
  end if;
  v_counts := v_now - 'fingerprint';

  insert into private.budget_resets (household_id, budget_id, reset_by, counts)
  values (v_budget.household_id, p_budget, v_me, v_counts)
  returning id into v_reset;

  -- Every account, holding account and goal to 0; the old openings are kept for undo.
  insert into private.budget_reset_openings (reset_id, balance_record_id, old_opening)
  select v_reset, r.id, r.opening_balance
  from steward.balance_records r
  where r.budget_id = p_budget and r.deleted_at is null and r.opening_balance <> 0;
  update steward.balance_records r set opening_balance = 0
  where r.budget_id = p_budget and r.deleted_at is null and r.opening_balance <> 0;

  -- Every live entry of this budget only: the other half of a pair in another budget stays (condition 1).
  update steward.transactions t set deleted_at = now(), reset_id = v_reset
  where t.budget_id = p_budget and t.deleted_at is null;

  update private.budget_resets r set records_fingerprint = private.budget_records_fingerprint(p_budget)
  where r.id = v_reset;

  perform private.write_audit_event(v_budget.household_id, p_budget, v_me, 'budget_reset', 'budgets', p_budget,
                                    null, v_counts);
  insert into steward.notices (household_id, recipient_person_id, kind, payload)
  select v_budget.household_id, r, 'budget_reset',
         jsonb_build_object('budget_id', p_budget, 'budget_kind', v_budget.kind, 'by', v_me, 'by_name', private.person_name(v_me),
                            'entries', v_counts -> 'entries', 'records', v_counts -> 'records')
  from private.budget_reset_recipients(v_budget, v_me) r;
  return v_counts || jsonb_build_object('reset_id', v_reset);
end $$;
comment on function steward.reset_budget(uuid, text) is
  'STEW-200: archives every live entry of a personal budget and sets its accounts and goals to 0, keeping the budget and its setup. p_fingerprint must match budget_reset_preview. Raises not_allowed, budget_unavailable, household_budget, budget_changed, budget_empty.';
revoke all on function steward.reset_budget(uuid, text) from public, anon;
grant execute on function steward.reset_budget(uuid, text) to authenticated;

-- 8. Undo (D-3; conditions 2 and 3) ------------------------------------------------------------------------
create function steward.undo_budget_reset(p_budget uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_budget steward.budgets;
  v_me uuid := (select c.person_id from private.current_person() c limit 1);
  v_reset private.budget_resets;
  v_blocker text;
  v_entries int;
begin
  v_budget := private.budget_for_reset(p_budget, true, true);
  v_reset := private.latest_budget_reset(p_budget);
  v_blocker := private.budget_undo_blocker(v_reset);
  if v_blocker is not null then
    raise exception '%', v_blocker using errcode = 'P0001';
  end if;

  update steward.transactions t set deleted_at = null, reset_id = null
  where t.reset_id = v_reset.id and t.budget_id = p_budget;
  get diagnostics v_entries = row_count;

  update steward.balance_records r set opening_balance = o.old_opening
  from private.budget_reset_openings o
  where o.reset_id = v_reset.id and r.id = o.balance_record_id;

  update private.budget_resets r set undone_at = now(), undone_by = v_me where r.id = v_reset.id;

  perform private.write_audit_event(v_budget.household_id, p_budget, v_me, 'budget_reset_undone', 'budgets', p_budget,
                                    v_reset.counts, jsonb_build_object('entries', v_entries));
  insert into steward.notices (household_id, recipient_person_id, kind, payload)
  select v_budget.household_id, r, 'budget_reset_undone',
         jsonb_build_object('budget_id', p_budget, 'budget_kind', v_budget.kind, 'by', v_me, 'by_name', private.person_name(v_me),
                            'entries', v_entries)
  from private.budget_reset_recipients(v_budget, v_me) r;
  return jsonb_build_object('entries', v_entries);
end $$;
comment on function steward.undo_budget_reset(uuid) is
  'STEW-200: brings back the entries and opening balances of the budget''s latest reset while nobody has added an entry or changed an account or goal since. Raises not_allowed, budget_unavailable, household_budget, nothing_to_undo, undo_ended.';
revoke all on function steward.undo_budget_reset(uuid) from public, anon;
grant execute on function steward.undo_budget_reset(uuid) to authenticated;
