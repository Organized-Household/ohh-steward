-- S3.6 Optional two-step sign-in (DIP-S3.6 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- The route tests (tooling/db-tests/two-step.routes.test.ts) cover the same rules through
-- Supabase Auth: a real authenticator, real codes and real sessions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(51);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
grant select on t_ids to authenticated;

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
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_sign_in steward.sign_in_type, p_username text default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := case when p_sign_in = 'none' then null else gen_random_uuid() end;
begin
  if v_user is not null then
    insert into auth.users (id, aud, role, email)
      values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  end if;
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, p_sign_in, p_username,
            case when p_role = 'child' then date_trunc('month', current_date - interval '11 years')::date end);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.auth_id(p_person text) returns uuid
language sql as $$ select auth_user_id from steward.people where id = pg_temp.id(p_person) $$;

-- An authenticator for the person (no secret: none is needed for these checks).
create function pg_temp.add_factor(p_person text, p_status auth.factor_status) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
    values (v_id, pg_temp.auth_id(p_person), 'Authenticator ' || left(v_id::text, 4), 'totp', p_status, now(), now());
  return v_id;
end $$;

create function pg_temp.new_session(p_person text) returns uuid
language plpgsql as $$
declare
  v_session uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id) values (v_session, pg_temp.auth_id(p_person));
  insert into auth.refresh_tokens (token, user_id, session_id)
    values (md5(random()::text), pg_temp.auth_id(p_person)::text, v_session);
  return v_session;
end $$;

