-- STEW-111 (S9.1) Learning signals report (DIP-STEW-111 D-1 to D-8).
-- One read-only report for the owner: per child under 18, how often they log, how many goals they
-- reach and how many days they stay within their daily limit (PIB M1 to M3). It only reads: the
-- function is stable (Postgres refuses any write inside it) and runs with the caller's rights.
-- No client can call it. The output holds opaque labels only, never a name or a birth month.

create function private.learning_signals()
returns table (
  household_label text,
  child_label text,
  weeks_with_entry integer,
  weeks_counted integer,
  goals_reached integer,
  goals_total integer,
  days_within_limit integer,
  days_counted integer
)
language sql stable security invoker set search_path = '' as $$
  with kids as (
    -- D-8 3: children under 18 by the birth-month rule; deleted people left out.
    select p.id as person_id,
           p.household_id,
           h.time_zone,
           (now() at time zone h.time_zone)::date as today,
           date_trunc('week', p.created_at at time zone h.time_zone)::date as added_week,
           b.id as budget_id
    from public.people p
    join public.households h on h.id = p.household_id
    left join public.budgets b on b.owner_person_id = p.id and b.kind = 'personal'
    where p.role = 'child'
      and p.deleted_at is null
      and private.is_minor(p.id)
  ),
  logging as (
    -- D-3: Monday weeks, in the household's time zone, with a live entry the child made
    -- themselves; moves between their own accounts left out.
    select k.person_id,
           count(distinct date_trunc('week', t.created_at at time zone k.time_zone)::date)::integer as weeks
    from kids k
    join public.transactions t on t.created_by = k.person_id
    where t.deleted_at is null
      and t.transfer_id is null
    group by k.person_id
  ),
  goals as (
    -- D-4: goals in the child's own budget, not deleted (archived still counted).
    select k.person_id,
           count(*) filter (where tot.current_balance >= br.target_amount)::integer as reached,
           count(*)::integer as total
    from kids k
    join public.balance_records br on br.budget_id = k.budget_id
    join public.balance_record_totals tot on tot.balance_record_id = br.id
    where br.kind = 'goal'
      and br.deleted_at is null
    group by k.person_id
  ),
  limit_days as (
    -- D-5: from the day the limit was set to yesterday, in the household's time zone.
    select k.person_id,
           (l.created_at at time zone k.time_zone)::date as first_day,
           k.today - 1 as last_day
    from kids k
    join public.daily_limits l on l.child_person_id = k.person_id
  ),
  over_days as (
    select d.person_id,
           count(distinct t.occurred_on)::integer as days
    from limit_days d
    join kids k on k.person_id = d.person_id
    join public.transactions t on t.budget_id = k.budget_id
    where t.approval_status = 'not_approved'
      and t.deleted_at is null
      and t.occurred_on between d.first_day and d.last_day
    group by d.person_id
  )
  select 'household-' || left(md5(k.household_id::text), 8),
         'child-' || left(md5(k.person_id::text), 8),
         coalesce(lg.weeks, 0),
         ((date_trunc('week', k.today::timestamp)::date - k.added_week) / 7 + 1)::integer,
         coalesce(g.reached, 0),
         coalesce(g.total, 0),
         greatest(coalesce(d.last_day - d.first_day + 1, 0) - coalesce(o.days, 0), 0)::integer,
         greatest(coalesce(d.last_day - d.first_day + 1, 0), 0)::integer
  from kids k
  left join logging lg on lg.person_id = k.person_id
  left join goals g on g.person_id = k.person_id
  left join limit_days d on d.person_id = k.person_id
  left join over_days o on o.person_id = k.person_id
  order by 1, 2
$$;

comment on function private.learning_signals() is
  'Read-only learning signals per child under 18 (DIP-STEW-111): weeks with an entry the child made, goals at or above target, and days within the daily limit. Opaque labels only, no names or birth months. Owner runs supabase/reports/learning-signals.sql in the SQL editor; no client may call it.';

-- D-8 2: no app or client can call it.
revoke all on function private.learning_signals() from public, anon, authenticated;
