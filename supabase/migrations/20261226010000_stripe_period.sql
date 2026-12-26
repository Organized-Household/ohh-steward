-- STEW-202 The Stripe webhook keeps the plan's monthly/yearly period up to date (documentation/dips/DIP-STEW-202.md;
-- approved Dec 26 with B-1 (a), the reviewer's conditions: drop the old signature in this migration and keep
-- one function; out-of-order events can't set an old period back). One-time DDL; no user input.
-- The route reads the subscription again from Stripe for every event (STEW-88 D-2), so p_plan and
-- p_billing_period are what Stripe says NOW, like p_stripe_status: a late or repeated event writes the current
-- truth, never an older one. The household row is locked for the update, so two events don't interleave.

-- 1. One function only: the old 7-argument one goes first (reviewer's condition 1) ------------------
drop function steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz);

create function steward.apply_stripe_subscription(
  p_event_id text,
  p_event_type text,
  p_household_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_stripe_status text,
  p_period_end timestamptz,
  p_plan text default null,
  p_billing_period text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_current steward.subscription_status;
  v_plan steward.plan_kind;
  v_period steward.billing_period;
  v_new steward.subscription_status;
  v_held text;
  v_outcome text;
  v_changed boolean := false;
  v_known_period boolean := p_billing_period in ('monthly', 'yearly') and p_plan in ('family', 'individual');
begin
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]{6,255}$'
     or p_event_type is null or p_event_type !~ '^[a-z_.]{3,100}$'
     or p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9]{6,255}$'
     or (p_customer_id is not null and p_customer_id !~ '^cus_[A-Za-z0-9]{6,255}$')
     or p_stripe_status is null then
    raise exception 'bad_stripe_event' using errcode = '22023';
  end if;

  -- A repeated event changes nothing (STEW-88 AC4).
  insert into private.stripe_events (event_id, type, household_id, subscription_id, outcome)
    values (p_event_id, p_event_type, p_household_id, p_subscription_id, 'pending')
    on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select h.subscription_status, h.plan, h.billing_period into v_current, v_plan, v_period
    from steward.households h where h.id = p_household_id for update;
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
    end::steward.subscription_status;

    select b.stripe_subscription_id into v_held
      from private.household_billing b where b.household_id = p_household_id for update;

    if v_held is not null and v_held <> p_subscription_id
       and (v_current = 'active' or v_new is distinct from 'active') then
      -- Another subscription than the one the household holds: nothing changes (STEW-88), the period included.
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
      else
        -- STEW-202 D-2: the period follows the price, only for the household's own plan (B-1 (a)).
        if v_known_period and p_plan = v_plan::text and p_billing_period <> v_period::text then
          update steward.households h set billing_period = p_billing_period::steward.billing_period
            where h.id = p_household_id;
          v_changed := true;
        end if;
        if v_new <> v_current then
          update steward.households h set subscription_status = v_new where h.id = p_household_id;
          v_changed := true;
        end if;
        v_outcome := case
          when v_changed then 'updated'
          when v_known_period and p_plan <> v_plan::text then 'plan_mismatch'
          else 'unchanged'
        end;
      end if;
    end if;
  end if;

  update private.stripe_events e set outcome = v_outcome where e.event_id = p_event_id;
  return v_outcome;
end $$;
comment on function steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text) is
  'STEW-88, STEW-202: records a Stripe event once and sets the household''s subscription status, and its monthly/yearly period when the price is for its own plan, from what Stripe says now. Returns duplicate, updated, unchanged, plan_mismatch, incomplete, second_subscription, other_subscription or no_household. Server only (service_role).';

revoke all on function steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)
  to service_role;

comment on table private.stripe_events is
  'Stripe events handled by the webhook, by event id, so a repeated event changes nothing. outcome: updated, unchanged, plan_mismatch, incomplete, second_subscription, other_subscription, no_household.';
