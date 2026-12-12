-- OHh Steward S1.2 dev reset generator (DIP-S1.2). Read only: changes nothing.
-- Prints only the reset SQL, so the output of
--   psql "$DB_URL" -X -v ON_ERROR_STOP=1 -At -f supabase/reset/generate-reset.sql
-- is the file. Output is sorted and has no timestamps: the same catalog always gives
-- byte-identical SQL. Every name goes through format('%I') or a regprocedure/regtype cast.
-- If anything outside public depends on a public object in a way that would block a
-- drop, and it is not a trigger on auth.users (the one the owner chose to remove,
-- BQ-1 option A), this stops with an error naming it and prints no SQL.
\set QUIET on
\set ON_ERROR_STOP on
begin transaction read only;
set local search_path = pg_catalog;

do $$
declare
  unknown text;
begin
  with refs as (
    select d.classid, d.objid, d.objsubid, d.refclassid, d.refobjid
    from pg_depend d
    where d.deptype = 'n'
      and ((d.refclassid = 'pg_class'::regclass
            and exists (select 1 from pg_class c where c.oid = d.refobjid and c.relnamespace = 'public'::regnamespace))
        or (d.refclassid = 'pg_proc'::regclass
            and exists (select 1 from pg_proc p where p.oid = d.refobjid and p.pronamespace = 'public'::regnamespace))
        or (d.refclassid = 'pg_type'::regclass
            and exists (select 1 from pg_type t where t.oid = d.refobjid and t.typnamespace = 'public'::regnamespace)))
      and not exists (select 1 from pg_depend e
                      where e.classid = d.refclassid and e.objid = d.refobjid and e.deptype = 'e')
  ),
  dependents as (
    select r.*,
           case r.classid
             when 'pg_class'::regclass then (select c.relnamespace from pg_class c where c.oid = r.objid)
             when 'pg_proc'::regclass then (select p.pronamespace from pg_proc p where p.oid = r.objid)
             when 'pg_type'::regclass then (select t.typnamespace from pg_type t where t.oid = r.objid)
             when 'pg_constraint'::regclass then (select co.connamespace from pg_constraint co where co.oid = r.objid)
             when 'pg_trigger'::regclass then
               (select c.relnamespace from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.oid = r.objid)
             when 'pg_policy'::regclass then
               (select c.relnamespace from pg_policy p join pg_class c on c.oid = p.polrelid where p.oid = r.objid)
             when 'pg_rewrite'::regclass then
               (select c.relnamespace from pg_rewrite w join pg_class c on c.oid = w.ev_class where w.oid = r.objid)
             when 'pg_attrdef'::regclass then
               (select c.relnamespace from pg_attrdef a join pg_class c on c.oid = a.adrelid where a.oid = r.objid)
           end as dependent_namespace
    from refs r
  )
  select string_agg(distinct pg_describe_object(classid, objid, objsubid)
                    || ' (depends on ' || pg_describe_object(refclassid, refobjid, 0) || ')', '; ')
    into unknown
  from dependents
  where dependent_namespace is distinct from 'public'::regnamespace
    and not exists (select 1 from pg_depend e
                    where e.classid = dependents.classid and e.objid = dependents.objid and e.deptype = 'e')
    and not (classid = 'pg_trigger'::regclass
             and refclassid = 'pg_proc'::regclass
             and exists (select 1 from pg_trigger t
                         where t.oid = dependents.objid and t.tgrelid = to_regclass('auth.users')));
  if unknown is not null then
    raise exception 'Unknown dependency outside public: %', unknown
      using hint = 'No reset SQL was generated. Raise this as a Blocking Question (DIP-S1.2).';
  end if;
end
$$;

select line
from (values
  (1, '-- OHh Steward S1.2 dev reset. Generated from the live catalog by supabase/reset/generate-reset.sql.'),
  (2, '-- Runs once, on Supabase dev only, in one transaction. No CASCADE: any unexpected dependency aborts it.'),
  (3, 'begin;')
) header (n, line)
order by n;

-- pg_cron jobs (BQ-1, owner chose option A).
select to_regclass('cron.job') is not null as has_cron \gset
\if :has_cron
select case when jobname is not null then format('select cron.unschedule(%L);', jobname)
            else format('select cron.unschedule(%s::bigint);', jobid) end
from cron.job
order by jobname nulls last, jobid;
\endif

-- Triggers on auth.users whose function is in public (BQ-1, owner chose option A).
select format('drop trigger %I on auth.users;', t.tgname)
from pg_trigger t
join pg_proc p on p.oid = t.tgfoid
where t.tgrelid = to_regclass('auth.users')
  and not t.tgisinternal
  and p.pronamespace = 'public'::regnamespace
order by t.tgname;

select 'drop materialized view ' || string_agg(format('%I.%I', 'public', c.relname), ', ' order by c.relname) || ';'
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind = 'm'
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
having count(*) > 0;

select 'drop view ' || string_agg(format('%I.%I', 'public', c.relname), ', ' order by c.relname) || ';'
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
having count(*) > 0;

-- All tables in one statement, so foreign keys between them do not matter.
select 'drop table ' || string_agg(format('%I.%I', 'public', c.relname), ', ' order by c.relname) || ';'
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
having count(*) > 0;

-- Aggregates before the functions they use; then functions; then procedures.
select format('drop %s ', kind) || string_agg(signature, ', ' order by signature) || ';'
from (
  select case p.prokind when 'a' then 'aggregate' when 'p' then 'procedure' else 'function' end as kind,
         case p.prokind when 'a' then 1 when 'p' then 3 else 2 end as kind_order,
         p.oid::regprocedure::text as signature
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype in ('e', 'i'))
) routines
group by kind, kind_order
order by kind_order;

-- Domains need DROP DOMAIN; enums, ranges and standalone composite types use DROP TYPE.
select format('drop %s ', kind) || string_agg(type_name, ', ' order by type_name) || ';'
from (
  select case t.typtype when 'd' then 'domain' else 'type' end as kind,
         case t.typtype when 'd' then 1 else 2 end as kind_order,
         t.oid::regtype::text as type_name
  from pg_type t
  where t.typnamespace = 'public'::regnamespace
    and (t.typtype in ('e', 'd', 'r')
         or (t.typtype = 'c' and exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c')))
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype in ('e', 'i'))
) types
group by kind, kind_order
order by kind_order;

-- Only sequences not owned by a table (owned ones go with their table).
select 'drop sequence ' || string_agg(format('%I.%I', 'public', c.relname), ', ' order by c.relname) || ';'
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_class'::regclass and d.objid = c.oid
                    and (d.deptype = 'e' or (d.deptype in ('a', 'i') and d.refclassid = 'pg_class'::regclass)))
having count(*) > 0;

-- September migration history (BQ-1, owner chose option A).
select to_regclass('supabase_migrations.schema_migrations') is not null as has_history \gset
\if :has_history
select 'delete from supabase_migrations.schema_migrations where version in ('
       || string_agg(format('%L', version), ', ' order by version) || ');'
from supabase_migrations.schema_migrations
having count(*) > 0;
\endif

select 'commit;';

rollback;
