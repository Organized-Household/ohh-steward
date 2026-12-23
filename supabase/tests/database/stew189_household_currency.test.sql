-- STEW-189 Family currency (DIP-STEW-189 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(36);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
create temporary table t_users (name text primary key, user_id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.make_household(p_name text, p_owner text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_user, p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  insert into t_users values (p_owner, v_user);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email',
            case when p_role = 'child' then date_trunc('month', current_date - interval '11 years')::date end);
  insert into t_ids values (p_name, v_id);
  insert into t_users values (p_name, v_user);
  return v_id;
end $$;

-- Runs one query as the named account under `authenticated` (or as `anon` for null); its single
-- text value, or the error code.
create function pg_temp.value_as(p_name text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select user_id into v_user from t_users where name = p_name;
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', v_user)::text, ''), true);
  begin
    if p_name is null then
      set local role anon;
    else
      set local role authenticated;
    end if;
    execute p_sql into v_result;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Runs register_household as the server: the new household's currency and its budgets'
-- currencies ('PHP/PHP,PHP'), or 'error:<sqlstate>'. With p_currency null the argument is left out.
create function pg_temp.register(p_first text, p_currency text, p_pass boolean) returns text
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
  v_household uuid;
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  begin
    set constraints all deferred;
    set local role service_role;
    if p_pass then
      v_household := steward.register_household(v_user, p_first, 'Tester', 'family'::steward.plan_kind,
        'monthly'::steward.billing_period, 'Asia/Manila', 'age-18-v1', p_currency);
    else
      v_household := steward.register_household(v_user, p_first, 'Tester', 'family'::steward.plan_kind,
        'monthly'::steward.billing_period, 'Asia/Manila', 'age-18-v1');
    end if;
    reset role;
    set constraints all immediate;
  exception when others then
    reset role;
    return 'error:' || sqlstate;
  end;
  return (select h.currency || '/' || string_agg(b.currency, ',' order by b.kind)
          from steward.households h join steward.budgets b on b.household_id = h.id
          where h.id = v_household group by h.currency);
end $$;

create function pg_temp.budget(p_owner text) returns uuid
language sql as $$
  select b.id from steward.budgets b
  where (p_owner is null and b.kind = 'household' and b.household_id = pg_temp.id('a'))
     or (p_owner is not null and b.owner_person_id = pg_temp.id(p_owner))
$$;

-- Data ------------------------------------------------------------------------------
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Sam', 'child');
select pg_temp.make_household('b', 'Pat');
update steward.budgets set archived_at = now() where id = pg_temp.budget('Sam');

-- 1. The column (D-1) -----------------------------------------------------------------
select is((select currency::text from steward.households where id = pg_temp.id('a')), 'CAD',
          'a household without a currency gets CAD');
select is((select string_agg(distinct currency, ',') from steward.budgets where household_id = pg_temp.id('a')), 'CAD',
          'its budgets are CAD');
select throws_ok(format($$ update steward.households set currency = 'ZZZ' where id = %L $$, pg_temp.id('a')),
                 '23503', null, 'a household currency must be a known code');

-- 2. Reading it (D-6) -----------------------------------------------------------------
select is(pg_temp.value_as('Avery', $$ select currency || '|' || can_change from steward.my_household_currency() $$),
          'CAD|true', 'the owner of a family with no money can change it');
select is(pg_temp.value_as('Blake', $$ select currency || '|' || can_change from steward.my_household_currency() $$),
          'CAD|false', 'another parent reads it but cannot change it');
select is(pg_temp.value_as('Sam', $$ select currency || '|' || can_change from steward.my_household_currency() $$),
          'CAD|false', 'a child reads it but cannot change it');
select is(pg_temp.value_as(null, $$ select currency from steward.my_household_currency() $$),
          '42501', 'a visitor cannot read it');

-- 3. Home opened on a new family: a period alone is not money (reviewer's condition) -------
select is(pg_temp.value_as('Avery', format($$ select count(*)::text from steward.ensure_period(%L) $$, pg_temp.budget(null))),
          '0', 'Home on a new family ensures no period yet');
insert into steward.periods (household_id, budget_id, start_date, end_date)
  values (pg_temp.id('a'), pg_temp.budget(null), date_trunc('month', current_date)::date,
          (date_trunc('month', current_date) + interval '1 month' - interval '1 day')::date);
insert into steward.categories (household_id, name) values (pg_temp.id('a'), 'Groceries');
insert into steward.budget_lines (household_id, period_id, category_id, planned_amount)
  select pg_temp.id('a'), p.id, c.id, 0
  from steward.periods p, steward.categories c
  where p.budget_id = pg_temp.budget(null) and c.household_id = pg_temp.id('a');
select is(pg_temp.value_as('Avery', format($$ select count(*)::text from steward.ensure_period(%L) $$, pg_temp.budget(null))),
          '1', 'Home then ensures this month''s period');
select is(pg_temp.value_as('Avery', $$ select can_change::text from steward.my_household_currency() $$),
          'true', 'a period with only 0 planned amounts still lets the owner change it');

-- 4. Changing it (D-4) ----------------------------------------------------------------
select is(pg_temp.value_as('Blake', $$ select steward.set_household_currency('PHP') $$),
          '42501', 'another parent cannot change it');
select is(pg_temp.value_as('Sam', $$ select steward.set_household_currency('PHP') $$),
          '42501', 'a child cannot change it');
select is(pg_temp.value_as(null, $$ select steward.set_household_currency('PHP') $$),
          '42501', 'a visitor cannot change it');
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('ZZZ') $$),
          '22023', 'an unknown code is refused');
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency(' php ') $$),
          'PHP', 'the owner changes it (case and spaces ignored)');
