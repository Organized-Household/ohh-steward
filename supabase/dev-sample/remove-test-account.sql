-- Dev only: removes one test account so its email can sign up fresh for the Stripe test.
-- Joseph, Dec 22 2026: "okay can you or Bhong remove those users in the db.. i need those test
-- accounts for this testing." and "Keep the reviewer login" (the app reviewer's login stays).
-- Run by .github/workflows/db-dev-remove-test-account.yml, which refuses any database but dev.
-- Never run this on prod.
--
-- The emails are matched by their SHA-256 (lower case), so no address is written in the repo:
--   remove: 9ed36284… (the owner's test account named in his message)
--   keep:   d2e3b67e… (the app reviewer's login: the script stops if it would be touched)
--
-- Two modes, chosen by the psql variable `apply`:
--   off (the default, and every run started by a push): does everything below, prints what it
--       removed, then ROLLS BACK. Nothing changes.
--   on (only a hand-started run with "apply" ticked): the same, then COMMIT.
--
-- What it removes: the Auth sign-in with that email; if it is in a household, that household and
-- everything in it (members, budgets, accounts, entries, history, invites: all of them go with
-- the household by the database's own cascade) and the sign-ins of that household's members.
-- It stops, changing nothing, if: more than one sign-in has that email; the sign-in is in more
-- than one household; any member's sign-in is also used outside that household; the reviewer's
-- login is a member; or anything outside that household changes.
-- If no sign-in has that email it says so and changes nothing (safe to run twice).

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply off
\endif
-- CI's test passes made-up hashes; the workflow passes none, so these defaults are used.
\if :{?remove_hash}
\else
  \set remove_hash 9ed36284db569222c89b7b4d431f73ab30b4cbdf786591e4612b707e843e293d
\endif
\if :{?keep_hash}
\else
  \set keep_hash d2e3b67e0dc1bce40317f29257f747b54a718c089f1975e948e64395cb4b5131
\endif

begin;
select set_config('steward.remove_hash', :'remove_hash', true) as remove_set, set_config('steward.keep_hash', :'keep_hash', true) as keep_set \gset

do $$
declare
  c_remove constant text := current_setting('steward.remove_hash');
  c_keep constant text := current_setting('steward.keep_hash');
  v_users uuid[];
  v_user uuid;
  v_keep uuid;
  v_households uuid[];
  v_household uuid;
  v_member_users uuid[];
  v_outside integer;
  v_table record;
  v_count bigint;
  v_households_before bigint;
  v_users_before bigint;
  v_rest_before text;
  v_rest_after text;
  v_keep_before text;
  v_keep_after text;
begin
  select array_agg(u.id) into v_users from auth.users u
   where encode(extensions.digest(lower(u.email), 'sha256'), 'hex') = c_remove;
  if v_users is null then
    raise notice 'No sign-in has that email. Nothing to remove.';
    return;
  end if;
  if cardinality(v_users) > 1 then
    raise exception 'More than one sign-in has that email. Nothing was changed.';
  end if;
  v_user := v_users[1];

  select u.id into v_keep from auth.users u
   where encode(extensions.digest(lower(u.email), 'sha256'), 'hex') = c_keep;

  select array_agg(distinct p.household_id) into v_households from steward.people p where p.auth_user_id = v_user;
  if cardinality(v_households) > 1 then
    raise exception 'That sign-in is in more than one household. Nothing was changed.';
  end if;
  v_household := v_households[1];

  if v_household is null then
    v_member_users := array[v_user];
    raise notice 'The sign-in is in no household. Only the sign-in goes.';
  else
    select array_agg(distinct p.auth_user_id) into v_member_users
      from steward.people p where p.household_id = v_household and p.auth_user_id is not null;
    v_member_users := array(select distinct x from unnest(v_member_users || v_user) x);
    select count(*) into v_outside from steward.people p
     where p.auth_user_id = any(v_member_users) and p.household_id <> v_household;
    if v_outside > 0 then
      raise exception 'A member''s sign-in is also used in another household. Nothing was changed.';
    end if;
  end if;
  if v_keep is not null and v_keep = any(v_member_users) then
    raise exception 'The app reviewer''s login is in this household. Nothing was changed.';
  end if;

  -- What goes, by table (counts only; no names or amounts are printed).
  raise notice '=== Will remove';
  raise notice 'Sign-ins: % (the test account plus its household''s member logins)', cardinality(v_member_users);
  if v_household is not null then
    raise notice 'Households: 1';
    for v_table in
      select c.table_name from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
       where c.table_schema = 'steward' and c.column_name = 'household_id' and t.table_type = 'BASE TABLE'
       order by c.table_name
    loop
      execute format('select count(*) from steward.%I where household_id = $1', v_table.table_name)
        into v_count using v_household;
      if v_count > 0 then
        raise notice '  %: %', v_table.table_name, v_count;
      end if;
    end loop;
  end if;

  -- Everything outside this household, to prove it is untouched.
  select count(*) into v_households_before from steward.households;
  select count(*) into v_users_before from auth.users;
  select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) into v_rest_before
    from steward.people p where p.household_id is distinct from v_household;
  select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) into v_keep_before
    from steward.people p where p.auth_user_id = v_keep;

  if v_household is not null then
    delete from steward.households where id = v_household;  -- the rest goes by cascade
  end if;
  delete from auth.users where id = any(v_member_users);

  select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) into v_rest_after
    from steward.people p where p.household_id is distinct from v_household;
  select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) into v_keep_after
    from steward.people p where p.auth_user_id = v_keep;
  if v_rest_after is distinct from v_rest_before or v_keep_after is distinct from v_keep_before then
    raise exception 'People outside that household would have changed. Everything was rolled back.';
  end if;
  if (select count(*) from steward.households) <> v_households_before - (case when v_household is null then 0 else 1 end)
     or (select count(*) from auth.users) <> v_users_before - cardinality(v_member_users) then
    raise exception 'More would have been removed than planned. Everything was rolled back.';
  end if;
  if exists (select 1 from auth.users u where encode(extensions.digest(lower(u.email), 'sha256'), 'hex') = c_remove) then
    raise exception 'The sign-in is still there. Everything was rolled back.';
  end if;

  raise notice '=== Checks';
  raise notice 'Everything outside that household: unchanged (checked)';
  raise notice 'App reviewer''s login: %', case when v_keep is null then 'not found on this database' else 'untouched (checked)' end;
  raise notice 'The email can sign up again: no sign-in has it now';
end $$;

\if :apply
  commit;
  \echo 'RESULT: applied. The test account above is removed.'
\else
  rollback;
  \echo 'RESULT: preview only. Everything above was rolled back; nothing changed.'
\endif
