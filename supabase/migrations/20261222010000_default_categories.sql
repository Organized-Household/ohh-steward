-- STEW-188 Default categories from a database table (documentation/dips/DIP-STEW-188.md).
-- One-time DDL and seed rows; no user input. The starter category list moves out of the phone
-- app into public.default_categories, so the owner can change it with a row edit (B-1 a). Parents
-- add it to their household through public.add_default_categories(), which takes the household
-- only from the caller's own person and inserts the same columns a parent's own insert sets.
-- Existing households' categories are not changed.

-- 1. The list (D-1) ------------------------------------------------------------------------
create table public.default_categories (
  id integer generated always as identity primary key,
  name text not null,
  kind public.category_kind not null default 'expense',
  sort_order integer not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint default_categories_name_length
    check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1)
);
create unique index default_categories_name_key on public.default_categories (lower(btrim(name)));
comment on table public.default_categories is
  'STEW-188: the starter categories a parent can add to a new household, in sort_order. Edit the rows to change the list for new households; existing households are not changed.';

insert into public.default_categories (name, kind, sort_order) values
  ('Groceries', 'expense', 10),
  ('Eating out', 'expense', 20),
  ('Transport', 'expense', 30),
  ('Home', 'expense', 40),
  ('Bills', 'expense', 50),
  ('Fun', 'expense', 60),
  ('School', 'expense', 70),
  ('Clothes', 'expense', 80),
  ('Gifts', 'expense', 90),
  ('Savings', 'expense', 100),
  ('Charity', 'expense', 110),
  ('Investment', 'expense', 120),
  ('Other', 'expense', 130);

-- Signed-in callers read the active rows' name, kind and order; nobody writes through the API.
alter table public.default_categories enable row level security;
revoke all on table public.default_categories from anon, authenticated;
grant select (name, kind, sort_order) on table public.default_categories to authenticated;
create policy default_categories_read_active on public.default_categories for select to authenticated
  using (active);

-- 2. Adding the list to a household (D-2) ---------------------------------------------------
create function public.add_default_categories(p_names text[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_added integer;
begin
  -- The household comes only from the caller's own active person, and only a parent may add.
  select me.household_id into v_household
  from private.current_person() me
  where me.role = 'parent'::public.person_role;
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Active rows (only the picked ones when p_names is given), skipping names the household
  -- already has live; a deleted category of the same name doesn't block (S5.4 AC4). The plain
  -- "on conflict do nothing" covers the partial live-name index when two parents add at once.
  with picked as (
    select pg_catalog.btrim(d.name) as name, d.kind, d.sort_order
    from public.default_categories d
    where d.active
      and (p_names is null
           or pg_catalog.lower(pg_catalog.btrim(d.name)) in (
             select pg_catalog.lower(pg_catalog.btrim(u.n)) from pg_catalog.unnest(p_names) as u(n)))
      and not exists (
        select 1 from public.categories c
        where c.household_id = v_household
          and c.deleted_at is null
          and pg_catalog.lower(pg_catalog.btrim(c.name)) = pg_catalog.lower(pg_catalog.btrim(d.name)))
  ), inserted as (
    insert into public.categories (household_id, name, kind)
    select v_household, p.name, p.kind from picked p order by p.sort_order
    on conflict do nothing
    returning 1
  )
  select pg_catalog.count(*)::integer into v_added from inserted;
  return v_added;
end $$;
comment on function public.add_default_categories(text[]) is
  'STEW-188: adds the active default categories (or only p_names among them) to the calling parent''s household, skipping names it already has live. Returns how many were added; not_allowed (42501) for anyone but an active parent.';

revoke all on function public.add_default_categories(text[]) from public, anon, authenticated;
grant execute on function public.add_default_categories(text[]) to authenticated;
