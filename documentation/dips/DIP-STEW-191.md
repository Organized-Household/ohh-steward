# DIP — STEW-191: Steward's database objects move into a `steward` schema; dev project label ohhdb-dev

| Field | Value |
|---|---|
| Story | STEW-191 (Dec 23). Joseph's go: "Go on both" (Dec 23, 6:49 PM). Paired with STEW-190; holding branch `stories/keeper-share`. |
| Author / date | BHong, 2026-12-23 |
| Readiness | **Approved** Dec 23 with B-1 (a) to B-4 (a) and conditions: skip extension members (pg_net) in the move and the checks; no Auth hooks exist (none in config.toml or the migrations); post the moment the DB dev run ends; update the delete-test-account script. Was: for the reviewer. **Data change**: one migration that moves every Steward object; app, CI and test updates; two owner steps. Four choices (B-1 to B-4) with defaults. |
| Sources | dev at 9272072: `public` holds 21 tables, 4 views, 1 sequence, 74 indexes, 67 functions, 42 types; `private` holds 67 functions; 103 function bodies say `public.`; pg_cron job calls `private.create_due_allowance_entries()`; `supabase/config.toml` has no `[api] schemas` (defaults to public); CI `gen types --schema public`; 18 web files + `apps/mobile/lib/supabase.ts` call `createClient` (untyped); 56 pgTAP files, 100 `'public'` literals; dev-sample scripts. |

## Decisions
- **D-1. One migration, `…_steward_schema.sql`, all in one transaction.**
  1. `create schema steward`; `grant usage` to `anon, authenticated, service_role`.
  2. Move every non-extension object in `public` with `alter … set schema steward`, driven by a catalog loop: types (enums) first, then tables, views and the sequence. Indexes, constraints, triggers, RLS policies, column grants and comments move with their table; policies, views, defaults and triggers point at objects by id, so they keep working.
  3. Move every function in `public` the same way. Grants and `security definer` move with them.
  4. Rewrite function bodies: for each function in `steward` and `private` whose source says `public.`, re-create it from `pg_get_functiondef` with `public.` → `steward.`. Grants and owners are kept (create or replace keeps them).
  5. Default privileges on `steward` match what Supabase sets on `public` (tables, functions and sequences for `anon, authenticated, service_role`), so later migrations behave as today; each migration still grants and revokes explicitly as now.
  - `auth`, `private`, `cron` and `extensions` are not moved. The auth trigger keeps calling its function by id. The cron job calls a `private` function, so it needs no change. Nothing is made for Keeper.
- **D-2. Checks inside the migration and in pgTAP.** After the move: no non-extension table, view, sequence, function or type is left in `public`, and no function body in `steward` or `private` still says `public.`. The migration raises if either is wrong, so a half move can't land.
- **D-3. The apps use `steward` by default.** Web: the `NO_SESSION` options and other `createClient` options in the 18 files get `db: { schema: 'steward' }` from one shared constant (`STEWARD_DB` in `@ohh/shared`). Phone: the same in `lib/supabase.ts` (both clients). Calls (`.from`, `.rpc`) stay as they are. Auth calls (`auth.admin`, sign-in) are not affected.
- **D-4. CI and local stack.** `supabase/config.toml`: `[api] schemas = ["public", "graphql_public", "steward"]`. CI type step: `gen types --schema steward`; `database.types.ts` regenerated (from the CI diff as before). pgTAP files and the dev-sample SQL: `public.` → `steward.` and the schema-name literals updated; a test that checks "only in public" now checks `steward`.
- **D-5. Hosted dev, owner steps (Joseph, Supabase dashboard).** I have no tool that changes these.
  1. Project label: Settings → General → Project name → `ohhdb-dev` → Save. Ref, URL and keys don't change, so no app or Vercel setting changes.
  2. Exposed schemas: Settings → API (Data API) → Exposed schemas → add `steward` (keep `public`) → Save. **Do this right after the DB dev run applies the migration** (I post when it has). Until then the dev web and phone app can't read data: a few minutes, dev only.
- **D-6. Prod.** Prod is built fresh in January (REL-1), so it gets the steward layout from the start; its exposed-schemas step goes in the REL-1 list.

## Build notes
- `supabase/reset/*` and the September `dev-reset.sql` are left as they are: they drop the **old September objects** in `public` (already run on dev; the workflow skips them). Pointing them at `steward` would make a re-run drop Steward's tables.
- Clients: instead of 58 option edits, each app has one wrapper (`apps/web/lib/supabase-client.ts`, `apps/mobile/lib/steward-client.ts`) that adds `db.schema = STEWARD_SCHEMA`; a repo test checks no other file imports `createClient` from supabase-js.

## Choices for the reviewer
- **B-1. How bodies are rewritten.** (a) Catalog loop in the migration (D-1 step 4) with the D-2 checks. (b) A generated migration that spells out all ~130 functions again. **Default: (a)**: smaller, can't miss one, and the checks prove it; (b) is 6,000+ lines that repeat history.
- **B-2. Keep `public` readable during the switch.** (a) No shims; a few minutes of dev downtime until step D-5.2. (b) Leave compatibility views in `public`. **Default: (a)**: dev only, and shims would put Steward names back in `public`, which the story is removing.
- **B-3. Default privileges.** (a) Mirror Supabase's `public` defaults on `steward` (D-1 step 5). (b) None; every new object must be granted by hand. **Default: (a)**, so later migrations work unchanged.
- **B-4. Order of the label rename.** (a) Any time; it's a label. **Default: (a).**

## Tests
- pgTAP: new `stew191_steward_schema.test.sql`: the schema exists; `public` has no Steward objects; no body in `steward`/`private` says `public.`; `anon` has usage but no table access it didn't have; a few spot checks that a definer function, a view and an RLS policy work under `authenticated` after the move. All existing pgTAP files pass with `steward`.
- Unit: a repo test that every `createClient` in web and phone passes `STEWARD_DB` (so a new client can't miss it). Web/mobile/shared suites unchanged otherwise.
- CI `db-scripts` (dev-sample tests) pass with the updated SQL.
- After merge: DB dev run green, owner step D-5.2, then I rerun the route checks against dev (register page loads, `/api/stripe/webhook` answers 400 to an unsigned call, sign-in works) and Joseph does the smoke test.

## Smoke test for Joseph (after D-5.2)
1. Phone: close and open the app twice (update), sign in, Home shows your budgets, add and delete a test entry.
2. Web: steward-preview loads, sign in on /account shows your plan.
3. Register a +alias test family; the Stripe test checkout (4242) completes and the account shows active.
