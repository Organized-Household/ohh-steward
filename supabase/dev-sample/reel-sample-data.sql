-- Dev only: clean sample data for the Facebook reel screenshots (Joseph, Dec 21 2026:
-- "my household, don't touch Aldryn's, but ap4 and Ap3 feel free and mine of course").
-- Run by .github/workflows/db-dev-reel-data.yml, which refuses any database but dev.
-- Never run this on prod.
--
-- Two modes, chosen by the psql variable `apply`:
--   off (the default, and every run started by a push): does all the work below, prints what
--       it removed and added, then ROLLS BACK. Nothing changes in the database.
--   on (only a hand-started run with "apply" ticked): the same work, then COMMIT.
--
-- What it touches, all inside the one household where "ap3" and "ap4" each match exactly one
-- live member (by display name or username, any letter case):
--   * the personal budgets of the household's owner, ap3 and ap4. Nothing else.
-- In those three budgets it
--   * deletes every entry (with its split parts), except an entry an allowance points at
--     (the database keeps those; the count is printed);
--   * deletes the leftover-move records (their entries are gone with the rest);
--   * archives each live account that isn't in the sample set (archived, not deleted, so it can
--     be restored from Accounts), and resets the opening balance of the ones it keeps;
--   * replaces this month's budget lines with the sample plan;
--   * adds the sample accounts, entries and moves for this month.
-- Categories are shared by the household, so it only adds the sample ones it can't find by name
-- (it never renames or deletes one).
--
-- Aldryn's budget: every budget of a person whose display name starts with "Aldryn" is left out,
-- and the script stops (rolling everything back) if one of her accounts, lines or entries differs
-- at the end, or if she can't be found at all.
--
-- Rows are written as the database's service role, so the app's table rules and triggers still
-- run; entries are marked source 'system' (the rule for rows that no signed-in person wrote).
-- Balances and the My budget bars are worked out from the entries, so nothing else needs fixing.
-- Names and shops are invented sample data; no real amounts.

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply off
\endif

begin;
set local role service_role;

