-- STEW-160 Favourites (documentation/dips/DIP-STEW-160.md). Each person keeps up to 8 favourites:
-- snapshots of entries they made in their own budget (or, for a parent, the household budget).
-- Add spending shows them as pills that fill the form; saving from a pill is an ordinary new entry,
-- so a child's daily limit and Ask to buy are unchanged. save_favourite() is the only writer; a
-- client may read and delete only its own person's favourites.

-- 1. The table (D-1) ---------------------------------------------------------------------------
create table public.favourites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  person_id uuid not null,
  budget_id uuid not null,
  balance_record_id uuid,
  category_id uuid,
  direction public.transaction_direction not null,
  amount numeric(12, 2) not null,
  description text not null,
  -- Same name (case and outer spaces ignored) and category is one favourite.
  match_key text generated always as (lower(btrim(description)) || '|' || coalesce(category_id::text, '')) stored,
  use_count integer not null default 1,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint favourites_amount_range check (amount > 0 and amount <= 1000000),
  constraint favourites_description_length
    check (char_length(description) between 1 and 200 and char_length(btrim(description)) >= 1),
  constraint favourites_use_count_positive check (use_count >= 1),
  constraint favourites_person foreign key (household_id, person_id)
    references public.people (household_id, id) on delete cascade,
  constraint favourites_budget foreign key (household_id, budget_id)
    references public.budgets (household_id, id) on delete cascade,
  constraint favourites_record_in_budget foreign key (budget_id, balance_record_id)
    references public.balance_records (budget_id, id) on delete set null (balance_record_id),
  constraint favourites_category_in_household foreign key (household_id, category_id)
    references public.categories (household_id, id) on delete cascade,
  constraint favourites_person_match_key unique (person_id, match_key)
);
create index favourites_budget_id_idx on public.favourites (budget_id);
create index favourites_balance_record_id_idx on public.favourites (balance_record_id);
create index favourites_category_id_idx on public.favourites (category_id);
comment on table public.favourites is 'STEW-160: a person''s favourite entries (at most 8), snapshots shown as pills on Add spending. Written only by save_favourite(); each person reads and deletes only their own.';

-- 2. The only write path (D-3) ----------------------------------------------------------------
create function public.save_favourite(p_transaction_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me record;
  v_entry record;
  v_key text;
  v_id uuid;
  v_count integer;
begin
  select * into v_me from private.current_person();
  if v_me.person_id is null then
    raise exception 'favourite_not_allowed' using errcode = '42501';
  end if;

  -- D-2: a live entry, not a goal move, in the caller's own budget or (for a parent) the
  -- household budget, while the caller can still edit it. Unknown, deleted, another household
  -- and another person's budget all get the same answer.
  select t.id, t.budget_id, t.balance_record_id, t.category_id, t.direction, t.amount, t.description,
         t.deleted_at, t.transfer_id, b.kind as budget_kind, b.owner_person_id
    into v_entry
    from public.transactions t
    join public.budgets b on b.id = t.budget_id
    where t.id = p_transaction_id
      and t.household_id = v_me.household_id;
  if not found
     or v_entry.deleted_at is not null
     or v_entry.transfer_id is not null
     or not (v_entry.owner_person_id is not distinct from v_me.person_id
             or (v_entry.budget_kind = 'household' and v_me.role = 'parent'))
     or not private.can_edit_budget(v_entry.budget_id) then
    raise exception 'favourite_not_allowed' using errcode = '42501';
  end if;

  -- B-2 (b): a split entry can't be refilled by a pill.
  if exists (select 1 from public.transaction_splits s where s.transaction_id = v_entry.id) then
    raise exception 'favourite_split' using errcode = 'P0001';
  end if;

  -- One save at a time per person, so two quick taps can't both pass the cap.
  perform 1 from public.people p where p.id = v_me.person_id for no key update;

  v_key := lower(btrim(v_entry.description)) || '|' || coalesce(v_entry.category_id::text, '');

  -- Same name and category: one favourite, the newest entry wins.
  update public.favourites f
     set budget_id = v_entry.budget_id,
         balance_record_id = v_entry.balance_record_id,
         direction = v_entry.direction,
         amount = v_entry.amount,
         description = v_entry.description,
         use_count = f.use_count + 1,
         last_used_at = now()
   where f.person_id = v_me.person_id
     and f.match_key = v_key
  returning f.id into v_id;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'created', false);
  end if;

  select count(*) into v_count from public.favourites f where f.person_id = v_me.person_id;
  if v_count >= 8 then
    raise exception 'favourites_full' using errcode = 'P0001';
  end if;

  insert into public.favourites (household_id, person_id, budget_id, balance_record_id, category_id,
                                 direction, amount, description)
    values (v_me.household_id, v_me.person_id, v_entry.budget_id, v_entry.balance_record_id,
            v_entry.category_id, v_entry.direction, v_entry.amount, v_entry.description)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'created', true);
end $$;
comment on function public.save_favourite(uuid) is 'STEW-160: makes the caller''s entry a favourite (own budget, or the household budget for a parent; not a goal move or split entry). Same name and category updates that favourite with the newest amount; at most 8 per person (favourites_full).';

revoke all on function public.save_favourite(uuid) from public, anon, authenticated;
grant execute on function public.save_favourite(uuid) to authenticated;

-- 3. Access rules (D-4) -----------------------------------------------------------------------
alter table public.favourites enable row level security;

create policy favourites_read on public.favourites for select to authenticated
  using (person_id = (select me.person_id from private.current_person() me));
create policy favourites_delete on public.favourites for delete to authenticated
  using (person_id = (select me.person_id from private.current_person() me));

revoke all on table public.favourites from anon, authenticated;
grant select, delete on table public.favourites to authenticated;
