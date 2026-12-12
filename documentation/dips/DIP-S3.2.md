# DIP — S3.2 Username and PIN sign-in for children

| Field | Value |
|---|---|
| Story | S3.2 (Epic E3 Sign-in and sessions), Backlog Rev 2 |
| DIP ID | DIP-S3.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 72. Awaiting the reviewer. No owner Blocking Question; two owner setup steps (§8). |
| Sources | BACKLOG.md S3.2 (and S3.3, S5.2, S5.x person screens for scope edges); PIB Rev 3 O1, O4, D2, R5; PSDD Rev 3 FC-06, E3, J8; ATD Rev 2 C3, C6, DD-03, §3.5 (child PIN lockout), §3.6 (limits), §3.8 (history), NFR-2, TR-2, AA-3; DVP Rev 2 §2 row 13, TC-3.2-1 to TC-3.2-5, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §1.2, §3, §5, TR-2 row; DIP-S2.1 (`people`, `households.login_code`, first-sign-in trigger), DIP-S2.4 (column grants, `current_person()`, `parent_can_edit_child()`), DIP-S2.6 (`audit_events`, `write_audit_event()`), DIP-S3.1 (sign-in messages, `AuthProvider`, Home), DIP-S1.4 (components; D-8 restyles the S3.1 screens here) |

## Blocking Questions / Decisions Required

No question for the owner. The decisions below follow the Backlog ACs, ATD DD-03 and §3.5; each is listed so the reviewer can change it before code is written. Three are deviations from the planning documents (D-10 the dev check of the hidden address, D-11 no reset screen yet, D-12 E2E later); D-7 and D-8 are choices the ACs leave open.

### D-1. One hidden Supabase Auth user per child, nothing custom (AC1, AC5; ATD DD-03, C6)
A child with `sign_in_type = 'username_pin'` is linked through `people.auth_user_id` to a Supabase Auth user whose email is `<random UUID>@kids.ohh-steward.invalid` and whose password is the PIN. Supabase Auth hashes and checks the PIN and issues the session, so `auth.uid()`, the access rules and the first-sign-in trigger work exactly as for adults. This story does not create children: S5.2 creates the hidden user (admin API, `email_confirm: true`) and the `people` row. Here only tests create them. `HIDDEN_CHILD_EMAIL_DOMAIN = 'kids.ohh-steward.invalid'` lives in `packages/shared` for S5.2 and Home (D-9). The hidden address is never sent to a parent, never shown, never logged; the lockout (D-4) relies on it staying unknown, because with it anyone could try PINs straight against Supabase Auth.

### D-2. Sign-in goes through our server route, never straight from the phone (AC1, AC4; ATD C3, DD-03)
`POST /api/auth/kid-sign-in` on the web app (Node runtime, `force-dynamic`, `Cache-Control: no-store`) takes `{ householdCode, username, pin }`, and:
1. checks the three fields (D-6); a bad shape is `400 invalid_input` with no database call;
2. calls `kid_sign_in_begin` (D-4) with the server's secret key; no row → `401 wrong_credentials`; refused → `429 paused` with `pausedUntil`;
3. signs in with `auth.signInWithPassword({ email, password: pin })` on a fresh server client (publishable key, `persistSession: false`, `autoRefreshToken: false`);
4. success → `kid_sign_in_succeeded` (clears the count), then `200 { accessToken, refreshToken, expiresAt }` and nothing else (no user object, so no hidden address in the body);
5. `invalid_credentials` → `401 wrong_credentials`, or `429 paused` with `pausedUntil` when this was the fifth try; Auth's own limit (HTTP 429, `over_request_rate_limit`) → `429 too_many_tries`; any other failure → `503 unavailable`;
6. no secret key configured → `503 not_configured`, with no call.
The phone puts the two tokens into its existing client with `auth.setSession`, so the session lands in the Keychain / Keystore exactly as an adult's (DIP-S3.1 D-2). The route reads `SUPABASE_SECRET_KEY` (an `sb_secret_…` key) from the server environment at request time; it is never a `NEXT_PUBLIC_` name, never in the phone app, never in a response or log. Setting it on Vercel is the owner's step (§8).

### D-3. Same answer for an unknown household, unknown username and wrong PIN (AC1; DIP-S3.1 D-5)
All three get "The household code, username or PIN is wrong." The pause (AC4) does tell a guesser that a username exists in a household, because AC4 asks for a plain-words pause message; reaching that point needs the household's 6-character code (31-letter alphabet, about 887 million codes). Timing differs (an unknown name makes no Auth call); D-14 lists it as an accepted risk.

