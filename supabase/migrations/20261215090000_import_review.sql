-- STEW-140 CSV import review list (documentation/dips/DIP-STEW-140.md, B-1 (a), B-2 (a), B-3 (a)).
-- One-time DDL; no user input. Imported rows now wait in a household review list
-- (public.import_rows) instead of going straight into entries. A parent picks categories there
-- and approves rows with public.approve_import_rows, which moves them into entries in one
-- statement and remembers each picked category for the next import (public.category_memory).
-- Only the household's parents can see or change either table.

-- 1. The match key (B-2 (a)) ----------------------------------------------------------------
-- Capitals, digits, the # sign and extra spaces are ignored, so "COSTCO WHOLESALE #1234" and
-- "Costco Wholesale #567" share a key.
create function private.import_match_key(p_description text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(regexp_replace(coalesce(p_description, ''), '[0-9#]', '', 'g'), '\s+', ' ', 'g')));
$$;
comment on function private.import_match_key(text) is 'The key an imported description is matched on: lower case, digits and # removed, spaces collapsed and trimmed (STEW-140 B-2).';
-- Only the definer functions below call it; the view repeats the expression (s2_4: signed-in
-- callers run only the three policy helpers in private).
revoke all on function private.import_match_key(text) from public, anon, authenticated;

-- 2. Remembered categories (D-2) --------------------------------------------------------------
create table public.category_memory (
  household_id uuid not null references public.households (id) on delete cascade,
  direction public.transaction_direction not null,
  match_key text not null,
  category_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (household_id, direction, match_key),
  constraint category_memory_key_length check (char_length(match_key) between 1 and 200),
  constraint category_memory_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id) on delete cascade
);
comment on table public.category_memory is 'The category last picked for an imported description, per household and direction (STEW-140). Written only when rows are approved; read by the household''s parents.';

alter table public.category_memory enable row level security;
revoke all on table public.category_memory from anon, authenticated;
grant select on table public.category_memory to authenticated;
create policy category_memory_parent_read on public.category_memory for select to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));

-- 3. The review list (B-1 (a), D-2) -----------------------------------------------------------
create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  budget_id uuid not null,
  balance_record_id uuid not null,
  occurred_on date not null,
  description text not null,
  amount numeric(12, 2) not null,
  direction public.transaction_direction not null default 'expense',
  category_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint import_rows_amount_range check (amount > 0 and amount <= 1000000),
  constraint import_rows_description_length
    check (char_length(description) between 1 and 200 and char_length(btrim(description)) >= 1),
  constraint import_rows_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint import_rows_record_in_budget foreign key (budget_id, balance_record_id)
    references public.balance_records (budget_id, id) on delete cascade,
  constraint import_rows_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id),
  constraint import_rows_created_by foreign key (household_id, created_by)
    references public.people (household_id, id) on delete set null (created_by)
);
create index import_rows_household_idx on public.import_rows (household_id, created_at);
comment on table public.import_rows is 'Rows read from a CSV file, waiting for a parent to pick categories and approve them into entries (STEW-140). At most 500 per household.';

-- Before a row is saved: who added it, the remembered category when none is picked, and the
-- checks the columns can't make (a live category, a live budget and account, the 500 cap).
create function private.check_import_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := private.current_person_id(new.household_id);
    if new.created_by is null then
      raise exception 'person_required' using errcode = '42501';
    end if;
    if (select count(*) from public.import_rows r where r.household_id = new.household_id) >= 500 then
      raise exception 'import_list_full' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.budgets b
      where b.id = new.budget_id and b.archived_at is null and b.deleted_at is null
    ) or not exists (
      select 1 from public.balance_records a
      where a.id = new.balance_record_id and a.archived_at is null and a.deleted_at is null
    ) then
      raise exception 'account_gone' using errcode = '23503';
    end if;
    if new.category_id is null then
      select m.category_id into new.category_id
      from public.category_memory m
      join public.categories c on c.id = m.category_id and c.deleted_at is null
      where m.household_id = new.household_id
        and m.direction = new.direction
        and m.match_key = private.import_match_key(new.description);
    end if;
  end if;
  if new.category_id is not null and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id)
     and not exists (
       select 1 from public.categories c
       where c.id = new.category_id and c.household_id = new.household_id and c.deleted_at is null
     ) then
    raise exception 'category_gone' using errcode = '23503';
  end if;
  return new;
end;
$$;
comment on function private.check_import_row() is 'Sets who added an import row and its remembered category, and refuses deleted categories, budgets and accounts and a list over 500 rows (STEW-140).';
revoke all on function private.check_import_row() from public, anon, authenticated;

create trigger import_rows_check
  before insert or update on public.import_rows
  for each row execute function private.check_import_row();

alter table public.import_rows enable row level security;
revoke all on table public.import_rows from anon, authenticated;
grant select, delete on table public.import_rows to authenticated;
grant insert (household_id, budget_id, balance_record_id, occurred_on, description, amount, direction, category_id),
  update (category_id) on table public.import_rows to authenticated;

create policy import_rows_parent_read on public.import_rows for select to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy import_rows_parent_insert on public.import_rows for insert to authenticated
  with check (
    household_id = (select me.household_id from private.current_person() me where me.role = 'parent')
    and private.can_edit_budget(budget_id)
  );
create policy import_rows_parent_update on public.import_rows for update to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'))
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy import_rows_parent_delete on public.import_rows for delete to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));