-- Makes the person the caller; aal is the session's assurance level (null: no claim at all).
create function pg_temp.sign_in_as(p_person text, p_aal text default 'aal1', p_session uuid default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_strip_nulls(json_build_object('sub', pg_temp.auth_id(p_person), 'aal', p_aal, 'session_id', p_session))::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- my_person rows / household_people rows / any budget / any entry, under `authenticated`.
create function pg_temp.reads(p_person text, p_aal text default 'aal1', p_session uuid default null) returns text
language plpgsql as $$
declare
  v_me bigint; v_people bigint; v_budgets bigint; v_tx bigint;
begin
  perform pg_temp.sign_in_as(p_person, p_aal, p_session);
  set local role authenticated;
  select count(*) into v_me from steward.my_person();
  select count(*) into v_people from steward.household_people();
  select count(*) into v_budgets from steward.budgets;
  select count(*) into v_tx from steward.transactions;
  reset role;
  perform pg_temp.sign_out();
  return format('%s/%s/%s/%s', v_me, least(v_people, 1), least(v_budgets, 1), least(v_tx, 1));
end $$;

-- Runs a statement under `authenticated` as the person: 'ok' or the SQLSTATE.
create function pg_temp.try_as(p_person text, p_sql text, p_aal text default 'aal1') returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(p_person, p_aal);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- A boolean answer under `authenticated` as the person.
create function pg_temp.ok_as(p_person text, p_aal text) returns boolean
language plpgsql as $$
declare
  v boolean;
begin
  perform pg_temp.sign_in_as(p_person, p_aal);
  set local role authenticated;
  select steward.my_two_step_ok() into v;
  reset role;
  perform pg_temp.sign_out();
  return v;
end $$;

-- people_with_two_step() as the person: the names, sorted, comma-separated ('' when none).
create function pg_temp.with_two_step(p_person text, p_aal text default 'aal1') returns text
language plpgsql as $$
declare
  v text;
begin
  perform pg_temp.sign_in_as(p_person, p_aal);
  set local role authenticated;
  select coalesce(string_agg(t.name, ',' order by t.name), '') into v
    from steward.people_with_two_step() w join t_ids t on t.id = w.person_id;
  reset role;
  perform pg_temp.sign_out();
  return v;
end $$;

create function pg_temp.prepare_as(p_person text, p_target text, p_aal text default 'aal1') returns text
language sql as $$
  select pg_temp.try_as(p_person, format('select * from steward.prepare_two_step_removal(%L)', pg_temp.id(p_target)), p_aal)
$$;

-- Setup -----------------------------------------------------------------------------
-- Household a: parent Avery (owner), parent Blake, other adult Casey, child Sam (PIN),
-- parent Rory (removed). Household b: parent Morgan, child Nell (no sign-in).
select pg_temp.make_household('a', 'Avery');
-- Rory is removed before the second parent joins: a family has at most 2 active parents (STEW-161).
select pg_temp.add_person('a', 'Rory', 'parent', 'email');
update steward.people set status = 'removed' where id = pg_temp.id('Rory');
select pg_temp.make_household('b', 'Morgan');
select pg_temp.add_person('a', 'Blake', 'parent', 'email');
select pg_temp.add_person('a', 'Casey', 'other_adult', 'email');
select pg_temp.add_person('a', 'Sam', 'child', 'username_pin', 'sam');
select pg_temp.add_person('b', 'Nell', 'child', 'none');
insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
  select b.household_id, b.id, 'account', 'Test chequing', b.currency, 100
  from steward.budgets b where b.owner_person_id = pg_temp.id('Avery') and b.kind = 'personal';
select pg_temp.sign_in_as('Avery');
insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
  select r.household_id, r.budget_id, r.id, 5, 'Test lunch', current_date
  from steward.balance_records r where r.name = 'Test chequing';
select pg_temp.sign_out();

-- 1. The rule (D-1) ------------------------------------------------------------------
select is(pg_temp.reads('Avery'), '1/1/1/1', 'no authenticator: a password-only session works as before');
select is(pg_temp.reads('Avery', null), '1/1/1/1', 'no authenticator: a token without an aal claim works as before');
select pg_temp.add_factor('Avery', 'unverified');
select is(pg_temp.reads('Avery'), '1/1/1/1', 'a half-set-up (unverified) authenticator changes nothing');
select pg_temp.add_factor('Avery', 'verified');
select is(pg_temp.reads('Avery'), '0/0/0/0', 'verified authenticator, password-only session: no person, nothing to read');
select is(pg_temp.reads('Avery', null), '0/0/0/0', 'verified authenticator, no aal claim: counted as password-only');
select is(pg_temp.reads('Avery', 'aal2'), '1/1/1/1', 'verified authenticator, session passed the code: works');
select is(pg_temp.try_as('Avery', $$ select steward.set_my_body_font('lato') $$), '42501',
          'verified authenticator, password-only session: a change is refused');
select is(pg_temp.try_as('Avery', $$ select steward.set_my_body_font('lato') $$, 'aal2'), 'ok',
          'verified authenticator, session passed the code: a change goes through');
select isnt(pg_temp.try_as('Avery', (select format($$ insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
            values (%L, %L, %L, 3, 'Test snack', current_date) $$, r.household_id, r.budget_id, r.id)
            from steward.balance_records r where r.name = 'Test chequing')),
          'ok', 'verified authenticator, password-only session: a new entry is refused');
select is(pg_temp.reads('Blake'), '1/1/1/1', 'another person in the household without one is not affected');
select is((select count(*)::int from auth.mfa_factors where user_id = pg_temp.auth_id('Blake')), 0, 'Blake has no authenticator');

-- Earlier rules still win.
select pg_temp.add_factor('Casey', 'verified');
insert into private.temporary_passwords (person_id, set_by) values (pg_temp.id('Casey'), pg_temp.id('Avery'));
select is(pg_temp.reads('Casey', 'aal2'), '0/0/0/0', 'a temporary password still wins over a passed code');
delete from private.temporary_passwords where person_id = pg_temp.id('Casey');
select is(pg_temp.reads('Casey', 'aal2'), '1/1/1/0', 'once the temporary password is gone, the passed code works (an other adult sees no one else''s entries)');

-- my_two_step_ok
select is(pg_temp.ok_as('Avery', 'aal1'), false, 'my_two_step_ok: false for a password-only session with an authenticator');
select is(pg_temp.ok_as('Avery', 'aal2'), true, 'my_two_step_ok: true once the code is passed');
select is(pg_temp.ok_as('Blake', 'aal1'), true, 'my_two_step_ok: true for someone without one');
select is(pg_get_function_arguments('steward.my_two_step_ok()'::regprocedure), '', 'my_two_step_ok takes no person: it only ever checks the caller');

-- Build note 1: the private check is not callable from outside.
select is(pg_temp.try_as('Blake', $$ select private.two_step_ok() $$), '42501', 'authenticated cannot call private.two_step_ok');
select ok(not has_function_privilege('authenticated', 'private.two_step_ok()', 'execute'), 'no execute on private.two_step_ok for authenticated');
select ok(not has_function_privilege('anon', 'private.two_step_ok()', 'execute'), 'no execute on private.two_step_ok for anon');
select ok((select prosecdef from pg_proc where oid = 'private.two_step_ok()'::regprocedure), 'private.two_step_ok is security definer');
select is((select proconfig from pg_proc where oid = 'private.two_step_ok()'::regprocedure), array['search_path=""'], 'private.two_step_ok has an empty search_path');
select ok(has_function_privilege('authenticated', 'steward.my_two_step_ok()', 'execute'), 'authenticated may call my_two_step_ok');
select ok(not has_function_privilege('anon', 'steward.my_two_step_ok()', 'execute'), 'anon may not call my_two_step_ok');

-- 2. Who has it on (D-2) ----------------------------------------------------------------
select pg_temp.add_factor('Sam', 'unverified');
select is(pg_temp.with_two_step('Blake'), 'Avery,Casey', 'a parent sees who has it on (verified only)');
select is(pg_temp.with_two_step('Avery', 'aal2'), 'Casey', 'the owner, past the code, sees the others, never themselves');
select is(pg_temp.with_two_step('Avery'), '', 'the owner on a password-only session sees nothing');
select is(pg_temp.with_two_step('Casey', 'aal2'), '', 'an other adult sees nothing');
select is(pg_temp.with_two_step('Sam'), '', 'a child sees nothing');
select is(pg_temp.with_two_step('Morgan'), '', 'a parent in another household sees nothing');
select ok(not has_function_privilege('anon', 'steward.people_with_two_step()', 'execute'), 'anon may not call people_with_two_step');

-- 3. Who may remove it (D-2, B-2 (a)) ------------------------------------------------------
select is(pg_temp.prepare_as('Blake', 'Avery'), 'ok', 'a parent may remove the owner''s');
select is(pg_temp.prepare_as('Blake', 'Casey'), 'ok', 'a parent may remove an other adult''s');
select is(pg_temp.prepare_as('Blake', 'Sam'), 'ok', 'a parent may remove a child''s');
select is(pg_temp.prepare_as('Avery', 'Blake', 'aal2'), 'ok', 'the owner, past the code, may remove a parent''s');
select is(pg_temp.prepare_as('Avery', 'Blake'), '42501', 'the owner on a password-only session may not');
select is(pg_temp.prepare_as('Casey', 'Avery', 'aal2'), '42501', 'an other adult may not');
select is(pg_temp.prepare_as('Sam', 'Avery'), '42501', 'a child may not');
select is(pg_temp.prepare_as('Blake', 'Blake'), '42501', 'nobody removes their own here');
select is(pg_temp.prepare_as('Morgan', 'Avery'), '42501', 'a parent in another household may not');
select is(pg_temp.prepare_as('Blake', 'Rory'), '42501', 'not for a removed person');
select is(pg_temp.prepare_as('Morgan', 'Nell'), '42501', 'not for a person without a sign-in');
select is((select format('%s/%s', actor_person_id = pg_temp.id('Blake'), member_auth_user_id = pg_temp.auth_id('Avery'))
             from (select set_config('request.jwt.claims', json_build_object('sub', pg_temp.auth_id('Blake'), 'aal', 'aal1')::text, true)) s,
                  lateral steward.prepare_two_step_removal(pg_temp.id('Avery'))),
          't/t', 'prepare answers the parent''s person id and the member''s sign-in');
select pg_temp.sign_out();

-- 4. Recording the removal (D-2; build note 2) -----------------------------------------
select pg_temp.new_session('Avery');
select pg_temp.new_session('Avery');
delete from auth.mfa_factors where user_id = pg_temp.auth_id('Avery');  -- as the route does with the admin API
select steward.record_two_step_removal(pg_temp.id('Blake'), pg_temp.id('Avery'));
select is((select count(*)::int from auth.sessions where user_id = pg_temp.auth_id('Avery'))
          + (select count(*)::int from auth.refresh_tokens where user_id = pg_temp.auth_id('Avery')::text),
          0, 'every session and refresh token of the member is gone');
select ok(exists (select 1 from private.session_cutoffs where person_id = pg_temp.id('Avery')), 'a session cutoff is written');
select is(pg_temp.reads('Avery', 'aal2', gen_random_uuid()), '0/0/0/0', 'an old access token of the member is refused at once');
select is(pg_temp.reads('Avery', 'aal1', pg_temp.new_session('Avery')), '1/1/1/1', 'a new password-only sign-in works again');
select is((select format('%s|%s|%s', a.actor_person_id = pg_temp.id('Blake'), a.before, a.after)
             from steward.audit_events a where a.kind = 'two_step_removed' and a.row_id = pg_temp.id('Avery')),
          't|{"two_step": "on"}|{"two_step": "removed"}', 'one history row naming the parent, with no secrets');
select is((select format('%s|%s', n.payload ->> 'removed_by' = pg_temp.id('Blake')::text, n.payload ->> 'removed_by_name')
             from steward.notices n where n.kind = 'two_step_removed' and n.recipient_person_id = pg_temp.id('Avery')),
          't|Blake', 'the member gets one notice naming the parent');
select throws_ok(format($$ insert into steward.notices (household_id, recipient_person_id, kind, payload)
                           values (%L, %L, 'two_step_removed', '{"removed_by": "x", "secret": "y"}') $$, pg_temp.id('a'), pg_temp.id('Avery')),
                 '23514', null, 'a two_step_removed notice takes only who removed it');
select ok(not has_function_privilege('authenticated', 'steward.record_two_step_removal(uuid, uuid)', 'execute'),
          'record_two_step_removal is server only');

select * from finish();
rollback;
