-- OHh Steward S1.2 dev reset preview (DIP-S1.2). Read only: changes nothing.
-- Lists what the one-time reset would remove, with exact row counts, so the owner
-- can approve the exact SQL printed by generate-reset.sql.
-- Run: psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/reset/preview.sql
-- Objects that belong to an extension are never listed; they are counted at the end.
\set QUIET on
\pset footer off
begin transaction read only;
set local search_path = pg_catalog;

\echo '1. Tables in public, with exact row counts'
select c.relname as table_name,
       (xpath('/row/n/text()',
              query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint
         as row_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and not exists (select 1 from pg_depend d
                  where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
order by c.relname;

\echo ''
\echo '2. Other objects in public'
select kind, name
from (
  select case c.relkind when 'v' then 'view' else 'materialized view' end as kind,
         format('%I', c.relname) as name
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relkind in ('v', 'm')
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  union all
  select case p.prokind when 'p' then 'procedure' when 'a' then 'aggregate' else 'function' end,
         format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype in ('e', 'i'))
  union all
  select case t.typtype when 'e' then 'enum' when 'd' then 'domain' when 'r' then 'range' else 'composite type' end,
         format('%I', t.typname)
  from pg_type t
  where t.typnamespace = 'public'::regnamespace
    and (t.typtype in ('e', 'd', 'r')
         or (t.typtype = 'c' and exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c')))
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype in ('e', 'i'))
  union all
  select 'sequence', format('%I', c.relname)
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'S'
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid
                      and (d.deptype = 'e' or (d.deptype in ('a', 'i') and d.refclassid = 'pg_class'::regclass)))
) objects
order by kind, name;

\echo ''
\echo '3. Objects outside public that depend on a public object'
with refs as (
  select d.classid, d.objid, d.objsubid, d.refclassid, d.refobjid, d.deptype
  from pg_depend d
  where d.deptype in ('n', 'a')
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
select distinct
       pg_describe_object(classid, objid, objsubid) as dependent_object,
       pg_describe_object(refclassid, refobjid, 0) as depends_on,
       case deptype when 'n' then 'normal: blocks a drop' else 'automatic: removed with it' end as dependency
from dependents
where dependent_namespace is distinct from 'public'::regnamespace
  and not exists (select 1 from pg_depend e
                  where e.classid = dependents.classid and e.objid = dependents.objid and e.deptype = 'e')
order by 1, 2;

\echo ''
select to_regclass('cron.job') is not null as has_cron \gset
\if :has_cron
\echo '4. pg_cron jobs'
select jobname, schedule, command from cron.job order by jobname nulls last, jobid;
\else
\echo '4. pg_cron jobs: none (no cron.job table)'
\endif

\echo ''
select to_regclass('supabase_migrations.schema_migrations') is not null as has_history \gset
\if :has_history
\echo '5. Migration history (supabase_migrations.schema_migrations)'
select version from supabase_migrations.schema_migrations order by version;
\else
\echo '5. Migration history: none (no supabase_migrations.schema_migrations table)'
\endif

\echo ''
select count(*) as kept_count
from pg_depend d
where d.deptype = 'e'
  and ((d.classid = 'pg_class'::regclass
        and exists (select 1 from pg_class c where c.oid = d.objid and c.relnamespace = 'public'::regnamespace))
    or (d.classid = 'pg_proc'::regclass
        and exists (select 1 from pg_proc p where p.oid = d.objid and p.pronamespace = 'public'::regnamespace))
    or (d.classid = 'pg_type'::regclass
        and exists (select 1 from pg_type t where t.oid = d.objid and t.typnamespace = 'public'::regnamespace))) \gset
\echo 'kept:' :kept_count 'objects owned by extensions'

rollback;
