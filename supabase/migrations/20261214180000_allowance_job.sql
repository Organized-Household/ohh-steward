-- S7.6 Daily job: allowance due days (documentation/dips/DIP-S7.6.md). The 18th birthday
-- needs no job: it is computed on read by private.is_minor (ATD DD-06).

-- 1. The job function (DIP-S7.6 D-1, D-2, B-1 a, B-2 a) --------------------------------
create function private.create_due_allowance_entries(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_created integer;
begin
  with due as (
    select s.id as schedule_id, s.household_id, s.budget_id, d.due_date
    from public.allowance_schedules s
    join public.households h on h.id = s.household_id
    join public.budgets b on b.id = s.budget_id
    join public.people c on c.id = s.child_person_id
    cross join lateral (
      select (p_now at time zone h.time_zone)::date as today,
             -- B-2 (a): never before the day the schedule was saved, in the household time zone.
             greatest(s.start_date, (s.created_at at time zone h.time_zone)::date) as first_day
    ) w
    cross join lateral (
      select g::date as due_date
      from generate_series(w.first_day, w.today, interval '1 day') g
      where w.first_day <= w.today
    ) d
    where s.active
      and b.archived_at is null and b.deleted_at is null
      and c.status = 'active' and c.deleted_at is null
      -- B-1 (a): only on days a parent can still manage the allowance.
      and (c.first_signed_in_at is null
           or c.birth_date is null
           or d.due_date < (c.birth_date + interval '18 years')::date)
      and case s.frequency
            when 'weekly' then extract(isodow from d.due_date) = s.day
            -- Every two weeks: the first matching weekday on or after start_date, then every 14 days.
            when 'every_two_weeks' then extract(isodow from d.due_date) = s.day
              and d.due_date >= s.start_date
              and (d.due_date - s.start_date - ((s.day - extract(isodow from s.start_date)::int + 7) % 7)) % 14 = 0
            -- Monthly: day `day`, or the month's last day when the month is shorter.
            else extract(day from d.due_date) = least(s.day,
                   extract(day from (date_trunc('month', d.due_date::timestamp) + interval '1 month - 1 day'))::int)
          end
  )
  insert into public.allowance_entries (household_id, budget_id, schedule_id, due_date)
  select household_id, budget_id, schedule_id, due_date from due
  on conflict (schedule_id, due_date) do nothing;

  get diagnostics v_created = row_count;
  return v_created;
end $$;
comment on function private.create_due_allowance_entries(timestamptz) is 'Creates the missing expected allowance entries, every due date up to today in each household''s time zone, from the later of the start date and the day the schedule was saved; skips inactive schedules, archived or deleted budgets and children who are not active; for a child who has signed in, stops at the 18th birthday. Idempotent by (schedule, due date). Returns how many it created. Run hourly by pg_cron (DIP-S7.6).';
revoke all on function private.create_due_allowance_entries(timestamptz) from public, anon, authenticated, service_role;

-- 2. The hourly run (DIP-S7.6 D-3) ------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'create-due-allowance-entries') then
    perform cron.unschedule('create-due-allowance-entries');
  end if;
  perform cron.schedule('create-due-allowance-entries', '5 * * * *',
                        'select private.create_due_allowance_entries()');
end $$;