### D-4. Lockout counted before Supabase Auth is called, in one locked step (AC4; ATD §3.5; Secure Coding 12)
New table `private.sign_in_attempts (person_id pk → people on delete cascade, failed_count 0–5, window_started_at, paused_until)`, RLS on, no grants. New function `public.kid_sign_in_begin(p_login_code text, p_username text)`, `security definer`, executable by `service_role` only:
- looks up the active, not deleted child with that username (lower-case) and `sign_in_type = 'username_pin'` in the household with that login code, and their Auth address; returns no row when there is none (no count kept for unknown names);
- locks the child's attempts row (`insert … on conflict do nothing`, then `select … for update`);
- paused (`paused_until > now()`) → returns `allowed = false` and `paused_until`, and no address;
- otherwise starts a new 15-minute window if the old one ended or a pause has run out, adds one try, and when this is the fifth try in the window sets `paused_until = now() + 15 minutes`; returns `allowed = true`, the address and `paused_until`.
The fifth try still goes to Auth: right → `kid_sign_in_succeeded(p_person_id)` deletes the row (ATD: "reset on success"); wrong → the route answers "paused". Because every try is counted under the row lock before Auth sees it, parallel requests can never get more than five PIN checks per window (route test: eight at once → exactly five reach Auth).

### D-5. PIN reset by a parent: route plus two functions, audited (AC2; ATD DD-03, §3.8)
`POST /api/auth/reset-pin` with `Authorization: Bearer <parent's access token>` and `{ personId, pin }`:
1. shape check (D-6), else `400`;
2. `auth.getUser(token)` on the server; no valid user → `401`;
3. `public.prepare_pin_reset(p_person_id)` called with the parent's own token (so `auth.uid()` is the parent), `security definer`, executable by `authenticated`: returns the parent's person id and the child's Auth user id only when the caller is an active parent in the same household, the target is an active, not deleted child with username and PIN sign-in, and `private.parent_can_edit_child()` holds (under 18, or never signed in: the S2.4 rule); otherwise raises `not_allowed` → `403`, the same for every reason;
4. `auth.admin.updateUserById(childAuthId, { password: pin })` with the secret key; Auth's `weak_password` → `400`, other failure → `503`. From here the old PIN fails at once (AC2);
5. `public.record_pin_reset(p_actor, p_person_id)`, `service_role` only: writes the history row through `private.write_audit_event` with kind `pin_reset`, table `people`, row the child, before `null`, after `{"pin":"reset"}` (never the PIN), and clears the child's attempts row (D-7); failure here → `500 history_not_saved`, the PIN stays changed, and the route logs only the child's person id;
6. `204`.
`audit_kind` gains `pin_reset`. Parents read it through S2.6's existing rule (household's parents only).

