-- STEW-88 (S4.4): Stripe's webhook sets the household's subscription status (DIP-STEW-88).
-- Test mode only until launch. Joseph, Dec 21: "Can we now implement stripe on steward paywall?"
-- The Stripe ids live in a private table so signed-in callers can't read them (households has a
-- whole-table select grant). Only the server (service_role) can run apply_stripe_subscription.
-- One-time DDL; no user input.

-- 1. Billing ids, one row per household -----------------------------------------------------
create table private.household_billing (
  household_id uuid primary key references public.households (id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  period_end timestamptz,
  updated_at timestamptz not null default now(),
  constraint household_billing_customer_format check (stripe_customer_id is null or stripe_customer_id ~ '^cus_[A-Za-z0-9]{6,255}$'),
  constraint household_billing_subscription_format check (stripe_subscription_id is null or stripe_subscription_id ~ '^sub_[A-Za-z0-9]{6,255}$')
);
comment on table private.household_billing is
  'The household''s Stripe customer and subscription ids and the current period end. Written only by apply_stripe_subscription().';
revoke all on table private.household_billing from public, anon, authenticated;

-- 2. Every Stripe event handled, once ---------------------------------------------------------
create table private.stripe_events (
  event_id text primary key,
  type text not null,
  household_id uuid,
  subscription_id text,
  outcome text not null,
  received_at timestamptz not null default now()
);
comment on table private.stripe_events is
  'Stripe events handled by the webhook, by event id, so a repeated event changes nothing. outcome: updated, unchanged, incomplete, second_subscription, other_subscription, no_household.';
revoke all on table private.stripe_events from public, anon, authenticated;

-- 3. Apply one event ---------------------------------------------------------------------------
-- p_stripe_status is what Stripe says the subscription is NOW (the route re-reads it), so events
-- that arrive late or out of order still write the current truth.
create function public.apply_stripe_subscription(
  p_event_id text,
  p_event_type text,
  p_household_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_stripe_status text,
  p_period_end timestamptz
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_current public.subscription_status;
  v_new public.subscription_status;
  v_held text;
  v_outcome text;
begin
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]{6,255}$'
     or p_event_type is null or p_event_type !~ '^[a-z_.]{3,100}$'
     or p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9]{6,255}$'
     or (p_customer_id is not null and p_customer_id !~ '^cus_[A-Za-z0-9]{6,255}$')
     or p_stripe_status is null then
    raise exception 'bad_stripe_event' using errcode = '22023';
  end if;

  -- A repeated event changes nothing (AC4).
  insert into private.stripe_events (event_id, type, household_id, subscription_id, outcome)
    values (p_event_id, p_event_type, p_household_id, p_subscription_id, 'pending')
    on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select h.subscription_status into v_current
    from public.households h where h.id = p_household_id for update;
  if not found then
    v_outcome := 'no_household';
  else
    v_new := case p_stripe_status
      when 'active' then 'active'
      when 'trialing' then 'active'
      when 'past_due' then 'lapsed'
      when 'unpaid' then 'lapsed'
      when 'paused' then 'lapsed'
      when 'canceled' then 'cancelled'
      when 'incomplete_expired' then 'cancelled'
      else null  -- incomplete: payment not finished, no change
    end::public.subscription_status;

    select b.stripe_subscription_id into v_held
      from private.household_billing b where b.household_id = p_household_id for update;

    if v_held is not null and v_held <> p_subscription_id
       and (v_current = 'active' or v_new is distinct from 'active') then
      -- Another subscription than the one the household holds. While the household is active
      -- nothing changes; a paying one is flagged so it can be cancelled and refunded in Stripe.
      -- When the household isn't active, only a paying subscription replaces the held one.
      v_outcome := case when v_new = 'active' then 'second_subscription' else 'other_subscription' end;
    else
      insert into private.household_billing as b
          (household_id, stripe_customer_id, stripe_subscription_id, period_end)
        values (p_household_id, p_customer_id, p_subscription_id, p_period_end)
        on conflict (household_id) do update
          set stripe_customer_id = coalesce(excluded.stripe_customer_id, b.stripe_customer_id),
              stripe_subscription_id = excluded.stripe_subscription_id,
              period_end = coalesce(excluded.period_end, b.period_end),
              updated_at = now();
      if v_new is null then
        v_outcome := 'incomplete';
      elsif v_new = v_current then
        v_outcome := 'unchanged';
      else
        update public.households h set subscription_status = v_new where h.id = p_household_id;
        v_outcome := 'updated';
      end if;
    end if;
  end if;

  update private.stripe_events e set outcome = v_outcome where e.event_id = p_event_id;
  return v_outcome;
end $$;
comment on function public.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz) is
  'STEW-88: records a Stripe event once and sets the household''s subscription status from the subscription''s current Stripe status. Returns duplicate, updated, unchanged, incomplete, second_subscription, other_subscription or no_household. Server only (service_role).';

revoke all on function public.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz)
  to service_role;
