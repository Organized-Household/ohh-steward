-- STEW-192 Removing a member doesn't Auth-ban a login OHh Keeper still uses (documentation/dips/DIP-STEW-192.md).
-- One-time DDL; no user input. The Keeper contract is in 20261223210000_sign_in_in_use.sql.

-- 1. The Keeper question on its own (D-1) ----------------------------------------------------
create function private.keeper_has_account(p_auth_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_keeper boolean;
begin
  if p_auth_user_id is null or to_regprocedure('keeper.has_account(uuid)') is null then
    return false;  -- no keeper schema or function yet: no Keeper account
  end if;
  begin
    execute 'select keeper.has_account($1)' into v_keeper using p_auth_user_id;
  exception when others then
    return true;  -- Keeper can't answer: treat the login as used (STEW-190 B-3 (a))
  end;
  return coalesce(v_keeper, true);
end $$;
comment on function private.keeper_has_account(uuid) is
  'Whether OHh Keeper says it has an account for this Auth user (keeper.has_account, when it exists). No Keeper function: false. Error or null: true (DIP-STEW-192 D-1).';
revoke all on function private.keeper_has_account(uuid) from public, anon, authenticated;

-- 2. sign_in_in_use asks through it, same answers as STEW-190 ------------------------------------
create or replace function steward.sign_in_in_use(p_auth_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_auth_user_id is null then
    return false;
  end if;
  return exists (select 1 from steward.people p where p.auth_user_id = p_auth_user_id)
      or private.keeper_has_account(p_auth_user_id);
end $$;

-- 3. Only the other app (D-1, D-2) ------------------------------------------------------------
create function steward.sign_in_used_by_other_app(p_auth_user_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  select private.keeper_has_account(p_auth_user_id)
$$;
comment on function steward.sign_in_used_by_other_app(uuid) is
  'Server only (service_role). True when another OHh app (Keeper) uses this Auth user, so removing a Steward member must not ban it (DIP-STEW-192 D-2). Same Keeper rules as sign_in_in_use.';
revoke all on function steward.sign_in_used_by_other_app(uuid) from public, anon, authenticated;
grant execute on function steward.sign_in_used_by_other_app(uuid) to service_role;
