-- S5.1 Invite an adult (DIP-S5.1 D-5, R-1 to R-4). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'invite tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(83);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
create temporary table t_tokens (name text primary key, invite_id uuid, token text);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.new_user(p_email text default null) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', coalesce(p_email, v_user::text || '@example.invalid'));
  return v_user;
end $$;

create function pg_temp.make_household(p_name text, p_owner text,
                                       p_plan steward.plan_kind default 'family') returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone, plan)
    values (v_household, p_name, v_owner, 'America/Toronto', p_plan);
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, pg_temp.new_user(), p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_birth date default null, p_email text default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), pg_temp.new_user(p_email), p_name, p_role, 'email', date_trunc('month', p_birth)::date);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- The SQLSTATE and message of a setup-level statement, or 'ok'.
create function pg_temp.state_of(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;

create function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Toronto')::date $$;

-- Runs a query that returns one value as the named person under `authenticated` (or as
-- service_role when p_person is null): the value as text, or 'error:<sqlstate>:<message>[:<hint>]'.
create function pg_temp.call_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
  v_hint text;
begin
  if p_person is not null then
    select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  end if;
  begin
    if p_person is null then
      set local role service_role;
    else
      set local role authenticated;
    end if;
    execute p_sql into v_result;
    reset role;
  exception when others then
    reset role;
    get stacked diagnostics v_hint = pg_exception_hint;
    v_result := 'error:' || sqlstate || ':' || sqlerrm || coalesce(nullif(':' || v_hint, ':'), '');
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- create_invite as the named person; keeps the invite id and token under p_key. Returns 'ok'
-- or the error.
create function pg_temp.invite(p_person text, p_name text, p_role text, p_birth date, p_email text,
                               p_key text default null) returns text
language plpgsql as $$
declare
  v_result text := pg_temp.call_as(p_person, format(
    'select i.invite_id::text || '' '' || i.token from steward.create_invite(%L, %L::steward.person_role, %L::integer, %L::integer, %L) i',
    p_name, p_role, extract(year from p_birth)::int, extract(month from p_birth)::int, p_email));
begin
  if v_result ~ '^error:' then
    return v_result;
  end if;
  if p_key is not null then
    delete from t_tokens where name = p_key;
    insert into t_tokens values (p_key, split_part(v_result, ' ', 1)::uuid, split_part(v_result, ' ', 2));
  end if;
  return 'ok';
end $$;

create function pg_temp.token(p_key text) returns text
language sql as $$ select token from t_tokens where name = p_key $$;

create function pg_temp.hash(p_token text) returns text
language sql as $$ select encode(extensions.digest(p_token, 'sha256'), 'hex') $$;

create function pg_temp.invite_id(p_key text) returns uuid
language sql as $$ select invite_id from t_tokens where name = p_key $$;

-- accept_invite as service_role for the token kept under p_key.
create function pg_temp.accept(p_key text, p_user uuid) returns text
language sql as $$
  select pg_temp.call_as(null, format('select steward.accept_invite(%L, %L::uuid)::text',
                                      pg_temp.hash(pg_temp.token(p_key)), p_user))
$$;

create function pg_temp.lookup(p_hash text) returns text
language sql as $$
  select pg_temp.call_as(null, format(
    'select coalesce((select l.household_name || ''|'' || l.inviter_name || ''|'' || l.display_name || ''|'' || l.role || ''|'' || l.email from steward.invite_lookup(%L) l), ''none'')',
    p_hash))
$$;

create function pg_temp.listed(p_person text) returns text
language sql as $$
  select pg_temp.call_as(p_person,
    'select coalesce(string_agg(display_name || '':'' || role || '':'' || email, '','' order by display_name), '''') from steward.household_invites()')
$$;

create function pg_temp.places(p_household text) returns integer
language sql as $$
  select (select count(*)::int from steward.people where household_id = pg_temp.id(p_household) and status = 'active' and deleted_at is null)
       + (select count(*)::int from private.invites where household_id = pg_temp.id(p_household)
            and accepted_at is null and cancelled_at is null and expires_at > now())
$$;

-- Setup -----------------------------------------------------------------------------
-- Elm (family): Ava (owner parent), Pat (parent), Oli (other adult), Kit (child), Ray (removed parent).
-- Hearth (family): Hal (owner), Dee (other adult, dee@example.invalid). Solo (individual): Sol.
select is(pg_temp.make_household('Elm', 'Ava')::text is not null, true, 'setup: Elm household');
-- Ray is removed before Pat joins: a family has at most 2 active parents (STEW-161).
select is(pg_temp.add_person('Elm', 'Ray', 'parent') is not null, true, 'setup: Ray');
update steward.people set status = 'removed' where id = pg_temp.id('Ray');
select is(pg_temp.add_person('Elm', 'Pat', 'parent') is not null, true, 'setup: Pat');
select is(pg_temp.add_person('Elm', 'Oli', 'other_adult', null, 'oli@example.invalid') is not null, true, 'setup: Oli');
select is(pg_temp.add_person('Elm', 'Kit', 'child', date '2014-03-02') is not null, true, 'setup: Kit');
select is(pg_temp.make_household('Hearth', 'Hal')::text is not null, true, 'setup: Hearth household');
select is(pg_temp.add_person('Hearth', 'Dee', 'other_adult', null, 'dee@example.invalid') is not null, true, 'setup: Dee');
select is(pg_temp.make_household('Solo', 'Sol', 'individual')::text is not null, true, 'setup: Solo household');

-- 1. Privileges ---------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'private.invites', 'select'), false,
          'invites: no select for signed-in callers');
select is(has_table_privilege('anon', 'private.invites', 'select'), false, 'invites: no select for anon');
select is(has_function_privilege('anon', 'steward.create_invite(text, steward.person_role, integer, integer, text)', 'execute'), false,
          'create_invite: not for anon');
select is(has_function_privilege('authenticated', 'steward.create_invite(text, steward.person_role, integer, integer, text)', 'execute'), true,
          'create_invite: for signed-in callers (checked inside)');
select is(has_function_privilege('authenticated', 'steward.invite_lookup(text)', 'execute'), false,
          'invite_lookup: server only');
select is(has_function_privilege('authenticated', 'steward.accept_invite(text, uuid)', 'execute'), false,
          'accept_invite: server only');
select is(pg_temp.call_as('Ava', format('select steward.accept_invite(%L, %L::uuid)::text', repeat('a', 64), gen_random_uuid())),
          'error:42501:permission denied for function accept_invite', 'accept_invite: a parent calling it is refused');

-- 2. Who may invite (AC4, R-4) ------------------------------------------------------------
select is(pg_temp.invite('Oli', 'Bea', 'parent', null, 'bea@example.invalid'), 'error:42501:not_allowed',
          'AC4: an other adult is refused');
select is(pg_temp.invite('Kit', 'Bea', 'parent', null, 'bea@example.invalid'), 'error:42501:not_allowed',
          'AC4: a child is refused');
select is(pg_temp.invite('Ray', 'Bea', 'parent', null, 'bea@example.invalid'), 'error:42501:not_allowed',
          'AC4: a removed parent is refused');
select is(pg_temp.invite('Ava', 'Bea', 'other_adult', null, ' BEA@example.invalid ', 'bea'), 'ok', 'AC1: a parent invites Bea');
-- Bea is an other adult: Elm already has 2 parents, the most a family can have (STEW-161).
select is(length(pg_temp.token('bea')), 43, 'the token is 32 random bytes written as 43 characters');
select is((select encode(token_hash, 'hex') from private.invites where id = pg_temp.invite_id('bea')),
          pg_temp.hash(pg_temp.token('bea')), 'only the SHA-256 of the token is stored');
select is((select email || ':' || expires_at::date::text from private.invites where id = pg_temp.invite_id('bea')),
          'bea@example.invalid:' || (now() + interval '7 days')::date::text, 'the email is stored lower-cased and the link ends in 7 days');
select is(pg_temp.listed('Ava'), 'Bea:other_adult:bea@example.invalid', 'AC1: Ava sees the invite');
select is(pg_temp.listed('Pat'), 'Bea:other_adult:bea@example.invalid', 'AC1: the other parent sees it too');
select is(pg_temp.listed('Oli'), '', 'an other adult sees no invites');
select is(pg_temp.listed('Kit'), '', 'a child sees no invites');
select is(pg_temp.listed('Hal'), '', 'another household sees no invites');

-- 3. The checks -------------------------------------------------------------------------
select is(pg_temp.invite('Ava', 'X', 'parent', null, 'not-an-email'), 'error:22023:email_invalid', 'a wrong email is refused');
select is(pg_temp.invite('Ava', '   ', 'parent', null, 'x@example.invalid'), 'error:22023:name_out_of_range', 'a blank name is refused');
select is(pg_temp.invite('Ava', 'Zed', 'child', null, 'zed@example.invalid'), 'error:22023:details_missing',
          'a child needs a birth month and year');
select is(pg_temp.invite('Ava', 'Zed', 'child', (pg_temp.today() + interval '1 month')::date, 'zed@example.invalid'), 'error:22023:birth_date_out_of_range',
          'a child''s birth month follows the S5.2 rule (DIP-S5.7)');
select is(pg_temp.invite('Ava', 'Zed', 'other_adult', date '1990-01-01', 'zed@example.invalid'), 'error:22023:birth_date_not_allowed',
          'an adult has no birth month');
select is(pg_temp.invite('Ava', 'Oli again', 'other_adult', null, 'OLI@example.invalid'), 'error:P0001:already_member',
          'someone already in the household is refused');

-- 4. Places (AC3, R-1) ---------------------------------------------------------------------
-- Uma and Vic fill Elm for this section (7 places: STEW-161) and leave after it.
select pg_temp.add_person('Elm', 'Uma', 'child', date '2016-02-01');
select pg_temp.add_person('Elm', 'Vic', 'child', date '2017-02-01');
select is(pg_temp.places('Elm'), 7, 'Elm: 6 active people and Bea''s invite use 7 places');
select is(pg_temp.invite('Ava', 'Cal', 'other_adult', null, 'cal@example.invalid'), 'error:P0001:limit_reached:All 7 places are used',
          'AC3: the invite that would be an eighth place is refused');
select is(pg_temp.call_as('Ava', format('select steward.prepare_add_child(%L, 2016, 1, ''none'', null)::text', 'Lu')),
          'error:P0001:limit_reached:A family can have 5 children', 'AC3: an open invite also holds the place against a new child');
select is(pg_temp.state_of(format('insert into steward.people (household_id, auth_user_id, display_name, role, sign_in_type) values (%L, %L, ''Fay'', ''other_adult'', ''email'')',
                                  pg_temp.id('Elm'), pg_temp.new_user())),
          'P0001:limit_reached', 'AC3: an open invite also holds the place against any new person');
select is(pg_temp.invite('Sol', 'Sam', 'parent', null, 'sam@example.invalid'), 'error:P0001:limit_reached:This plan is for one person',
          'AC3: the Individual plan refuses with its own words');
update steward.people set status = 'removed' where household_id = pg_temp.id('Elm') and display_name in ('Uma', 'Vic');

-- Cancel and renew: parents of the household only (R-4).
select is(pg_temp.call_as('Oli', format('select steward.cancel_invite(%L)::text', pg_temp.invite_id('bea'))),
          'error:42501:not_allowed', 'an other adult can''t cancel');
select is(pg_temp.call_as('Kit', format('select steward.cancel_invite(%L)::text', pg_temp.invite_id('bea'))),
          'error:42501:not_allowed', 'a child can''t cancel');
select is(pg_temp.call_as('Hal', format('select steward.cancel_invite(%L)::text', pg_temp.invite_id('bea'))),
          'error:P0001:invite_closed', 'another household''s parent can''t cancel');
select is(pg_temp.call_as('Oli', format('select t.token from steward.renew_invite_token(%L) t', pg_temp.invite_id('bea'))),
          'error:42501:not_allowed', 'an other adult can''t renew');
select is(pg_temp.call_as('Kit', format('select t.token from steward.renew_invite_token(%L) t', pg_temp.invite_id('bea'))),
          'error:42501:not_allowed', 'a child can''t renew');
select is(pg_temp.call_as('Hal', format('select t.token from steward.renew_invite_token(%L) t', pg_temp.invite_id('bea'))),
          'error:P0001:invite_closed', 'another household''s parent can''t renew');

-- Renew: a new link; the old one stops working (B-2).
select is(pg_temp.lookup(pg_temp.hash(pg_temp.token('bea'))), 'Elm|Ava|Bea|other_adult|bea@example.invalid',
          'R-6: the lookup gives the household, the inviter, the name, the role and the email');
insert into t_tokens values ('bea-old', pg_temp.invite_id('bea'), pg_temp.token('bea'));
update t_tokens set token = pg_temp.call_as('Pat', format('select t.token from steward.renew_invite_token(%L) t', pg_temp.invite_id('bea')))
  where name = 'bea';
select is(length(pg_temp.token('bea')), 43, 'the other parent renews the link');
select is(pg_temp.lookup(pg_temp.hash(pg_temp.token('bea-old'))), 'none', 'the old link stops working');
select is(pg_temp.lookup(pg_temp.hash(pg_temp.token('bea'))), 'Elm|Ava|Bea|other_adult|bea@example.invalid', 'the new link works');
select is(pg_temp.lookup(repeat('0', 64)), 'none', 'an unknown hash finds nothing');
select is(pg_temp.lookup('not hex'), 'none', 'a malformed hash finds nothing');

-- A new invite to the same address replaces the open one (R-2).
select is(pg_temp.invite('Ava', 'Bea B', 'other_adult', null, 'bea@example.invalid', 'bea2'), 'ok',
          'R-2: inviting the same email again is allowed (it takes the same place)');
select is(pg_temp.lookup(pg_temp.hash(pg_temp.token('bea'))), 'none', 'R-2: the replaced invite''s link stops working');
select is(pg_temp.listed('Ava'), 'Bea B:other_adult:bea@example.invalid', 'R-2: one open invite per email');

-- Cancel frees the place.
select is(pg_temp.call_as('Ava', format('select steward.cancel_invite(%L)::text', pg_temp.invite_id('bea2'))), '',
          'a parent cancels the invite');
select is(pg_temp.places('Elm'), 4, 'the cancelled invite frees its place');
select is(pg_temp.accept('bea2', pg_temp.new_user('bea.cancelled@example.invalid')), 'error:P0001:invite_closed', 'a cancelled link can''t be used');

-- An expired invite frees its place by itself.
select is(pg_temp.invite('Ava', 'Cal', 'other_adult', null, 'cal@example.invalid', 'cal'), 'ok', 'Ava invites Cal');
update private.invites set expires_at = now() - interval '1 minute' where id = pg_temp.invite_id('cal');
select is(pg_temp.places('Elm'), 4, 'an expired invite holds no place');
select is(pg_temp.lookup(pg_temp.hash(pg_temp.token('cal'))), 'none', 'an expired link finds nothing');
select is(pg_temp.accept('cal', pg_temp.new_user('cal@example.invalid')), 'error:P0001:invite_closed', 'an expired link can''t be used');

-- 5. Accept (AC2, bound to the email, R-3) ------------------------------------------------------
select is(pg_temp.invite('Ava', 'Bea', 'other_adult', null, 'bea@example.invalid', 'bea3'), 'ok', 'Ava invites Bea again');
select is(pg_temp.accept('bea3', pg_temp.new_user('someone@example.invalid')), 'error:22023:unknown_user',
          'bound to the email: an account with another email is refused');
select is(pg_temp.accept('bea3', null), 'error:22023:unknown_user', 'no account is refused');
insert into t_ids values ('bea-user', pg_temp.new_user('BEA@example.invalid'));
select is(pg_temp.accept('bea3', pg_temp.id('bea-user')) ~ '^[0-9a-f-]{36}$', true, 'AC2: Bea accepts');
select is((select p.display_name || ':' || p.role || ':' || p.sign_in_type || ':' || p.status from steward.people p
           where p.auth_user_id = pg_temp.id('bea-user') and p.household_id = pg_temp.id('Elm')),
          'Bea:other_adult:email:active', 'AC2: Bea joins Elm as an other adult who signs in by email');
select is((select count(*)::int from steward.budgets b join steward.people p on p.id = b.owner_person_id
           where p.auth_user_id = pg_temp.id('bea-user') and b.kind = 'personal'), 1, 'AC2: with her personal budget');
select is(pg_temp.accept('bea3', pg_temp.new_user('bea.again@example.invalid')), 'error:P0001:invite_closed', 'single use: the link works once');
select is(pg_temp.listed('Ava'), '', 'the accepted invite leaves the list');
-- Free a place in Elm: Kit leaves.
update steward.people set status = 'removed' where id = pg_temp.id('Kit');

-- An email child (B-6).
select is(pg_temp.invite('Pat', 'Eve', 'child', date '2012-09-09', 'eve@example.invalid', 'eve'), 'ok', 'B-6: a parent invites a child by email');
select is(pg_temp.accept('eve', pg_temp.new_user('eve@example.invalid')) ~ '^[0-9a-f-]{36}$', true, 'B-6: Eve accepts');
select is((select p.role || ':' || p.birth_month::text || ':' || p.sign_in_type from steward.people p
           where p.display_name = 'Eve' and p.household_id = pg_temp.id('Elm')),
          'child:2012-09-01:email', 'B-6: Eve is a child with their birth month who signs in by email');

-- One household per sign-in (R-3): Dee already belongs to Hearth.
select is(pg_temp.invite('Hal', 'Dee', 'parent', null, 'dee@example.invalid', 'dee'), 'error:P0001:already_member',
          'Hearth can''t invite Dee, who is already in Hearth');
-- Free a place in Elm: Eve leaves.
update steward.people set status = 'removed' where display_name = 'Eve' and household_id = pg_temp.id('Elm');
select is(pg_temp.invite('Ava', 'Dee', 'other_adult', null, 'dee@example.invalid', 'dee'), 'ok', 'Elm invites Dee''s email');
select is(pg_temp.accept('dee', (select auth_user_id from steward.people where id = pg_temp.id('Dee'))),
          'error:P0001:already_in_household', 'R-3: an account that already belongs to a household is refused');
select is((select accepted_at is null and cancelled_at is null from private.invites where id = pg_temp.invite_id('dee')), true,
          'R-3: nothing is made and the invite stays open');

-- 6. The accept race under the household lock (R-1) -------------------------------------------
-- Elm now has Ava, Pat, Oli and Bea; Uma and Vic come back. Gus's invite holds the last place.
select is(pg_temp.call_as('Ava', format('select steward.cancel_invite(%L)::text', pg_temp.invite_id('dee'))), '', 'Dee''s invite cancelled');
update steward.people set status = 'active' where household_id = pg_temp.id('Elm') and display_name in ('Uma', 'Vic');
select is(pg_temp.invite('Ava', 'Gus', 'other_adult', null, 'gus@example.invalid', 'gus'), 'ok', 'Ava invites Gus for the last place');
-- The place is taken anyway while the invite is out (it lapsed and the household filled up),
-- then the invite is found open again: accepting must re-check and make nothing.
update private.invites set expires_at = now() - interval '1 minute' where id = pg_temp.invite_id('gus');
select is(pg_temp.add_person('Elm', 'Fay', 'other_adult') is not null, true, 'the lapsed place is taken by Fay');
update private.invites set expires_at = now() + interval '1 day' where id = pg_temp.invite_id('gus');
insert into t_ids values ('gus-user', pg_temp.new_user('gus@example.invalid'));
select is(pg_temp.accept('gus', pg_temp.id('gus-user')), 'error:P0001:limit_reached:All 7 places are used',
          'R-1: accepting into a full household is refused');
select is((select count(*)::int from steward.people where auth_user_id = pg_temp.id('gus-user')), 0, 'R-1: no person is made');
select is((select accepted_at is null from private.invites where id = pg_temp.invite_id('gus')), true, 'R-1: the invite is not used up');

-- 7. An inviter who is no longer a parent ---------------------------------------------------------
update steward.people set status = 'removed' where id = pg_temp.id('Fay');
update steward.people set status = 'removed' where household_id = pg_temp.id('Elm') and display_name in ('Uma', 'Vic');
update steward.people set status = 'removed' where id = pg_temp.id('Pat');
select is(pg_temp.invite('Ava', 'Hana', 'other_adult', null, 'hana@example.invalid', 'hana'), 'ok', 'Ava invites Hana');
update private.invites set invited_by = pg_temp.id('Pat') where id = pg_temp.invite_id('hana');
select is(pg_temp.accept('hana', pg_temp.new_user('hana@example.invalid')), 'error:42501:not_allowed',
          'an invite from someone who is no longer an active parent can''t be accepted');

select * from finish();
rollback;
