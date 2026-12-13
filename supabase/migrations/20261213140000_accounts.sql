-- S6.7 Accounts and savings (documentation/dips/DIP-S6.7.md B-2, B-3, D-8).
-- One-time DDL; no user input. No grant or policy on any table changes.

-- 1. The caller's visible budgets and whether they may edit each (B-2). -------------------
-- Same pattern as my_person() (S6.1): security definer so it can call the private access
-- functions, filtered by can_view_budget so it returns nothing the caller couldn't read.
create function public.my_budgets()
returns table (
  id uuid,
  kind public.budget_kind,
  name text,
  owner_display_name text,
  owner_role public.person_role,
  is_mine boolean,
  currency char(3),
  archived_at timestamptz,
  can_edit boolean
)
language sql stable security definer set search_path = '' as $$
  select b.id, b.kind, b.name, o.display_name, o.role,
         b.owner_person_id is not distinct from me.person_id and b.owner_person_id is not null,
         b.currency, b.archived_at, private.can_edit_budget(b.id)
  from private.current_person() me
  join public.budgets b on b.household_id = me.household_id
  left join public.people o on o.id = b.owner_person_id
  where b.deleted_at is null
    and private.can_view_budget(b.id)
$$;
comment on function public.my_budgets() is 'The signed-in caller''s visible, not deleted budgets, with whether the caller may edit each (private.can_edit_budget). Nothing for a budget the caller cannot view.';

revoke all on function public.my_budgets() from public, anon, authenticated;
grant execute on function public.my_budgets() to authenticated;

-- 2. A child's first account is their main spending account (B-3). ------------------------
-- Security definer so the lookup sees every row of the budget, whatever the caller may view
-- (reviewer note 1). A transaction lock on the budget makes a second, concurrent first account
-- wait and then come in as an ordinary account instead of meeting the one-main index
-- (reviewer note 2).
create function private.balance_records_main_spending() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_child boolean;
begin
  if tg_op = 'UPDATE' then
    -- Archived: give up the main spot.
    if old.archived_at is null and new.archived_at is not null then
      new.is_main_spending := false;
      return new;
    end if;
    -- Restored: only a child's account may take the spot back, and only when it is free.
    if not (old.archived_at is not null and new.archived_at is null) then
      return new;
    end if;
  end if;

  if new.kind <> 'account' or new.is_main_spending or new.archived_at is not null or new.deleted_at is not null then
    return new;
  end if;

  select o.role = 'child' into v_child
    from public.budgets b
    join public.people o on o.id = b.owner_person_id
    where b.id = new.budget_id and b.kind = 'personal';
  if not coalesce(v_child, false) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('balance_records_main_spending:' || new.budget_id::text, 0));

  if not exists (
    select 1 from public.balance_records br
    where br.budget_id = new.budget_id
      and br.is_main_spending
      and br.archived_at is null
      and br.deleted_at is null
      and br.id <> new.id
  ) then
    new.is_main_spending := true;
  end if;
  return new;
end $$;
comment on function private.balance_records_main_spending() is 'A child''s first live account becomes their main spending account; archiving gives the spot up; restoring takes it back only when free (DIP-S6.7 B-3).';

revoke all on function private.balance_records_main_spending() from public, anon, authenticated;

create trigger balance_records_main_spending
  before insert or update of archived_at on public.balance_records
  for each row execute function private.balance_records_main_spending();