-- 4. The list as the Import page shows it (B-3 (a)) -----------------------------------------
-- A row looks like a copy when the budget already has an entry with the same date, amount,
-- type and match key, or an earlier row in the list does. Runs with the caller's rights, so the
-- match key is written out here (the same expression as private.import_match_key).
create view public.import_review with (security_invoker = true) as
select
  r.id,
  r.household_id,
  r.budget_id,
  r.balance_record_id,
  r.occurred_on,
  r.description,
  r.amount,
  r.direction,
  r.category_id,
  r.created_at,
  (
    exists (
      select 1 from public.transactions t
      where t.budget_id = r.budget_id
        and t.deleted_at is null
        and t.transfer_id is null
        and t.occurred_on = r.occurred_on
        and t.amount = r.amount
        and t.direction = r.direction
        and lower(btrim(regexp_replace(regexp_replace(coalesce(t.description, ''), '[0-9#]', '', 'g'), '\s+', ' ', 'g')))
          = lower(btrim(regexp_replace(regexp_replace(coalesce(r.description, ''), '[0-9#]', '', 'g'), '\s+', ' ', 'g')))
    )
    or exists (
      select 1 from public.import_rows o
      where o.budget_id = r.budget_id
        and o.occurred_on = r.occurred_on
        and o.amount = r.amount
        and o.direction = r.direction
        and lower(btrim(regexp_replace(regexp_replace(coalesce(o.description, ''), '[0-9#]', '', 'g'), '\s+', ' ', 'g')))
          = lower(btrim(regexp_replace(regexp_replace(coalesce(r.description, ''), '[0-9#]', '', 'g'), '\s+', ' ', 'g')))
        and (o.created_at, o.id) < (r.created_at, r.id)
    )
  ) as looks_like_copy
from public.import_rows r;
comment on view public.import_review is 'The import review list with whether each row looks like a copy of an entry or of an earlier row (STEW-140 B-3). Runs with the caller''s rights.';

revoke all on table public.import_review from anon, authenticated;
grant select on table public.import_review to authenticated;

-- 5. Remembering on approval (D-2) -------------------------------------------------------------
-- A statement trigger on the rows approve_import_rows deletes. It runs as its owner because
-- nobody may write category_memory from the phone, and no signed-in caller can run it directly.
-- It acts only while approve_import_rows is running (a transaction-local setting that function
-- sets), and checks for itself that the caller is a parent of the household every deleted row
-- belongs to. A plain Remove remembers nothing.
create function private.remember_import_categories() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  if coalesce(current_setting('app.approving_import', true), '') <> 'on' then
    return null;
  end if;
  select me.household_id into v_household from private.current_person() me where me.role = 'parent';
  if v_household is null or exists (select 1 from old_rows o where o.household_id <> v_household) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  insert into public.category_memory as m (household_id, direction, match_key, category_id, updated_at)
  select distinct on (o.direction, private.import_match_key(o.description))
    o.household_id, o.direction, private.import_match_key(o.description), o.category_id, now()
  from old_rows o
  join public.categories c
    on c.id = o.category_id and c.household_id = o.household_id and c.deleted_at is null
  where private.import_match_key(o.description) <> ''
  order by o.direction, private.import_match_key(o.description), o.created_at desc, o.id desc
  on conflict (household_id, direction, match_key)
    do update set category_id = excluded.category_id, updated_at = excluded.updated_at;
  return null;
end;
$$;
comment on function private.remember_import_categories() is 'Remembers the categories of import rows as approve_import_rows removes them (STEW-140). Checks the caller and that approving is running.';
revoke all on function private.remember_import_categories() from public, anon, authenticated;

create trigger import_rows_remember
  after delete on public.import_rows
  referencing old table as old_rows
  for each statement execute function private.remember_import_categories();

-- 6. Approving (D-2) -----------------------------------------------------------------------------
-- Runs with the caller's rights, so the entries are written under the same rules as Add spending
-- (can_edit_budget, the person trigger, the column checks). All the rows become entries or none do.
create function public.approve_import_rows(p_row_ids uuid[]) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_wanted integer;
  v_found integer;
begin
  select count(distinct x) into v_wanted from unnest(coalesce(p_row_ids, '{}'::uuid[])) x;
  if v_wanted = 0 then
    return 0;
  end if;
  if not exists (select 1 from private.current_person() me where me.role = 'parent') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select count(*) into v_found
  from (select r.id from public.import_rows r where r.id = any(p_row_ids) for update) locked;
  if v_found <> v_wanted then
    raise exception 'import_rows_gone' using errcode = '23503';
  end if;

  insert into public.transactions
    (household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on)
  select r.household_id, r.budget_id, r.balance_record_id, r.category_id, r.direction, r.amount, r.description, r.occurred_on
  from public.import_rows r
  where r.id = any(p_row_ids)
  order by r.occurred_on, r.created_at, r.id;

  -- The delete trigger remembers the categories while this flag is on (section 5).
  perform set_config('app.approving_import', 'on', true);
  delete from public.import_rows r where r.id = any(p_row_ids);
  perform set_config('app.approving_import', '', true);
  return v_found;
end;
$$;
comment on function public.approve_import_rows(uuid[]) is 'Moves import review rows into entries in one step and remembers their categories; returns how many were approved (STEW-140).';
revoke all on function public.approve_import_rows(uuid[]) from public, anon;
grant execute on function public.approve_import_rows(uuid[]) to authenticated;
