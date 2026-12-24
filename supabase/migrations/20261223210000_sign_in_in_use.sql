-- STEW-190 Keep the shared login when Steward deletes an account if OHh Keeper still uses it
-- (documentation/dips/DIP-STEW-190.md). One-time DDL; no user input.
--
-- Keeper contract (B-1 (a)): when Keeper makes its schema it creates
--   keeper.has_account(p_auth_user_id uuid) returns boolean   -- security definer, execute for service_role
-- answering whether that Auth user has a Keeper account. Keeper blocks people in its own tables and
-- never uses the Auth ban, because Steward lifts its own ban when it keeps a shared login.

create function steward.sign_in_in_use(p_auth_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_keeper boolean;
begin
  if p_auth_user_id is null then
    return false;
  end if;
  if exists (select 1 from steward.people p where p.auth_user_id = p_auth_user_id) then
    return true;
  end if;
  -- No keeper schema or function yet: no Keeper account (story AC).
  if to_regprocedure('keeper.has_account(uuid)') is null then
    return false;
  end if;
  begin
    execute 'select keeper.has_account($1)' into v_keeper using p_auth_user_id;
  exception when others then
    return true;  -- B-3 (a): when Keeper can't answer, keep the login; a kept login can be cleaned later
  end;
  return coalesce(v_keeper, true);
end $$;
comment on function steward.sign_in_in_use(uuid) is
  'Server only (service_role). True when a Steward person row (any status) uses this Auth user, or OHh Keeper says it has an account for it (keeper.has_account, when it exists). A Keeper error or unclear answer counts as in use. False for null or an unused id (DIP-STEW-190 D-1, D-2).';

revoke all on function steward.sign_in_in_use(uuid) from public, anon, authenticated;
grant execute on function steward.sign_in_in_use(uuid) to service_role;