do $$
declare
  v_household uuid;
  v_found integer;
  v_today date;
  v_month date;
  v_owner uuid;
  v_ap3 uuid;
  v_ap4 uuid;
  v_guard uuid[];
  v_guard_before text;
  v_guard_after text;
  v_targets uuid[];
  v_member record;
  v_template jsonb;
  v_budget uuid;
  v_currency char(3);
  v_period uuid;
  v_item jsonb;
  v_record uuid;
  v_from steward.balance_records;
  v_to steward.balance_records;
  v_category uuid;
  v_kind steward.category_kind;
  v_transfer uuid;
  v_n integer;
  v_names text;
  v_entries_removed integer := 0;
  v_entries_kept integer := 0;
  v_splits_removed integer := 0;
  v_leftovers_removed integer := 0;
  v_lines_removed integer := 0;
  v_accounts_archived integer := 0;
  v_accounts_kept integer := 0;
  v_accounts_added integer := 0;
  v_categories_added integer := 0;
  v_lines_added integer := 0;
  v_entries_added integer := 0;
  v_moves_added integer := 0;

  -- The sample sets. Days are days of this month; a day past today is written as today.
  c_adult constant jsonb := $j${
    "accounts": [
      {"name": "Chequing", "kind": "account", "opening": 1850},
      {"name": "Wardrobe", "kind": "savings", "opening": 120},
      {"name": "Auto Maintenance", "kind": "savings", "opening": 260},
      {"name": "Christmas", "kind": "goal", "opening": 0, "target": 600}
    ],
    "lines": [
      {"category": "Salary", "kind": "income", "planned": 5200},
      {"category": "Groceries", "kind": "expense", "planned": 900},
      {"category": "Hydro & utilities", "kind": "expense", "planned": 250},
      {"category": "Gas & transit", "kind": "expense", "planned": 250},
      {"category": "Dining out", "kind": "expense", "planned": 200},
      {"category": "Kids activities", "kind": "expense", "planned": 180},
      {"category": "Household supplies", "kind": "expense", "planned": 150},
      {"category": "Phone & internet", "kind": "expense", "planned": 140}
    ],
    "entries": [
      {"day": 1, "category": "Phone & internet", "text": "Phone and internet – Rogers", "amount": 135.00, "account": "Chequing"},
      {"day": 3, "category": "Groceries", "text": "Groceries – No Frills", "amount": 142.36, "account": "Chequing"},
      {"day": 4, "category": "Hydro & utilities", "text": "Hydro bill – Alectra Utilities", "amount": 112.38, "account": "Chequing"},
      {"day": 5, "category": "Salary", "text": "Paycheque", "amount": 2600.00, "account": "Chequing", "direction": "income"},
      {"day": 5, "category": "Gas & transit", "text": "Gas – Petro-Canada", "amount": 68.00, "account": "Chequing"},
      {"day": 6, "category": "Dining out", "text": "Dinner – Swiss Chalet", "amount": 64.20, "account": "Chequing"},
      {"day": 7, "category": "Kids activities", "text": "Swim lessons", "amount": 85.00, "account": "Chequing"},
      {"day": 8, "category": "Household supplies", "text": "Household – Canadian Tire", "amount": 47.89, "account": "Chequing"},
      {"day": 9, "category": "Groceries", "text": "Groceries – Costco", "amount": 218.47, "account": "Chequing"},
      {"day": 10, "category": "Dining out", "text": "Coffee – Tim Hortons", "amount": 18.45, "account": "Chequing"},
      {"day": 11, "category": "Hydro & utilities", "text": "Gas bill – Enbridge", "amount": 41.20, "account": "Chequing"},
      {"day": 12, "category": "Household supplies", "text": "Household – Dollarama", "amount": 18.65, "account": "Chequing"},
      {"day": 13, "category": "Dining out", "text": "Pizza night – Pizza Nova", "amount": 52.99, "account": "Chequing"},
      {"day": 14, "category": "Groceries", "text": "Groceries – FreshCo", "amount": 96.12, "account": "Chequing"},
      {"day": 15, "category": "Gas & transit", "text": "Gas – Esso", "amount": 61.50, "account": "Chequing"},
      {"day": 18, "category": "Dining out", "text": "Family dinner – Montana's", "amount": 86.30, "account": "Chequing"},
      {"day": 19, "category": "Salary", "text": "Paycheque", "amount": 2600.00, "account": "Chequing", "direction": "income"},
      {"day": 19, "category": "Groceries", "text": "Groceries – No Frills", "amount": 131.80, "account": "Chequing"}
    ],
    "moves": [
      {"day": 6, "from": "Chequing", "to": "Wardrobe", "amount": 100},
      {"day": 6, "from": "Chequing", "to": "Auto Maintenance", "amount": 150},
      {"day": 12, "from": "Chequing", "to": "Christmas", "amount": 200}
    ]
  }$j$;

  c_child constant jsonb := $j${
    "accounts": [
      {"name": "Spending", "kind": "account", "opening": 120},
      {"name": "Bike fund", "kind": "goal", "opening": 0, "target": 250}
    ],
    "lines": [
      {"category": "Allowance", "kind": "income", "planned": 80},
      {"category": "Snacks", "kind": "expense", "planned": 40},
      {"category": "Games & apps", "kind": "expense", "planned": 30},
      {"category": "Clothes", "kind": "expense", "planned": 60},
      {"category": "Gifts", "kind": "expense", "planned": 50}
    ],
    "entries": [
      {"day": 1, "category": "Allowance", "text": "Weekly allowance", "amount": 20.00, "account": "Spending", "direction": "income"},
      {"day": 4, "category": "Snacks", "text": "Snacks – 7-Eleven", "amount": 4.50, "account": "Spending"},
      {"day": 8, "category": "Allowance", "text": "Weekly allowance", "amount": 20.00, "account": "Spending", "direction": "income"},
      {"day": 9, "category": "Games & apps", "text": "Game – Nintendo eShop", "amount": 26.99, "account": "Spending"},
      {"day": 11, "category": "Snacks", "text": "Snacks – Tim Hortons", "amount": 6.25, "account": "Spending"},
      {"day": 13, "category": "Clothes", "text": "Hoodie – H&M", "amount": 38.00, "account": "Spending"},
      {"day": 15, "category": "Allowance", "text": "Weekly allowance", "amount": 20.00, "account": "Spending", "direction": "income"},
      {"day": 16, "category": "Gifts", "text": "Gift for Mom – Indigo", "amount": 22.50, "account": "Spending"},
      {"day": 17, "category": "Snacks", "text": "Snacks – Circle K", "amount": 3.75, "account": "Spending"}
    ],
    "moves": [
      {"day": 8, "from": "Spending", "to": "Bike fund", "amount": 15}
    ]
  }$j$;
