-- S5.6 In-app badge and notices (DIP-S5.6 Tests; TC-5.6-1 to TC-5.6-3). Invented names only.
-- On top of S2.4's notice tests: the unread count the badge reads, per person; the actor's name the
-- card reads; "Got it" with the phone's own statement; nothing else is writable.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'notice tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(24);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.make_household(p_name text, p_owner text, p_owner_name text) returns uuid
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
    values (v_owner, v_household, v_user, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_key text, p_name text, p_role steward.person_role,
                                   p_birth date default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email', date_trunc('month', p_birth)::date);
  insert into t_ids values (p_key, v_id);
  return v_id;
end $$;

create function pg_temp.sign_in_as(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- Runs a count query as the named person (null: nobody signed in, as anon).
create function pg_temp.count_as(p_person text, p_sql text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  if p_person is null then
    perform pg_temp.sign_out();
    set local role anon;
  else
    perform pg_temp.sign_in_as(p_person);
    set local role authenticated;
  end if;
  execute p_sql into v_count;
  reset role;
  perform pg_temp.sign_out();
  return v_count;
end $$;

-- Runs a statement as the named person; 'ok' or the SQLSTATE it raised.
create function pg_temp.try_as(p_person text, p_sql text) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(p_person);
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

-- The badge's read (DIP-S5.6 D-1): the caller's unread notices, with no person filter (RLS does it).
create function pg_temp.unread_as(p_person text) returns bigint
language sql as $$ select pg_temp.count_as(p_person, 'select count(*) from steward.notices where read_at is null') $$;

-- Unread notices of one person, read past RLS.
create function pg_temp.unread_of(p_person text) returns bigint
language sql as $$
  select count(*) from steward.notices where recipient_person_id = pg_temp.id(p_person) and read_at is null
$$;

-- "Got it" exactly as the phone sends it (markNoticeRead).
create function pg_temp.got_it(p_notice uuid) returns text
language sql as $$
  select format('update steward.notices set read_at = now() where id = %L and read_at is null', p_notice)
$$;

-- Fixtures ---------------------------------------------------------------------------
select pg_temp.make_household('h1', 'owner', 'Jo Owner');
select pg_temp.add_person('h1', 'p2', 'Sam Second', 'parent');
-- h1 has 3 parents, as a household from before STEW-161 can (B-2 (a)). The limit trigger is off
-- only while the third parent is set up.
alter table steward.people disable trigger people_limit;
select pg_temp.add_person('h1', 'p3', 'Ria Third', 'parent');
alter table steward.people enable trigger people_limit;
select pg_temp.add_person('h1', 'kid', 'Kit Young', 'child', date '2015-06-01');
select pg_temp.add_person('h1', 'aunt', 'Ada Aunt', 'other_adult');
select pg_temp.make_household('h2', 'owner2', 'Lee Other');
select pg_temp.add_person('h2', 'q2', 'Max Other', 'parent');

-- AC1 / TC-5.6-1: an unread notice is counted for its recipient --------------------------------
select is(pg_temp.try_as('owner', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          'ok', 'the owner turns parent visibility off');
select is(pg_temp.unread_as('p2'), 1::bigint, 'the second parent''s badge reads 1');
select is(pg_temp.unread_as('p3'), 1::bigint, 'the third parent''s badge reads 1');
select is(pg_temp.count_as('p2', format(
            $$select count(*) from steward.notices n join steward.people p on p.id = (n.payload ->> 'changed_by')::uuid
              where p.display_name = %L and n.payload ->> 'new' = 'false'$$, 'Jo Owner')),
          1::bigint, 'the second parent reads who made the change, for the card');
select is(pg_temp.count_as('p2', $$select count(*) from steward.households where time_zone = 'America/Toronto'$$),
          1::bigint, 'and the household time zone, for the card''s date');

-- AC3 / TC-5.6-3: nobody else sees them -------------------------------------------------------
select is(pg_temp.unread_as('owner'), 0::bigint, 'the owner who made the change has no notice');
select is(pg_temp.unread_as('kid'), 0::bigint, 'a child has no notice and no badge');
select is(pg_temp.unread_as('aunt'), 0::bigint, 'an other adult has no notice and no badge');
select is(pg_temp.unread_as('owner2'), 0::bigint, 'the owner of another household sees none');
select is(pg_temp.unread_as('q2'), 0::bigint, 'a parent of another household sees none');
select is(pg_temp.unread_as(null), 0::bigint, 'nobody signed in sees none');
select is(pg_temp.count_as('p2', 'select count(*) from steward.notices'), 1::bigint,
          'the second parent reads only their own notice, not the third parent''s');

-- AC2 / TC-5.6-2: "Got it" lowers the count ----------------------------------------------------
create temporary table t_notices as
  select recipient_person_id, id from steward.notices where household_id = pg_temp.id('h1');
create function pg_temp.notice_of(p_person text) returns uuid
language sql as $$ select id from t_notices where recipient_person_id = pg_temp.id(p_person) $$;

select is(pg_temp.try_as('kid', pg_temp.got_it(pg_temp.notice_of('p3'))), 'ok', 'a child''s "Got it" on someone else''s notice raises nothing');
select is(pg_temp.unread_of('p3'), 1::bigint, 'but changes nothing');
select is(pg_temp.try_as('p2', pg_temp.got_it(pg_temp.notice_of('p3'))), 'ok', 'another parent''s "Got it" on it raises nothing');
select is(pg_temp.unread_of('p3'), 1::bigint, 'and changes nothing either');
select is(pg_temp.try_as('p2', pg_temp.got_it(pg_temp.notice_of('p2'))), 'ok', 'the second parent presses "Got it"');
select is(pg_temp.unread_as('p2'), 0::bigint, 'their count goes down to 0');
select is(pg_temp.unread_as('p3'), 1::bigint, 'the third parent''s notice stays unread');

-- Only read_at is writable; nothing is added or removed through the API --------------------------
select is(pg_temp.try_as('p3', format($$insert into steward.notices (household_id, recipient_person_id, kind, payload)
                                        values (%L, %L, 'visibility_changed', '{"changed_by": null, "old": true, "new": false}')$$,
                                        pg_temp.id('h1'), pg_temp.id('p3'))),
          '42501', 'a parent cannot add a notice');
select is(pg_temp.try_as('p3', format('delete from steward.notices where id = %L', pg_temp.notice_of('p3'))),
          '42501', 'a parent cannot delete a notice to clear the badge');
select is(pg_temp.try_as('p3', format('update steward.notices set recipient_person_id = %L where id = %L', pg_temp.id('p2'), pg_temp.notice_of('p3'))),
          '42501', 'a notice cannot be handed to someone else');

-- A later change makes a new notice ------------------------------------------------------------
select is(pg_temp.try_as('owner', format('update steward.households set parent_visibility = true where id = %L', pg_temp.id('h1'))),
          'ok', 'the owner turns parent visibility back on');
select is(pg_temp.count_as('p2', $$select count(*) from steward.notices where read_at is null and payload ->> 'new' = 'true'$$),
          1::bigint, 'the second parent''s badge reads 1 again, for the new change');

select finish();
rollback;
