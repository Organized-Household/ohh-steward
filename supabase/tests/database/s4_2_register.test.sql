-- S4.2 Registration (DIP-S4.2 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'registration tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(53);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.new_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into t_ids values (p_name, v_user);
  return v_user;
end $$;

-- Runs register_household under the given role: the new household's id, or
-- 'error:<sqlstate>:<message>'.
create function pg_temp.register_as(p_role text, p_user text, p_first text, p_last text,
                                    p_plan text, p_period text, p_zone text) returns text
language plpgsql as $$
declare
  v_user uuid := pg_temp.id(p_user);
  v_result text;
begin
  begin
    execute format('set local role %I', p_role);
    v_result := steward.register_household(v_user, p_first, p_last,
                                          p_plan::steward.plan_kind, p_period::steward.billing_period,
                                          p_zone, 'age-18-v1')::text;
    reset role;
  exception when others then
    reset role;
    v_result := 'error:' || sqlstate || ':' || sqlerrm;
  end;
  return v_result;
end $$;

-- Runs a statement as the table owner: 'ok', or 'error:<message>:<detail>'.
create function pg_temp.try(p_sql text) returns text
language plpgsql as $$
declare
  v_detail text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return 'error:' || sqlerrm || ':' || coalesce(v_detail, '');
end $$;

create function pg_temp.household_of(p_user text) returns uuid
language sql as $$ select household_id from steward.people where auth_user_id = pg_temp.id(p_user) $$;

create function pg_temp.budget_kinds(p_household uuid) returns text
language sql as $$
  select coalesce(string_agg(kind::text, ',' order by kind::text), '')
  from steward.budgets where household_id = p_household and archived_at is null and deleted_at is null
$$;

-- Setup ---------------------------------------------------------------------------
select is(pg_temp.new_user('rowan')::text is not null, true, 'setup: Rowan has an Auth user');
select is(pg_temp.new_user('ivy')::text is not null, true, 'setup: Ivy has an Auth user');
select is(pg_temp.new_user('tz')::text is not null, true, 'setup: a third Auth user for the time zone check');
select is(pg_temp.new_user('spare')::text is not null, true, 'setup: a spare Auth user');
insert into t_ids values ('nobody', gen_random_uuid());
select is(pg_temp.new_user('odd')::text is not null, true, 'setup: an Auth user for the plain-text check');

-- 1. Columns and who may write them (B-2, R-3) ---------------------------------------
select is((select data_type || '/' || udt_name || '/' || is_nullable || '/' || column_default
           from information_schema.columns
           where table_schema = 'steward' and table_name = 'households' and column_name = 'plan'),
          'USER-DEFINED/plan_kind/NO/''family''::plan_kind',
          'households.plan is a required plan_kind that defaults to family');
select is((select data_type || '/' || udt_name || '/' || is_nullable || '/' || column_default
           from information_schema.columns
           where table_schema = 'steward' and table_name = 'households' and column_name = 'billing_period'),
          'USER-DEFINED/billing_period/NO/''monthly''::billing_period',
          'households.billing_period is a required billing_period that defaults to monthly');
select is(has_column_privilege('authenticated', 'steward.households', 'plan', 'UPDATE'), false,
          'members cannot change their plan');
select is(has_column_privilege('authenticated', 'steward.households', 'billing_period', 'UPDATE'), false,
          'members cannot change their billing period');
select is(has_column_privilege('authenticated', 'steward.households', 'plan', 'INSERT'), false,
          'members cannot choose a plan by inserting a household');

-- 2. Only the server may run the function (B-3, R-2) ------------------------------------
select is(has_function_privilege('anon',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          false, 'a visitor cannot run register_household');
select is(has_function_privilege('authenticated',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          false, 'a signed-in user cannot run register_household');
select is(has_function_privilege('service_role',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          true, 'the server can run register_household');
select matches(pg_temp.register_as('authenticated', 'spare', 'Sam', 'Spare', 'family', 'monthly', 'America/Toronto'),
               '^error:42501:', 'running it signed in is refused');
select is((select count(*)::int from steward.households), 0, 'and makes no household');

-- 3. A Family sign-up (AC1, B-1, B-4) --------------------------------------------------
select matches(pg_temp.register_as('service_role', 'rowan', '  Rowan ', ' Fernwood  ', 'family', 'yearly', 'America/Vancouver'),
               '^[0-9a-f-]{36}$', 'the server makes a Family household');
select is((select name from steward.households where id = pg_temp.household_of('rowan')), 'Fernwood',
          'the household is named for the last name, trimmed');
select is((select plan::text from steward.households where id = pg_temp.household_of('rowan')), 'family',
          'it is on the Family plan');
select is((select billing_period::text from steward.households where id = pg_temp.household_of('rowan')), 'yearly',
          'with the chosen billing period');
select is((select subscription_status::text from steward.households where id = pg_temp.household_of('rowan')), 'unpaid',
          'and is unpaid');
select is((select time_zone from steward.households where id = pg_temp.household_of('rowan')), 'America/Vancouver',
          'it keeps the browser''s time zone');
select is((select nickname from steward.households where id = pg_temp.household_of('rowan')), null::text,
          'it has no nickname, so the banner shows the last name');
select is((select display_name from steward.people where auth_user_id = pg_temp.id('rowan')), 'Rowan',
          'the owner is named by the first name, trimmed');
select is((select role::text || '/' || sign_in_type::text from steward.people where auth_user_id = pg_temp.id('rowan')),
          'parent/email', 'the owner is a Parent who signs in with email');
select is((select owner_person_id from steward.households where id = pg_temp.household_of('rowan')),
          (select id from steward.people where auth_user_id = pg_temp.id('rowan')),
          'and owns the household');
select is(pg_temp.budget_kinds(pg_temp.household_of('rowan')), 'household,personal',
          'a Family household gets the household budget and the owner''s personal budget');
select is((select length(login_code) from steward.households where id = pg_temp.household_of('rowan')), 6,
          'the household gets a login code');

-- 4. One household per sign-in (R-2) -----------------------------------------------------
select matches(pg_temp.register_as('service_role', 'rowan', 'Rowan', 'Again', 'family', 'monthly', 'America/Toronto'),
               '^error:P0001:already_registered', 'the same user cannot make a second household');
select is((select count(*)::int from steward.households), 1, 'and no second household exists');

-- 5. Refused details make nothing --------------------------------------------------------
select matches(pg_temp.register_as('service_role', 'spare', '   ', 'Spare', 'family', 'monthly', 'America/Toronto'),
               '^error:22023:name_out_of_range', 'a blank first name is refused');
select matches(pg_temp.register_as('service_role', 'spare', 'Sam', repeat('x', 61), 'family', 'monthly', 'America/Toronto'),
               '^error:22023:name_out_of_range', 'a last name over 60 characters is refused');
select matches(pg_temp.register_as('service_role', 'spare', 'Sam', 'Spare', null, 'monthly', 'America/Toronto'),
               '^error:22023:details_missing', 'a missing plan is refused');
select is((select count(*) from steward.households h join steward.people p on p.household_id = h.id
           where p.auth_user_id = pg_temp.id('spare'))::int, 0, 'refused sign-ups make no household');
select matches(pg_temp.register_as('service_role', 'nobody', 'Sam', 'Spare', 'family', 'monthly', 'America/Toronto'),
               '^error:22023:unknown_user', 'a user id that is not an Auth user is refused');

-- 6. Time zone (R-4) ------------------------------------------------------------------------
select matches(pg_temp.register_as('service_role', 'tz', 'Tess', 'Zed', 'family', 'monthly', 'Mars/Olympus'),
               '^[0-9a-f-]{36}$', 'an unknown time zone does not block sign-up');
select is((select time_zone from steward.households where id = pg_temp.household_of('tz')), 'America/Toronto',
          'and falls back to America/Toronto');

-- 7. An Individual sign-up (OC-2, R-3) -------------------------------------------------------
select matches(pg_temp.register_as('service_role', 'ivy', 'Ivy', 'Larch', 'individual', 'monthly', 'America/Toronto'),
               '^[0-9a-f-]{36}$', 'the server makes an Individual household');
select is((select plan::text from steward.households where id = pg_temp.household_of('ivy')), 'individual',
          'it is on the Individual plan');
select is(pg_temp.budget_kinds(pg_temp.household_of('ivy')), 'personal',
          'an Individual household gets only the owner''s personal budget');
insert into t_ids values ('ivy_house', pg_temp.household_of('ivy')), ('rowan_house', pg_temp.household_of('rowan'));

select is(pg_temp.try(format(
            $$insert into steward.people (household_id, display_name, role, sign_in_type)
              values (%L, 'Second', 'other_adult', 'none')$$, pg_temp.id('ivy_house'))),
          'error:limit_reached:people', 'an Individual household is refused a second person');
select is((select count(*)::int from steward.people where household_id = pg_temp.id('ivy_house')), 1,
          'it still has one person');
select is(pg_temp.try(format(
            $$insert into steward.budgets (household_id, kind, name) values (%L, 'household', 'Shared')$$,
            pg_temp.id('ivy_house'))),
          'error:limit_reached:budgets', 'an Individual household is refused a household budget');
select is(pg_temp.try(format(
            $$update steward.budgets set archived_at = now() where household_id = %L$$, pg_temp.id('ivy_house'))),
          'ok', 'setup: the personal budget is archived');
select is(pg_temp.try(format(
            $$insert into steward.budgets (household_id, kind, name) values (%L, 'household', 'Shared')$$,
            pg_temp.id('ivy_house'))),
          'error:limit_reached:budgets', 'even with no live budget, an Individual household gets no household budget');
select is(pg_temp.try(format(
            $$update steward.budgets set archived_at = null where household_id = %L$$, pg_temp.id('ivy_house'))),
          'ok', 'its own personal budget can come back');
select is(pg_temp.budget_kinds(pg_temp.id('ivy_house')), 'personal', 'and it is the only live budget');

-- 8. Names are plain text (AC4) ---------------------------------------------------------------
select matches(pg_temp.register_as('service_role', 'odd', '<script>alert(1)</script>', $$'; drop table people; --"&<>$$,
                                   'family', 'monthly', 'America/Toronto'),
               '^[0-9a-f-]{36}$', 'names that look like code are accepted');
select is((select display_name from steward.people where auth_user_id = pg_temp.id('odd')), '<script>alert(1)</script>',
          'the first name is stored exactly as typed');
select is((select name from steward.households where id = pg_temp.household_of('odd')), $$'; drop table people; --"&<>$$,
          'the last name is stored exactly as typed');
select is((select count(*)::int from steward.people where auth_user_id = pg_temp.id('rowan')), 1,
          'and the people table is untouched');

-- 9. Households made before plans start as Family, monthly ---------------------------------------
create function pg_temp.old_style_household() returns text
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_user uuid := pg_temp.new_user('older');
  v_result text;
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, 'Older', v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_user, 'Olive', 'parent', 'email');
  set constraints all immediate;
  select plan::text || '/' || billing_period::text into v_result from steward.households where id = v_household;
  return v_result;
end $$;
select is(pg_temp.old_style_household(), 'family/monthly', 'a household made without a plan is Family, monthly');

-- 10. Family households keep their limits ------------------------------------------------------
select is(pg_temp.try(format(
            $$insert into steward.people (household_id, display_name, role, sign_in_type)
              values (%L, 'Second', 'other_adult', 'none')$$, pg_temp.id('rowan_house'))),
          'ok', 'a Family household can add a second person');
select is(pg_temp.budget_kinds(pg_temp.id('rowan_house')), 'household,personal,personal',
          'who gets a personal budget');

select * from finish();
rollback;
