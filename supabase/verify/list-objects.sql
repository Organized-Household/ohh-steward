-- OHh Steward S1.2 object list (DIP-S1.2, AC4). Read only: changes nothing.
-- Lists the real objects from the catalog, not from the migration history:
-- the migration history versions, triggers on auth.users that call a public function,
-- then tables, views, functions, types, sequences, RLS policies and triggers in steward.
-- Objects that belong to an extension are left out. The last line is public_objects=<n>.
-- Run: psql "$DB_URL" -X -v ON_ERROR_STOP=1 -At -f supabase/verify/list-objects.sql
\set QUIET on
\set ON_ERROR_STOP on
begin transaction read only;
set local search_path = pg_catalog;

select to_regclass('supabase_migrations.schema_migrations') is not null as has_history \gset
\if :has_history
select 'migration' || E'\t' || version from supabase_migrations.schema_migrations order by version;
\endif

select 'auth.users trigger' || E'\t' || format('%I calls %s', t.tgname, p.oid::regprocedure::text)
from pg_trigger t
join pg_proc p on p.oid = t.tgfoid
where t.tgrelid = to_regclass('auth.users')
  and not t.tgisinternal
  and p.pronamespace = 'steward'::regnamespace
order by t.tgname;

with objects as (
  select case c.relkind when 'r' then 'table' when 'p' then 'table' when 'v' then 'view'
                        when 'm' then 'materialized view' else 'sequence' end as kind,
         format('%I', c.relname) as name
  from pg_class c
  where c.relnamespace = 'steward'::regnamespace
    and c.relkind in ('r', 'p', 'v', 'm', 'S')
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  union all
  select case p.prokind when 'p' then 'procedure' when 'a' then 'aggregate' else 'function' end,
         format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
  from pg_proc p
  where p.pronamespace = 'steward'::regnamespace
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype in ('e', 'i'))
  union all
  select 'type', format('%I', t.typname)
  from pg_type t
  where t.typnamespace = 'steward'::regnamespace
    and (t.typtype in ('e', 'd', 'r')
         or (t.typtype = 'c' and exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c')))
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype in ('e', 'i'))
  union all
  select 'policy', format('%I on %I', pol.policyname, pol.tablename)
  from pg_policies pol
  where pol.schemaname = 'steward'
  union all
  select 'trigger', format('%I on %I', t.tgname, c.relname)
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  where c.relnamespace = 'steward'::regnamespace
    and not t.tgisinternal
)
select line
from (
  select 1 as part, kind, name, kind || E'\t' || name as line from objects
  union all
  select 2, null, null, 'public_objects=' || (select count(*) from objects)
) listing
order by part, kind, name;

rollback;
