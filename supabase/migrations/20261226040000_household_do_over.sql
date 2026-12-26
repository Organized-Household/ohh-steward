-- STEW-201 Household do-over, one member at a time, owner only (documentation/dips/DIP-STEW-201.md; approved Dec 26
-- with B-1 (a), B-2 (a), B-3 (a) and the reviewer's fix: a budget is clear when its latest reset stands with no
-- entry a person added since (automatic entries don't count), or it has no live entries; only active members
-- count). Builds on STEW-200's reset. One-time DDL; no user input.

-- 1. Whether a budget is clear (D-2, reviewer's fix) ---------------------------------------------------------
create function private.budget_is_clear(p_budget uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from steward.balance_records r
                     where r.budget_id = p_budget and r.deleted_at is null and r.opening_balance <> 0)
     and (
       not exists (select 1 from steward.transactions t where t.budget_id = p_budget and t.deleted_at is null)
       or coalesce((
         select z.undone_at is null
            and not exists (select 1 from steward.transactions t
                            where t.budget_id = p_budget and t.deleted_at is null
                              and t.source in ('manual', 'request') and t.created_at >= z.reset_at)
         from private.latest_budget_reset(p_budget) z
         where z.id is not null
       ), false))
$$;
comment on function private.budget_is_clear(uuid) is
  'STEW-201: every opening balance is 0 and either the latest reset stands with no manual or request entry since, or there are no live entries.';
revoke all on function private.budget_is_clear(uuid) from public, anon, authenticated;

-- The live personal budgets of the household's active members other than the owner, in do-over order:
-- children under 18 first, then the other adults, each by name (D-2; reviewer: only active members count).
create function private.do_over_member_budgets(p_household uuid)
returns table (budget_id uuid, person_id uuid, name text, minor boolean, currency text)
language sql stable security definer set search_path = '' as $$
  select b.id, p.id, p.display_name, private.is_minor(p.id), b.currency::text
  from steward.people p
  join steward.households h on h.id = p.household_id
  join steward.budgets b on b.owner_person_id = p.id and b.kind = 'personal'
  where p.household_id = p_household and p.id <> h.owner_person_id
    and p.status = 'active' and p.deleted_at is null
    and b.archived_at is null and b.deleted_at is null
  order by private.is_minor(p.id) desc, p.display_name, p.id
$$;
revoke all on function private.do_over_member_budgets(uuid) from public, anon, authenticated;

create function private.household_members_clear(p_household uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(private.budget_is_clear(m.budget_id)), true)
  from private.do_over_member_budgets(p_household) m
$$;
revoke all on function private.household_members_clear(uuid) from public, anon, authenticated;

-- 2. The Household budget joins STEW-200's reset, for the owner (D-3). reset_budget refuses it until every
-- member is clear (household_not_ready); undo needs only the owner.
create or replace function private.may_reset_budget(p_budget steward.budgets) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when p_budget.kind = 'household' then me.is_owner
      else (p_budget.owner_person_id = me.person_id and not private.is_minor(me.person_id))
        or (me.role = 'parent' and p_budget.owner_person_id <> me.person_id
            and private.is_minor(p_budget.owner_person_id) and private.can_edit_budget(p_budget.id))
    end
    from private.current_person() me
    where me.household_id = p_budget.household_id
  ), false)
$$;

create or replace function private.budget_for_reset(p_budget uuid, p_lock boolean, p_undo boolean default false)
returns steward.budgets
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
  if not private.may_reset_budget(v_budget) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_budget.kind = 'household' and not p_undo and not private.household_members_clear(v_budget.household_id) then
    raise exception 'household_not_ready' using errcode = 'P0001';
  end if;
  if p_lock then
    perform 1 from steward.budgets b where b.id = p_budget for update;
  end if;
  return v_budget;
end $$;

-- Every other active parent hears about a Household budget reset: parents are who can see that budget (D-3).
create or replace function private.budget_reset_recipients(p_budget steward.budgets, p_me uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p_budget.owner_person_id where p_budget.owner_person_id is not null and p_budget.owner_person_id <> p_me
  union all
  select p.id from steward.people p
  where p_budget.kind = 'household' and p.household_id = p_budget.household_id and p.id <> p_me
    and p.role = 'parent' and p.status = 'active' and p.deleted_at is null
$$;

-- 3. The steps, for the owner (D-4) ----------------------------------------------------------------------------
-- Names, currency and whether each budget is clear; never amounts or counts, so the owner learns nothing more about a
-- budget they can't see.
create function steward.household_do_over_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me record;
  v_household uuid;
  v_steps jsonb := '[]'::jsonb;
  v_home steward.budgets;
  v_own steward.budgets;
begin
  select * into v_me from private.current_person() c limit 1;
  if not found or not v_me.is_owner then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  v_household := v_me.household_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', case when m.minor then 'child' else 'adult' end,
           'budget_id', m.budget_id, 'name', m.name, 'currency', m.currency, 'clear', private.budget_is_clear(m.budget_id))
           order by m.minor desc, m.name, m.person_id), '[]'::jsonb)
    into v_steps
    from private.do_over_member_budgets(v_household) m;

  select * into v_home from steward.budgets b
    where b.household_id = v_household and b.kind = 'household' and b.archived_at is null and b.deleted_at is null;
  if v_home.id is not null then
    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'kind', 'household', 'budget_id', v_home.id, 'name', null, 'currency', v_home.currency,
      'clear', private.budget_is_clear(v_home.id)));
  end if;

  select * into v_own from steward.budgets b
    where b.owner_person_id = v_me.person_id and b.kind = 'personal' and b.archived_at is null and b.deleted_at is null;
  if v_own.id is not null then
    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'kind', 'owner', 'budget_id', v_own.id, 'name', private.person_name(v_me.person_id), 'currency', v_own.currency,
      'clear', private.budget_is_clear(v_own.id)));
  end if;

  return jsonb_build_object('steps', v_steps, 'members_clear', private.household_members_clear(v_household));
end $$;
comment on function steward.household_do_over_status() is
  'STEW-201: the household do-over steps in order (children under 18, other adults, the Household budget, the owner), each with its budget, name and whether it is clear. Owner only; raises not_allowed.';
revoke all on function steward.household_do_over_status() from public, anon;
grant execute on function steward.household_do_over_status() to authenticated;