### D-6. Input rules, shared by the phone and the routes (ATD §3.6)
In `packages/shared/src/kid-auth.ts`:
- household code: spaces removed, upper-cased, exactly 6 of `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (the database's alphabet);
- username: trimmed, lower-cased, `^[a-z0-9_]{3,20}$`;
- PIN: exactly `^[0-9]{6}$`, nothing trimmed;
- person id (reset): a UUID;
- request body: JSON object, at most 1 KB, unknown fields ignored.
The functions check the code and username shapes again and return no row for anything else. The database's own CHECK constraints stay the authority for stored values.

### D-7. A parent's PIN reset ends a pause; it does not sign the child out (reviewer can flip either)
The Backlog is silent. Reset is the way out when a child forgot the PIN and is paused, so `record_pin_reset` deletes the attempts row and the child can try the new PIN at once. Sessions on the child's phone stay valid: AC2 asks that the old PIN stop working, and signing out every device is S3.3's and S3.4's ground. If the reviewer prefers, the pause can stay and/or the route can also sign the child out (`auth.admin.signOut` by user), each one line.

### D-8. The household code is remembered on the phone after a successful sign-in (AA-3)
Saved in `expo-secure-store` under `ohh.householdCode` (same storage rules as the session), only after a successful child sign-in, and filled in next time; the username and PIN are never saved.

### D-9. SignIn, Forgot password and Home, restyled with S1.4's components (AC1, AC4; DIP-S1.4 D-8)
- `sign-in.tsx`: S1.4 `Screen`, header block, `TextField`s and buttons; two modes, "Email" (S3.1, unchanged logic) and "Username and PIN", switched by a secondary button ("Sign in with a username instead" / "Sign in with email instead"). PIN field: `secureTextEntry`, number pad, `maxLength` 6, no show button (AC5). Household code: `autoCapitalize="characters"`, `maxLength` 6 (spaces allowed while typing, removed by D-6). Username: no autocapitalize or autocorrect.
- Messages (shared): wrong → "The household code, username or PIN is wrong."; paused → "Too many wrong PINs. Sign-in for this username is paused until {time}. Try again then, or ask a parent to reset your PIN." (time in the phone's own clock format); too many tries → S3.1's; not configured → "Sign-in with a username is not set up yet."; anything else → S3.1's connection message.
- `forgot-password.tsx`: same S3.1 logic, S1.4 components.
- `home.tsx` (Child home and Home stay one placeholder screen until S6/S7): for a hidden child address it shows "You're signed in." and never the address; adults keep "Signed in as {email}"; Sign out unchanged.
- The S3.1 environment label stays on every screen. No colour, font or spacing outside S1.4's tokens (its repo check enforces this).

### D-10. TR-2 is proved on the local stack in CI; the dev check comes with S5.2 (deviation: DVP row 13 item 1, Execution Manifest TR-2 row "checked on dev first")
Creating a hidden user on dev needs the secret key, which I never handle (Execution Manifest §5.3), and no route that creates children exists until S5.2. The route tests run against the local Supabase stack in CI, whose Auth server creates `…@kids.ohh-steward.invalid` users with the admin API, signs them in and never mails them: that is TR-2's check on the same Auth software. The first check on dev is either S5.2's first child, or sooner if the owner adds one user in the dashboard (§8 step 3, optional). If hosted Auth refuses `.invalid`, the fallback in TR-2 (a subdomain the owner controls, no mail records) is a one-constant change in `kid-auth.ts`, raised then as a Blocking Question.

### D-11. No reset screen in this story; the route and its tests cover AC2 (deviation: DVP TC-3.2-2 "E2E")
Parents reach a child only from the person screens (S5.x), which don't exist yet. S3.2 builds the reset route, its two functions and their tests; the "Reset PIN" button is built by the first person-screen story, calling this route. TC-3.2-2 runs here as a route test on the local stack.

### D-12. E2E evidence waits for S5.2 and a phone build (deviation: DVP VC-5, TC-3.2-1 to -5 "E2E on preview or dev phone build")
A child can only be created through S5.2. Until then every test case runs as a route test on the local stack plus unit tests of the screens' functions, and the PR records VC-5 as "waiting on S5.2".

### D-13. CI runs the route tests on the local stack (needs Kong and PostgREST there)
The `db-tests` job stops excluding `kong` and `postgrest` from `supabase start` (supabase-js talks to them), and adds a step "Route tests (child sign-in)" that loads the local stack's fixed development keys from `supabase status -o env` and runs `pnpm run test:db:routes`. Local keys only: no GitHub secret, no environment, no hosted project (S2.5's repo check keeps holding).

### D-14. Accepted risks, not built here
(1) Timing tells an unknown username from a wrong PIN (D-3). (2) Anyone with the household code and a username can pause that child for 15 minutes; a parent's reset ends it (D-7). (3) Supabase Auth's per-address sign-in limit counts every child's sign-in from Vercel's servers together; at family scale this is far off, and its answer is "too many tries". (4) The child's access token carries the hidden address; it stays on the child's own phone.

### D-15. Not built here
Creating children, usernames or PINs (S5.2); the Reset PIN button (D-11); idle timeout and new-device rules (S3.3); account deletion (S3.4, S3.5); showing or emailing a PIN after it is set; requiring a child email; a display name on Home (needs the "find my own person row" function, DIP-S3.1 D-7); web sign-in for children; any change to `people`, `households` or the first-sign-in trigger.

## 1. Overview

**Business intent.** Children without an email sign in with their household's code, a username and a 6-digit PIN that a parent set; a parent can reset the PIN; repeated wrong PINs pause that child's sign-in (Backlog S3.2; PIB O1, O4, D2).

**What this story delivers.**
- Migration: `pin_reset` history kind, `private.sign_in_attempts`, four functions (D-4, D-5).
- Web: `/api/auth/kid-sign-in` and `/api/auth/reset-pin` (D-2, D-5), with server-only settings.
- Shared: input rules and messages (D-6, D-9).
- Phone: the username-and-PIN mode on SignIn, the remembered household code, and the three screens restyled (D-8, D-9).
- CI: route tests on the local stack (D-13); pgTAP tests for the functions.

**Trust boundary.** The phone talks to our route over HTTPS; the route talks to Supabase (database with the secret key for the two lockout functions and the history function; Auth for sign-in and the admin PIN change). The phone never holds the secret key or the hidden address before sign-in. The database decides who may reset whose PIN (`prepare_pin_reset`, with the caller's own token).

## 2. Technical Specification

**Versions.** No new dependency. `@supabase/supabase-js` 2.120.0 (already in both apps), `expo-secure-store` 58.0.4 (already in the phone app).

**Migration `supabase/migrations/20261212100000_child_sign_in.sql`** (one-time DDL, no user input; `pin_reset` is used only inside PL/pgSQL bodies, which Postgres checks at run time, so adding the enum value in the same migration is safe):

```sql
alter type public.audit_kind add value 'pin_reset';

