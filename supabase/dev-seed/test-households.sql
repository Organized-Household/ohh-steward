-- Dev only: gives each email test account on the dev database a household with that
-- account as its active parent and owner, so the phone app can be checked before
-- registration (S4.2) exists. Run by .github/workflows/db-dev-seed.yml, which refuses
-- any database but dev. Never run this on prod.
--
-- Safe to run more than once: an account that already has a person row (in any status)
-- is skipped, so a second run changes nothing. It never changes or deletes existing rows.
-- Hidden child addresses (@kids.ohh-steward.invalid), anonymous and deleted accounts
-- are skipped too. Names are invented; no address is written to any table.

do $$
declare
  v_user record;
  v_household uuid;
  v_person uuid;
  v_count integer := 0;
begin
  set constraints all deferred;
  for v_user in
    select u.id
    from auth.users u
    where u.email is not null
      and u.email not ilike '%@kids.ohh-steward.invalid'
      and u.deleted_at is null
      and coalesce(u.is_anonymous, false) = false
      and not exists (select 1 from steward.people p where p.auth_user_id = u.id)
    order by u.created_at, u.id
  loop
    v_household := gen_random_uuid();
    v_person := gen_random_uuid();
    insert into steward.households (id, name, owner_person_id, time_zone)
      values (v_household, 'Test household', v_person, 'America/Toronto');
    insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
      values (v_person, v_household, v_user.id, 'Test parent', 'parent', 'email');
    v_count := v_count + 1;
  end loop;
  set constraints all immediate;
  raise notice 'Test households created: %', v_count;
end $$;
