-- STEW-89 (S4.5): the account owner opens Stripe's page to update payment or cancel (DIP-STEW-89 D-1).
-- Test mode only until launch. Joseph, Dec 21: "Can we now implement stripe on steward paywall?"
-- Read only. Built on private.current_person(), so a sign-in that still owes its two-step code gets
-- nothing, and only the account owner gets the Stripe customer id. One-time DDL; no user input.

create function public.my_billing_customer() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_household uuid;
  v_is_owner boolean;
  v_customer text;
begin
  select me.household_id, me.is_owner into v_household, v_is_owner from private.current_person() me;
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not coalesce(v_is_owner, false) then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  select b.stripe_customer_id into v_customer
    from private.household_billing b where b.household_id = v_household;
  return v_customer;
end $$;
comment on function public.my_billing_customer() is
  'STEW-89: the Stripe customer id of the caller''s household when the caller is its account owner; null when there is none yet. not_owner for anyone else, not_allowed without a person.';

revoke all on function public.my_billing_customer() from public, anon, authenticated;
grant execute on function public.my_billing_customer() to authenticated;
