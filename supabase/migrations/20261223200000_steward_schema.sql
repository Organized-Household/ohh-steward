-- STEW-191 Steward's objects move from public into a steward schema (documentation/dips/DIP-STEW-191.md).
-- One-time DDL; no user input. OHh Keeper will share this project's Auth only and make its own schema
-- later; nothing is made for it here. auth, private, cron and extensions are not moved.

-- 1. The schema (D-1 step 1) ---------------------------------------------------------------
create schema steward;
comment on schema steward is 'OHh Steward''s tables, views, functions and types (DIP-STEW-191). Auth is shared with other OHh apps.';
grant usage on schema steward to anon, authenticated, service_role;

-- 2. Move everything in public that isn't part of an extension (D-1 steps 2-3; reviewer's condition 1) -
do $$
declare
  r record;
begin
  -- Enums, domains and stand-alone composite types first (a table's own row type moves with it).
  for r in
    select t.oid, t.typname, t.typtype
    from pg_type t
    where t.typnamespace = 'public'::regnamespace
      and t.typtype in ('e', 'd', 'c')
      and (t.typtype <> 'c' or exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c'))
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype = 'e')
  loop
    if r.typtype = 'd' then
      execute format('alter domain public.%I set schema steward', r.typname);
    else
      execute format('alter type public.%I set schema steward', r.typname);
    end if;
  end loop;

  -- Tables, views, materialized views and free-standing sequences. Indexes, constraints, triggers,
  -- RLS policies, grants, comments and owned sequences move with their table.
  for r in
    select c.oid, c.relname, c.relkind
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
      and not (c.relkind = 'S' and exists (select 1 from pg_depend d
                      where d.classid = 'pg_class'::regclass and d.objid = c.oid
                        and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')))
  loop
    execute format('alter %s public.%I set schema steward',
                   case r.relkind when 'v' then 'view' when 'm' then 'materialized view'
                                  when 'S' then 'sequence' when 'f' then 'foreign table' else 'table' end,
                   r.relname);
  end loop;

  -- Functions and procedures (grants, owner and security definer move with them).
  for r in
    select p.oid
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter routine %s set schema steward', r.oid::regprocedure);
  end loop;
end $$;

-- 3. Bodies that name public.<object> now name steward.<object> (D-1 step 4, B-1 (a)) ------------
-- create or replace keeps each function's owner, grants and comment.
do $$
declare
  r record;
begin
  for r in
    select p.oid
    from pg_proc p
    where p.pronamespace in ('steward'::regnamespace, 'private'::regnamespace)
      and p.prokind in ('f', 'p')
      and p.prosrc ~ 'public\.'
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute replace(pg_get_functiondef(r.oid), 'public.', 'steward.');
  end loop;
end $$;

-- 4. Same default privileges as Supabase gives public (B-3 (a)); migrations still grant and revoke ----
alter default privileges in schema steward grant all on tables to anon, authenticated, service_role;
alter default privileges in schema steward grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema steward grant all on functions to anon, authenticated, service_role;

-- 5. Nothing half moved (D-2) ------------------------------------------------------------------
do $$
declare
  v_left text;
begin
  select string_agg(name, ', ') into v_left from (
    select c.relname::text as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
      and not (c.relkind = 'S' and exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass
               and d.objid = c.oid and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')))
    union all
    select p.oid::regprocedure::text from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    union all
    select t.typname::text from pg_type t
    where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'd')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype = 'e')
  ) leftover;
  if v_left is not null then
    raise exception 'steward move: still in public: %', v_left;
  end if;

  select string_agg(p.oid::regprocedure::text, ', ') into v_left
  from pg_proc p
  where p.pronamespace in ('steward'::regnamespace, 'private'::regnamespace)
    and p.prosrc ~ 'public\.';
  if v_left is not null then
    raise exception 'steward move: bodies still name public: %', v_left;
  end if;
end $$;