create table private.sign_in_attempts (
  person_id uuid primary key references public.people (id) on delete cascade,
  failed_count integer not null default 0 constraint sign_in_attempts_count check (failed_count between 0 and 5),
  window_started_at timestamptz not null default now(),
  paused_until timestamptz
);
comment on table private.sign_in_attempts is 'Child PIN tries in the current 15-minute window (ATD §3.5). Written only by kid_sign_in_begin, kid_sign_in_succeeded and record_pin_reset.';
alter table private.sign_in_attempts enable row level security;
revoke all on table private.sign_in_attempts from public, anon, authenticated;

create function public.kid_sign_in_begin(p_login_code text, p_username text)
returns table (person_id uuid, email text, allowed boolean, paused_until timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_email text;
  v_row private.sign_in_attempts;
begin
  if p_login_code is null or p_login_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'
     or p_username is null or p_username !~ '^[a-z0-9_]{3,20}$' then
    return;
  end if;

  select p.id, u.email into v_person, v_email
    from public.households h
    join public.people p on p.household_id = h.id
    join auth.users u on u.id = p.auth_user_id
    where h.login_code = p_login_code
      and lower(p.username) = p_username
      and p.role = 'child'
      and p.sign_in_type = 'username_pin'
      and p.status = 'active'
      and p.deleted_at is null;
  if v_person is null then
    return;
  end if;

  insert into private.sign_in_attempts (person_id) values (v_person) on conflict do nothing;
  select * into v_row from private.sign_in_attempts a where a.person_id = v_person for update;

  if v_row.paused_until > now() then
    return query select v_person, null::text, false, v_row.paused_until;
    return;
  end if;

  if v_row.paused_until is not null or v_row.window_started_at <= now() - interval '15 minutes' then
    v_row.failed_count := 0;
    v_row.window_started_at := now();
  end if;
  v_row.failed_count := v_row.failed_count + 1;
  v_row.paused_until := case when v_row.failed_count >= 5 then now() + interval '15 minutes' end;

  update private.sign_in_attempts a
    set failed_count = v_row.failed_count,
        window_started_at = v_row.window_started_at,
        paused_until = v_row.paused_until
    where a.person_id = v_person;

  return query select v_person, v_email, true, v_row.paused_until;
end $$;

create function public.kid_sign_in_succeeded(p_person_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from private.sign_in_attempts where person_id = p_person_id;
$$;

create function public.prepare_pin_reset(p_person_id uuid)
returns table (actor_person_id uuid, child_auth_user_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select me.person_id, p.auth_user_id
    from private.current_person() me
    join public.people p on p.id = p_person_id and p.household_id = me.household_id
    where me.role = 'parent'
      and p.role = 'child'
      and p.sign_in_type = 'username_pin'
      and p.status = 'active'
      and p.deleted_at is null
      and p.auth_user_id is not null
      and private.parent_can_edit_child(p.id);
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;

create function public.record_pin_reset(p_actor uuid, p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.people where id = p_person_id;
  if v_household is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.write_audit_event(v_household, null, p_actor, 'pin_reset', 'people', p_person_id,
    null, jsonb_build_object('pin', 'reset'));
  delete from private.sign_in_attempts where person_id = p_person_id;
end $$;

revoke all on function public.kid_sign_in_begin(text, text) from public, anon, authenticated;
revoke all on function public.kid_sign_in_succeeded(uuid) from public, anon, authenticated;
revoke all on function public.record_pin_reset(uuid, uuid) from public, anon, authenticated;
revoke all on function public.prepare_pin_reset(uuid) from public, anon;
grant execute on function public.kid_sign_in_begin(text, text) to service_role;
grant execute on function public.kid_sign_in_succeeded(uuid) to service_role;
grant execute on function public.record_pin_reset(uuid, uuid) to service_role;
grant execute on function public.prepare_pin_reset(uuid) to authenticated;
```
Comments on each function as in earlier migrations. `audit_events.table_name`'s check already allows `people`.

**Files.**
1. Migration above; `packages/shared/src/database.types.ts` regenerated (CI's types step; the artifact it uploads on a difference is the file to commit).
2. `supabase/tests/database/s3_2_child_sign_in.test.sql` (pgTAP; invented people, `@example.invalid` Auth addresses per S2.5's repo check, ends in `rollback`).
3. `packages/shared/src/kid-auth.ts` and `kid-auth.test.ts`: `HIDDEN_CHILD_EMAIL_DOMAIN`, `isHiddenChildEmail`, `KID_SIGN_IN_PATH`, `RESET_PIN_PATH`, `normalizeHouseholdCode`, `normalizeUsername`, `isValidPin`, `parseKidSignInBody`, `parseResetPinBody`, `KID_MESSAGES`, `kidSignInMessage(result, formatTime)`, `kidSignInUrl(appEnv)` (S3.1's `WEB_BASE_URL` + path); `index.ts` exports it.
4. `apps/web/lib/server-env.ts`: `serverSupabase()` returns `{ url, publishableKey, secretKey }` from `webConfig()` plus `SUPABASE_SECRET_KEY` (must start `sb_secret_`), or `null`.
5. `apps/web/lib/kid-sign-in.ts` and `apps/web/lib/reset-pin.ts`: `handleKidSignIn(request, deps)` and `handleResetPin(request, deps)`, with `deps` = the clients (so tests can point them at the local stack) and `now()`; plus `kid-sign-in.test.ts`, `reset-pin.test.ts` (unit, fake clients).
6. `apps/web/app/api/auth/kid-sign-in/route.ts`, `apps/web/app/api/auth/reset-pin/route.ts`: `POST` only, `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`, build `deps` from `serverSupabase()` per request.
7. `apps/mobile/lib/kid-sign-in.ts` and `kid-sign-in.test.ts`: `signInWithUsername(fetchFn, url, input)` → result union; `rememberHouseholdCode` / `readHouseholdCode` over the injected secure store.
8. `apps/mobile/app/sign-in.tsx`, `forgot-password.tsx`, `home.tsx` (D-9).
9. `tooling/db-tests/kid-sign-in.routes.test.ts` and `tooling/db-tests/routes.vitest.config.ts`; root script `test:db:routes`.
10. `.github/workflows/ci.yml` `db-tests` job (D-13).
11. `supabase/tests/README.md`: one line naming the new test file.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Anything in D-15.
   - Storing, logging, returning or showing a PIN, the hidden address or a token anywhere except Supabase Auth, the response to the child's own phone (tokens only) and its secure store.
   - A response, status or message that tells an unknown household from an unknown username from a wrong PIN (D-3).
   - Our own PIN hashing, session or token handling; calling Supabase Auth from the phone with a hidden address.
   - Any grant of the three `service_role` functions to `anon` or `authenticated`; any client grant on `private.sign_in_attempts`.
   - Any change to Supabase, Vercel, EAS or GitHub settings or secrets (owner's, §8); applying SQL to dev or prod by hand or through a connector (the migration reaches dev only through `db-dev` after merge, Execution Manifest §5.3).
   - Changes to earlier migrations, earlier pgTAP files, `db-dev`, `db-prod`, `reference/september-2026/` or repo checks; changes to `ci.yml` beyond D-13.
   - A skipped, optional or `todo` test; real people's names, emails or PINs (invented only).

4. **Pre-checks.** This DIP approved; no other pull request open; `origin/dev` at or after 2968ba3 (S1.4 merged).
5. Branch `feature/S3.2-username-pin` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S3.2.md` ("S3.2: Add DIP").
6. Tests first ("S3.2: Child sign-in tests"): pgTAP file, `kid-auth.test.ts`, the two web unit tests, the phone unit test, the route test on the local stack.
7. Migration and types ("S3.2: Child sign-in functions and lockout table").
8. Code ("S3.2: Child sign-in routes and screens"): §2 items 3 to 11.
9. Local runs before pushing: `pnpm run ci`. The SQL and the route tests run first in CI's `db-tests` job (no local stack on the build machine); the PR is not sent for review until that job is green. Negative runs, each reverted before commit, outcomes recorded in the PR (SQL ones as a CI run on a throwaway commit pushed and then reverted on the branch, never force-pushed): (a) `kid_sign_in_begin` executable by `authenticated`; (b) the count taken after Auth instead of before (parallel test lets more than five through); (c) the fifth wrong PIN not pausing; (d) a paused child reaching Auth; (e) `prepare_pin_reset` without `parent_can_edit_child`; (f) the reset route not writing history; (g) the sign-in response including the user object; (h) the unknown-username message differing from the wrong-PIN one; (i) the PIN field without `secureTextEntry`.
10. Push and open the pull request into `dev`. Confirm every required check is green.
11. Send the review report (the diff without the lockfile and generated types, the AC mapping, test results, the owner steps of §8) to the reviewer. **Stop.**
12. After the owner's approving review on the head commit and with the required checks green, merge with a merge commit. `db-dev` applies the migration to dev after the owner's approval of its run, as for earlier stories. Then check `POST /api/auth/kid-sign-in` on the dev preview with an invalid body (expect `400`) and a well-formed unknown one (expect `401`, or `503 not_configured` until §8 step 1), and report.

## 4. Code Requirements

**Business logic:** D-2 to D-9.

**Data transformations:** code upper-cased without spaces; username lower-cased and trimmed; PIN as typed.

**Validation rules:** D-6, at the phone, again at the route (the boundary), again in the functions; Auth checks the PIN.

**Error handling:** every route failure is one of the fixed codes in D-2 and D-5 with a fixed message; no Auth or database text, code or stack reaches the response; a thrown call is `503 unavailable`; the reset route's partial failure (PIN changed, history not saved) is reported as such and logged by person id only.

**Edge cases:** lower-case or spaced household code; username in capitals; a 5- or 7-digit PIN; letters in the PIN; a removed, deleted, adult or email-sign-in person with that username; the same username in another household (must not sign in there); the fifth wrong PIN; a right PIN as the fifth try; a try during a pause; the first try after a pause ends; a window that ended without a pause; eight tries at once; a reset during a pause; a reset by a parent of another household, by the child, by an other adult, for an 18-year-old who has signed in; an expired parent token; no secret key configured; Auth's own limit; no network on the phone.

### Secure Coding Requirements

1. **Injection.** All SQL is parameterized. String concatenation or interpolation of any value into SQL, shell commands, file paths, LDAP filters, or XPath is prohibited. This applies equally to SQL written *by the DIP author* - any SQL supplied in a DIP must itself be parameterized, or explicitly marked as a one-time DDL/migration statement executed with no user-supplied input. (CWE-89, CWE-78; ASVS V5)
2. **Input validation at trust boundaries.** Validate type, range, length, format, and allowed values on every input crossing a boundary - API request, message payload, file, or external system response. Validate on the server side; client-side validation is never sufficient. Reject by default rather than sanitize where a closed set of valid values exists. (ASVS V5)
3. **Output encoding.** Encode data for the context it enters - HTML, URL, SQL identifier, log line, or downstream message. (CWE-79; ASVS V5)
4. **Secrets.** No credential, connection string, key, token, or certificate may appear in source, configuration committed to the repository, test fixtures, log output, error messages, or telemetry. Secrets are resolved at runtime through the platform's secret interface. (CWE-798; ASVS V6, V14)
5. **Sensitive data in logs and telemetry.** Do not log credentials, tokens, personal data, or full message payloads. Where a payload must be traceable, log an identifier or reference, never the content. This obligation applies to structured logs, traces, spans, and metric dimensions alike. (CWE-532; ASVS V7, V8)
6. **Authentication and authorization.** Use the platform's primitives. Never implement custom authentication, session handling, or token validation. Enforce authorization on the server for every protected operation, and **fail closed** - an authorization check that errors must deny, never allow. (ASVS V2, V3, V4)
7. **Least privilege.** Database principals, service identities, file permissions, and network access are the minimum required by the story. Do not grant broad roles for convenience. (ASVS V1)
8. **Cryptography.** Never write custom cryptography or invent a scheme. Use platform-provided algorithms and key management. TLS is required for all data in transit; do not disable certificate validation, including in test and development code paths. (CWE-327, CWE-295; ASVS V6, V9)
9. **Deserialization and parsing.** Treat every inbound payload as untrusted. Do not deserialize to arbitrary or polymorphic types from untrusted input. Disable external entity resolution when parsing XML. (CWE-502, CWE-611; ASVS V5)
10. **Error handling.** Error responses must not disclose stack traces, SQL text, connection strings, internal hostnames, or file paths. Log the detail internally; return a correlation identifier externally. (CWE-209; ASVS V7)
11. **Dependencies.** Do not add a dependency not named in the DIP. Any dependency the DIP does add must be pinned to an explicit version. (ASVS V14)
12. **Concurrency and state.** Where the story involves shared state, leases, or idempotency, the implementation must be safe under concurrent execution and retry. A check-then-act sequence over shared state must be atomic. (CWE-362)

#### Application to this story

- **Obligation 1 (Injection):** supabase-js sends RPC arguments as JSON; the functions use them only as bound values. The migration is one-time DDL with no user input.
- **Obligation 2 (Input validation):** D-6 at the route before any call, and again in the functions; body size capped; Auth validates the PIN.
- **Obligation 3 (Output encoding):** JSON responses with fixed codes; the phone shows fixed messages through React Native's text.
- **Obligation 4 (Secrets):** the secret key only from the server environment at request time (owner sets it, §8); tests use the local stack's fixed development keys read from `supabase status`, never committed.
- **Obligation 5 (Logs):** no PIN, address, token or body logged; the one log line (history not saved) carries the child's person id.
- **Obligation 6 (Authentication, fail closed):** Supabase Auth checks PINs and parent tokens (`getUser`); the database decides reset permission with the caller's own token; any error denies.
- **Obligation 7 (Least privilege):** three functions `service_role` only, one `authenticated`; the attempts table has no client grant; the phone never holds the secret key.
- **Obligation 8 (Cryptography):** none written; Auth hashes PINs; HTTPS everywhere except the CI-local stack.
- **Obligation 9 (Parsing):** `request.json()` inside a size check and a try; plain objects checked field by field.
- **Obligation 10 (Errors):** fixed codes and messages only.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** the try is counted under a row lock before Auth (D-4); the race test proves it.

## 5. API Contract

`POST /api/auth/kid-sign-in` — body `{ "householdCode": string, "username": string, "pin": string }`.
- `200 { "accessToken", "refreshToken", "expiresAt" }`
- `400 { "error": "invalid_input" }`
- `401 { "error": "wrong_credentials" }`
- `429 { "error": "paused", "pausedUntil": ISO-8601 }` or `429 { "error": "too_many_tries" }`
- `503 { "error": "not_configured" }` or `503 { "error": "unavailable" }`
All with `Cache-Control: no-store`. Other methods: `405`.

`POST /api/auth/reset-pin` — header `Authorization: Bearer <access token>`, body `{ "personId": uuid, "pin": string }`.
- `204`; `400 invalid_input` or `400 weak_pin`; `401 not_signed_in`; `403 not_allowed`; `500 history_not_saved`; `503 not_configured` or `unavailable`.

Database: `kid_sign_in_begin(text, text)`, `kid_sign_in_succeeded(uuid)`, `record_pin_reset(uuid, uuid)` (`service_role`); `prepare_pin_reset(uuid)` (`authenticated`).

## 6. Acceptance Criteria

From Backlog S3.2, each mapped to its DVP test case. Route tests run on the local Supabase stack in CI; children are created in the test with the admin API at `…@kids.ohh-steward.invalid` (TR-2, D-10).

1. **AC1 (TC-3.2-1, route + unit; E2E per D-12).** Right code, username and PIN → `200` with a session that works (`getUser` returns the child); `first_signed_in_at` set on the first sign-in and unchanged on the second; the phone stores the session and remembers the code; Home shows "You're signed in." and not the address.
2. **AC2 (TC-3.2-2, route + pgTAP).** After a parent's reset, the old PIN gets `401` at once and the new one `200`; one `pin_reset` history row with after `{"pin":"reset"}`, readable by a parent and not by the child; `prepare_pin_reset` refuses another household's parent, the child, an other adult, an adult target, an email-sign-in child and an 18-year-old who has signed in.
3. **AC3 (TC-3.2-3, pgTAP).** A second `Sam` (any case) in the same household is refused by `people_household_username_key`; `sam` in another household is allowed; signing in with household A's code never reaches household B's `sam` (route).
4. **AC4 (TC-3.2-4, route + pgTAP + unit, negative).** Four wrong PINs → `401`; the fifth → `429 paused` with a time 15 minutes on; a right PIN during the pause → `429` with no Auth call; after the window or pause ends (rows moved back in time in the test) tries count from one; eight parallel wrong PINs → exactly five Auth checks (four `401`, four `429`); the phone message names the time in plain words.
5. **AC5 (TC-3.2-5, route + unit, negative).** The PIN exists only as Auth's hash (`auth.users.encrypted_password` is not the PIN; no column of ours holds it); responses never contain the PIN, the address or the user object; the history row holds no PIN; the PIN field is secure, number-only, with no show control.
6. **Security (pgTAP).** `anon` and `authenticated` cannot execute the three `service_role` functions or read the attempts table; `anon` cannot execute `prepare_pin_reset`.

## 7. Non-Functional Requirements

- **Performance:** one function call and one Auth call per sign-in; the lookup uses the existing unique indexes on `login_code` and `(household_id, lower(username))`.
- **Reliability:** no network gives a plain message; a reset that changed the PIN but not the history says so.
- **Accessibility:** S1.4's components (labels, touch targets, contrast, large text); messages announced (`accessibilityLiveRegion`).
- **Data:** invented people only; `@example.invalid` in pgTAP, `@kids.ohh-steward.invalid` hidden addresses in route tests.

### Security

- **ASVS Level 2 chapters in scope:** V2 Authentication (V2.2 anti-automation and lockout, V2.4 credential storage by Auth, V2.5 credential reset by an authorized parent), V3 Session management (V3.5 tokens returned only to the phone, stored in its secure store), V4 Access control (V4.1, V4.2 reset permission in the database), V7 Error handling, V8 Data protection.
- **Trust boundaries crossed:** phone → our route; route → Supabase database (secret key) and Auth; parent's phone → reset route.
- **Sensitive data handled:** PINs (typed, never kept by us), hidden addresses, session tokens, the secret key (server environment only).
- **Weaknesses this story must not introduce:** CWE-307 unlimited PIN tries; CWE-362 lockout race; CWE-204 / CWE-203 message enumeration; CWE-256 / CWE-312 PIN in plain text; CWE-532 secrets in logs; CWE-639 resetting another household's child; CWE-200 hidden address leaking.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S3.2-username-pin`
- **Deploy:** merging into `dev` lets Vercel build the two routes; `db-dev` applies the migration to Supabase dev after the owner approves that run (Execution Manifest §3). The phone changes reach devices through an EAS build.
- **Owner steps:**
  1. Vercel project ohh-steward → Settings → Environment Variables: add `SUPABASE_SECRET_KEY` for **Preview** only, value = Supabase dev → Project Settings → API Keys → a secret key (`sb_secret_…`); redeploy dev. Without it, child sign-in answers "not set up yet" and nothing else breaks. I never see or handle the value.
  2. Approve the `db-dev` run for this migration, as for earlier stories.
  3. Optional, for TR-2 on dev before S5.2: Supabase dev → Authentication → Add user, email `tr2-check@kids.ohh-steward.invalid`, any 6 digits as password, Auto Confirm on; tell me whether it was accepted, then delete that user.
  4. Approving review on GitHub.
- **Merge:** Claude merges after the owner's approving review with the required checks green. No direct push to `dev` or `main`.
- **Rollback:** revert the merge in a new pull request; a follow-up migration drops the four functions and the table (an enum value cannot be dropped, and an unused one is harmless).

## 9. Observability

- Sign-ins and PIN changes appear in Supabase Auth's logs; routes' errors in Vercel's function logs, by code and person id only.
- PIN resets appear in the household history (S2.6), readable by parents.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/`, `supabase/tests/database/`, `packages/shared/src/` (new `kid-auth.ts`, regenerated types), `apps/web/app/api/auth/`, `apps/web/lib/`, `apps/mobile/app/`, `apps/mobile/lib/`, `tooling/db-tests/`, root `package.json` (one script), `.github/workflows/ci.yml` (`db-tests` job only).
- **Expected integration behavior:** S5.2 creates children with `HIDDEN_CHILD_EMAIL_DOMAIN` and the admin API, then TC-5.2-2 signs in through this route; the first person-screen story adds the Reset PIN button calling `/api/auth/reset-pin`; S3.3 adds the idle timer, which also applies to children.
- **Data flow impact:** one new private table (a few rows at most per child); history rows of kind `pin_reset`.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations and pgTAP files; `db-dev`, `db-prod`; the repo checks; `reference/september-2026/`; hosted Supabase, Vercel, EAS and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S3.2.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs, CI job links including `db-tests` with the route tests, the negative runs); Deviations from this DIP with reasons; Not tested (E2E on a phone until S5.2, D-12; hosted Auth accepting `.invalid` until §8 step 3 or S5.2, D-10); the owner steps of §8; ends with the attribution line required by the session.

**Stop points.** After sending the review report; never merge without the owner's approving review; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 72
- **Reasoning:** the design reuses Supabase Auth, the existing access helpers and history, and every AC has a test on the real Auth server in CI. Held down by: the SQL and route tests run for the first time in CI (no local stack on the build machine), so the first push may need fixes; the generated-types file comes from CI's artifact; hosted Auth accepting `.invalid` is proved only locally until S5.2 or the owner's optional check (TR-2); three deviations (D-10, D-11, D-12).
- **Top Risk Areas:** (1) Hosted Auth refusing `.invalid` addresses: children can't be created in S5.2; fallback per TR-2. (2) `SUPABASE_SECRET_KEY` not set on Vercel Preview: child sign-in shows "not set up yet". (3) Turning Kong and PostgREST on in `db-tests` makes that job a little slower and adds two containers that can fail to start.
