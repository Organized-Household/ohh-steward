-- Throwaway schema for the S1.2 reset script tests (tooling/db-checks).
-- Shaped like the risks in the September migrations; no real data, no secrets.
-- Loaded into a scratch database on the CI service container or a local Postgres.

-- Stand-ins for schemas that Supabase or its CLI manage.
create schema auth;
create table auth.users (
  id uuid primary key,
  email text not null
);
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'one@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'two@example.test');

create schema supabase_migrations;
create table supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text
);
insert into supabase_migrations.schema_migrations (version, name) values
  ('20260904214009', 'soft_delete_audit_trail_plumbing'),
  ('20260905133453', 'household_bootstrap_trigger'),
  ('20260907140000', 'budget_period_rollover');

-- A stub of pg_cron's job table and unschedule(text).
create schema cron;
create table cron.job (
  jobid bigint generated always as identity primary key,
  schedule text not null,
  command text not null,
  jobname text
);
insert into cron.job (schedule, command, jobname)
  values ('0 3 * * *', 'select fn_rollover_budget_periods();', 'rollover-budget-periods-daily');
create function cron.unschedule(job_name text) returns boolean
  language sql
  as $$
    with removed as (delete from cron.job where jobname = job_name returning 1)
    select exists (select 1 from removed)
  $$;

-- Extension-owned objects in public must never be listed or dropped.
create extension citext schema public;

-- September-shaped objects in public.
create type public.member_role as enum ('parent', 'child');
create sequence public.receipt_number_seq;

create table public.household (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug public.citext unique
);

create table public.household_member (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.household (id),
  auth_user_id uuid not null references auth.users (id),
  role public.member_role not null
);

create table public.audit_log_entry (
  id bigint generated always as identity primary key,
  household_id uuid references public.household (id),
  receipt_number bigint not null default nextval('public.receipt_number_seq'),
  action text not null
);

alter table public.household enable row level security;
create policy household_member_read on public.household using (true);

create view public.v_household_size as
  select h.id, count(m.id) as members
  from public.household h
  left join public.household_member m on m.household_id = h.id
  group by h.id;

create function public.fn_audit() returns trigger
  language plpgsql
  as $$
  begin
    insert into public.audit_log_entry (household_id, action)
      values (coalesce(new.household_id, old.household_id), tg_op);
    return null;
  end
  $$;

create trigger trg_audit_household_member
  after insert or update or delete on public.household_member
  for each row execute function public.fn_audit();

create function public.fn_bootstrap_household() returns trigger
  language plpgsql
  as $$
  begin
    insert into public.household (name) values ('Household ' || new.id::text);
    return new;
  end
  $$;

-- The September trigger on auth.users that calls a public function (BQ-1).
create trigger trg_bootstrap_household_on_signup
  after insert on auth.users
  for each row execute function public.fn_bootstrap_household();

insert into public.household (id, name, slug) values
  ('00000000-0000-4000-8000-0000000000a1', 'Test household one', 'one'),
  ('00000000-0000-4000-8000-0000000000a2', 'Test household two', 'two');
insert into public.household_member (household_id, auth_user_id, role) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'parent');