begin
  -- 1. The household: exactly one where ap3 and ap4 each match exactly one live member.
  select count(*), min(h.id::text)::uuid into v_found, v_household
  from steward.households h
  where (select count(*) from steward.people p
         where p.household_id = h.id and p.status = 'active' and p.deleted_at is null
           and (lower(btrim(p.display_name)) = 'ap3' or lower(p.username) = 'ap3')) = 1
    and (select count(*) from steward.people p
         where p.household_id = h.id and p.status = 'active' and p.deleted_at is null
           and (lower(btrim(p.display_name)) = 'ap4' or lower(p.username) = 'ap4')) = 1;
  if v_found <> 1 then
    raise exception 'Expected exactly one household where ap3 and ap4 each match one live member; found %. Nothing was changed.', v_found;
  end if;

  select h.owner_person_id, (now() at time zone h.time_zone)::date
    into v_owner, v_today
  from steward.households h where h.id = v_household;
  v_month := date_trunc('month', v_today)::date;

  select p.id into v_ap3 from steward.people p
  where p.household_id = v_household and p.status = 'active' and p.deleted_at is null
    and (lower(btrim(p.display_name)) = 'ap3' or lower(p.username) = 'ap3');
  select p.id into v_ap4 from steward.people p
  where p.household_id = v_household and p.status = 'active' and p.deleted_at is null
    and (lower(btrim(p.display_name)) = 'ap4' or lower(p.username) = 'ap4');

  -- 2. Aldryn's budgets: found by name, left out, checked at the end.
  select array_agg(b.id) into v_guard
  from steward.budgets b
  join steward.people p on p.id = b.owner_person_id
  where b.household_id = v_household and p.display_name ilike 'aldryn%';
  if v_guard is null then
    raise exception 'No budget of a person named Aldryn was found in that household, so the script stopped to be safe. Nothing was changed.';
  end if;
  if exists (select 1 from steward.people p
             where p.id in (v_owner, v_ap3, v_ap4) and p.display_name ilike 'aldryn%') then
    raise exception 'The owner, ap3 or ap4 is named Aldryn. Nothing was changed.';
  end if;

  select md5(
      coalesce((select string_agg(r::text, '|' order by r.id) from steward.balance_records r where r.budget_id = any(v_guard)), '')
      || coalesce((select string_agg(t::text, '|' order by t.id) from steward.transactions t where t.budget_id = any(v_guard)), '')
      || coalesce((select string_agg(l::text, '|' order by l.id) from steward.budget_lines l
                   join steward.periods pe on pe.id = l.period_id where pe.budget_id = any(v_guard)), ''))
    into v_guard_before;

  -- 3. The three budgets.
  select array_agg(b.id) into v_targets
  from steward.budgets b
  where b.kind = 'personal' and b.household_id = v_household
    and b.owner_person_id in (v_owner, v_ap3, v_ap4)
    and b.deleted_at is null and b.archived_at is null;
  if coalesce(array_length(v_targets, 1), 0) <> 3 then
    raise exception 'Expected 3 live personal budgets (owner, ap3, ap4); found %. Nothing was changed.',
      coalesce(array_length(v_targets, 1), 0);
  end if;
  if v_targets && v_guard then
    raise exception 'One of the budgets to change belongs to Aldryn. Nothing was changed.';
  end if;

  raise notice 'Household found. Today is %, month %', v_today, to_char(v_month, 'YYYY-MM');

  for v_member in
    select p.id as person_id, p.role, b.id as budget_id, b.currency,
           case p.id when v_owner then 'owner' when v_ap3 then 'ap3' else 'ap4' end as label
    from steward.people p
    join steward.budgets b on b.owner_person_id = p.id and b.kind = 'personal'
    where b.id = any(v_targets)
    order by 5
  loop
    v_budget := v_member.budget_id;
    v_currency := v_member.currency;
    v_template := case when v_member.role = 'child' then c_child else c_adult end;
    raise notice '--- % (% budget, % sample set)', v_member.label, v_member.role,
      case when v_member.role = 'child' then 'child' else 'adult' end;

    -- 3a. Entries out (allowance-linked ones stay; the database refuses to drop them).
    select count(*) into v_n from steward.transactions t
    where t.budget_id = v_budget
      and exists (select 1 from steward.allowance_entries e where e.received_transaction_id = t.id);
    v_entries_kept := v_entries_kept + v_n;
    if v_n > 0 then
      raise notice '  entries kept because an allowance points at them: %', v_n;
    end if;

    select count(*) into v_n from steward.transaction_splits s
    where s.budget_id = v_budget
      and not exists (select 1 from steward.allowance_entries e where e.received_transaction_id = s.transaction_id);
    v_splits_removed := v_splits_removed + v_n;

    delete from steward.transactions t
    where t.budget_id = v_budget
      and not exists (select 1 from steward.allowance_entries e where e.received_transaction_id = t.id);
    get diagnostics v_n = row_count;
    v_entries_removed := v_entries_removed + v_n;
    raise notice '  entries removed: % (any month, live or already deleted)', v_n;

    delete from steward.leftover_moves m where m.budget_id = v_budget;
    get diagnostics v_n = row_count;
    v_leftovers_removed := v_leftovers_removed + v_n;

    -- 3b. Accounts: archive the ones not in the sample set, keep and reset the rest, add the missing.
    select string_agg(r.name || ' (' || r.kind || ')', ', ' order by r.name), count(*)
      into v_names, v_n
    from steward.balance_records r
    where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
      and not exists (select 1 from jsonb_array_elements(v_template -> 'accounts') a
                      where lower(a ->> 'name') = lower(btrim(r.name)) and a ->> 'kind' = r.kind::text);
    if v_n > 0 then
      update steward.balance_records r set archived_at = now()
      where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(v_template -> 'accounts') a
                        where lower(a ->> 'name') = lower(btrim(r.name)) and a ->> 'kind' = r.kind::text);
      v_accounts_archived := v_accounts_archived + v_n;
      raise notice '  accounts archived (can be restored): %', v_names;
    end if;

    for v_item in select * from jsonb_array_elements(v_template -> 'accounts') loop
      select r.id into v_record from steward.balance_records r
      where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
        and lower(btrim(r.name)) = lower(v_item ->> 'name') and r.kind::text = v_item ->> 'kind'
      order by r.created_at limit 1;
      if v_record is not null then
        update steward.balance_records r
        set opening_balance = (v_item ->> 'opening')::numeric,
            target_amount = (v_item ->> 'target')::numeric,
            target_date = null
        where r.id = v_record;
        v_accounts_kept := v_accounts_kept + 1;
      else
        insert into steward.balance_records
          (household_id, budget_id, kind, name, currency, opening_balance, target_amount)
        values
          (v_household, v_budget, (v_item ->> 'kind')::steward.balance_record_kind, v_item ->> 'name',
           v_currency, (v_item ->> 'opening')::numeric, (v_item ->> 'target')::numeric);
        v_accounts_added := v_accounts_added + 1;
      end if;
    end loop;

    -- 3c. This month's plan.
    select pe.id into v_period from steward.periods pe
    where pe.budget_id = v_budget and pe.start_date = v_month;
    if v_period is null then
      insert into steward.periods (household_id, budget_id, start_date, end_date)
      values (v_household, v_budget, v_month, (v_month + interval '1 month' - interval '1 day')::date)
      returning id into v_period;
      raise notice '  added this month''s period';
    end if;

    delete from steward.budget_lines l where l.period_id = v_period;
    get diagnostics v_n = row_count;
    v_lines_removed := v_lines_removed + v_n;

    for v_item in select * from jsonb_array_elements(v_template -> 'lines') loop
      select c.id, c.kind into v_category, v_kind from steward.categories c
      where c.household_id = v_household and c.deleted_at is null
        and lower(btrim(c.name)) = lower(v_item ->> 'category');
      if v_category is null then
        insert into steward.categories (household_id, name, kind)
        values (v_household, v_item ->> 'category', (v_item ->> 'kind')::steward.category_kind)
        returning id into v_category;
        v_categories_added := v_categories_added + 1;
        raise notice '  category added: % (%)', v_item ->> 'category', v_item ->> 'kind';
      elsif v_kind::text <> v_item ->> 'kind' then
        raise exception 'The household''s category "%" is %, not %. Nothing was changed.',
          v_item ->> 'category', v_kind, v_item ->> 'kind';
      end if;
      insert into steward.budget_lines (household_id, period_id, category_id, planned_amount)
      values (v_household, v_period, v_category, (v_item ->> 'planned')::numeric);
      v_lines_added := v_lines_added + 1;
    end loop;

    -- 3d. Entries and moves.
    for v_item in select * from jsonb_array_elements(v_template -> 'entries') loop
      select c.id into v_category from steward.categories c
      where c.household_id = v_household and c.deleted_at is null
        and lower(btrim(c.name)) = lower(v_item ->> 'category');
      select r.id into v_record from steward.balance_records r
      where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
        and lower(btrim(r.name)) = lower(v_item ->> 'account')
      order by r.created_at limit 1;
      insert into steward.transactions
        (household_id, budget_id, balance_record_id, category_id, direction, amount, description,
         occurred_on, source)
      values
        (v_household, v_budget, v_record, v_category,
         coalesce(v_item ->> 'direction', 'expense')::steward.transaction_direction,
         (v_item ->> 'amount')::numeric, v_item ->> 'text',
         least(v_month + ((v_item ->> 'day')::integer - 1), v_today), 'system');
      v_entries_added := v_entries_added + 1;
    end loop;

    for v_item in select * from jsonb_array_elements(v_template -> 'moves') loop
      select * into v_from from steward.balance_records r
      where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
        and lower(btrim(r.name)) = lower(v_item ->> 'from') order by r.created_at limit 1;
      select * into v_to from steward.balance_records r
      where r.budget_id = v_budget and r.archived_at is null and r.deleted_at is null
        and lower(btrim(r.name)) = lower(v_item ->> 'to') order by r.created_at limit 1;
      v_transfer := gen_random_uuid();
      -- Same two linked entries and wording as steward.move_money / private.move_texts.
      insert into steward.transactions
        (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on,
         transfer_id, source)
      values
        (v_household, v_budget, v_from.id, 'expense', (v_item ->> 'amount')::numeric,
         case when v_to.kind = 'goal' and v_from.kind <> 'goal' then 'Put into ' || v_to.name
              else 'Moved to ' || v_to.name end,
         least(v_month + ((v_item ->> 'day')::integer - 1), v_today), v_transfer, 'system'),
        (v_household, v_budget, v_to.id, 'income', (v_item ->> 'amount')::numeric,
         case when v_to.kind = 'goal' and v_from.kind <> 'goal' then 'Put in from ' || v_from.name
              else 'Moved from ' || v_from.name end,
         least(v_month + ((v_item ->> 'day')::integer - 1), v_today), v_transfer, 'system');
      v_moves_added := v_moves_added + 1;
    end loop;
  end loop;

  -- 4. Aldryn's budget must be exactly as it was.
  select md5(
      coalesce((select string_agg(r::text, '|' order by r.id) from steward.balance_records r where r.budget_id = any(v_guard)), '')
      || coalesce((select string_agg(t::text, '|' order by t.id) from steward.transactions t where t.budget_id = any(v_guard)), '')
      || coalesce((select string_agg(l::text, '|' order by l.id) from steward.budget_lines l
                   join steward.periods pe on pe.id = l.period_id where pe.budget_id = any(v_guard)), ''))
    into v_guard_after;
  if v_guard_after is distinct from v_guard_before then
    raise exception 'Aldryn''s budget would have changed. Everything was rolled back.';
  end if;

  raise notice '=== Totals for the three budgets';
  raise notice 'Removed: % entries, % split parts, % leftover-move records, % budget lines (this month)',
    v_entries_removed, v_splits_removed, v_leftovers_removed, v_lines_removed;
  raise notice 'Kept: % entries an allowance points at; % sample accounts already there (opening balance reset)',
    v_entries_kept, v_accounts_kept;
  raise notice 'Archived: % accounts', v_accounts_archived;
  raise notice 'Added: % accounts, % categories, % budget lines, % entries, % moves (2 linked entries each)',
    v_accounts_added, v_categories_added, v_lines_added, v_entries_added, v_moves_added;
  raise notice 'Aldryn''s budget: unchanged (checked)';
end $$;

\if :apply
  commit;
  \echo 'RESULT: applied. The changes above are saved.'
\else
  rollback;
  \echo 'RESULT: preview only. Everything above was rolled back; nothing changed.'
\endif