select is((select currency::text from steward.households where id = pg_temp.id('a')), 'PHP',
          'the household holds PHP');
select is((select string_agg(distinct currency, ',') from steward.budgets where household_id = pg_temp.id('a')), 'PHP',
          'every budget holds PHP');
select is((select currency::text from steward.budgets where id = pg_temp.budget('Sam')), 'PHP',
          'an archived budget changes too');
select is((select currency::text from steward.households where id = pg_temp.id('b')), 'CAD',
          'another household is untouched');
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('PHP') $$),
          'PHP', 'the same code again is a no-op');

-- 5. New budgets copy it (D-2) --------------------------------------------------------
select pg_temp.add_person('a', 'Lee', 'child');
select is((select currency::text from steward.budgets where id = pg_temp.budget('Lee')), 'PHP',
          'a person added later gets a budget in the family''s currency');

-- 6. Money stops it (D-4) -------------------------------------------------------------
savepoint money;
update steward.budget_lines set planned_amount = 50 where household_id = pg_temp.id('a');
select is(pg_temp.value_as('Avery', $$ select can_change::text from steward.my_household_currency() $$),
          'false', 'a planned amount above 0 counts as money');
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('CAD') $$),
          'P0001', 'with a planned amount the change is refused');
rollback to savepoint money;

savepoint money;
insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
  values (pg_temp.id('a'), pg_temp.budget('Avery'), 'account', 'Wallet', 'PHP', 0);
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('CAD') $$),
          'P0001', 'with an account (even at 0) the change is refused');
rollback to savepoint money;

savepoint money;
insert into steward.daily_limits (household_id, child_person_id, amount)
  values (pg_temp.id('a'), pg_temp.id('Lee'), 20);
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('CAD') $$),
          'P0001', 'with a daily limit the change is refused');
rollback to savepoint money;

select ok((select bool_and(pg_get_functiondef('private.household_has_money(uuid)'::regprocedure) like '%steward.' || c.relname || ' %')
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward' and c.relkind = 'r'
             and exists (select 1 from pg_attribute a
                         where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                           and a.atttypid = 'numeric'::regtype)),
          'every table with an amount is checked for money');
select is(pg_temp.value_as('Avery', $$ select steward.set_household_currency('CAD') $$),
          'CAD', 'with no money left the owner can change it back');

-- 7. The side door is closed (D-8) ----------------------------------------------------
select is(pg_temp.value_as('Avery', format($$ update steward.budgets set currency = 'USD' where id = %L returning currency $$,
                                           pg_temp.budget('Avery'))),
          '42501', 'a signed-in user can no longer change one budget''s currency');
select is(pg_temp.value_as('Avery', format($$ update steward.budgets set name = 'Home money' where id = %L returning name $$,
                                           pg_temp.budget(null))),
          'Home money', 'renaming a budget still works');

-- 8. Sign-up (D-3) --------------------------------------------------------------------
select is(pg_temp.register('Rio', 'PHP', true), 'PHP/PHP,PHP', 'sign-up with PHP makes both budgets PHP');
select is(pg_temp.register('Kit', 'ZZZ', true), 'CAD/CAD,CAD', 'an unknown code becomes CAD');
select is(pg_temp.register('Jo', null, false), 'CAD/CAD,CAD', 'leaving the code out gives CAD');

-- 9. Function shape ---------------------------------------------------------------------
select ok((select bool_and(prosecdef and proconfig = array['search_path=""'])
           from pg_proc where oid in ('steward.set_household_currency(text)'::regprocedure,
                                      'steward.my_household_currency()'::regprocedure,
                                      'private.household_has_money(uuid)'::regprocedure)),
          'the new functions run as owner with an empty search path');
select ok(not has_function_privilege('authenticated', 'private.household_has_money(uuid)', 'EXECUTE'),
          'the money check is not callable by clients');
select ok(has_function_privilege('service_role',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE')
          and not has_function_privilege('authenticated',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          'only the server can register');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'steward' and p.proname = 'register_household'), 1, 'only one register_household exists');

select * from finish();
rollback;
