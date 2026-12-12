# DIP — S3.3 Session rules: new devices and idle timeout

| Field | Value |
|---|---|
| Story | S3.3 (Epic E3 Sign-in and sessions), Backlog Rev 2 |
| DIP ID | DIP-S3.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 80. Awaiting the reviewer. No owner Blocking Question; one owner step (approving review) and an optional check on the tablet (§8). |
| Sources | BACKLOG.md S3.3 (and S3.4, S11.10 for scope edges); PIB Rev 3 O1, §6.6 Sign-in; PSDD Rev 3 FC-07, E3, Settings screen (Menu list); ATD Rev 2 §3.6 (idle timeout 5 to 240, default 30), DD-07, NFR-2, TR-8, AA-2; DVP Rev 2 §2 row 14, TC-3.3-1 to TC-3.3-4, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.4 (column grants on `people`, `current_person()`), DIP-S2.6 (history triggers on `people` columns), DIP-S3.1 (session in the Keychain / Keystore, this device only; `AuthProvider`; Home), DIP-S3.2 (child sessions through the same client) |

## Blocking Questions / Decisions Required

No question for the owner. The decisions below follow the Backlog ACs, the ATD and the DVP; each is listed so the reviewer can change it before code is written. One is a departure from the DVP's test plan (D-9, E2E by the owner on the tablet).

### D-1. The timeout is enforced on the phone, as the ATD decided (AC2; ATD DD-07, AA-2, TR-8)
The phone keeps the last time the person used the app in the device's secure store, under the key `ohh.idle`, with the same `WHEN_UNLOCKED_THIS_DEVICE_ONLY` rule as the session: `{ userId, minutes, lastActiveMs }`. The session ends when:
- the app opens or comes back to the front and the set minutes have passed since the last use;
- a timer fires while the app sits in front untouched;
- the person touches the app after the set minutes (a timer can be paused by the phone).

Ending the session is `auth.signOut({ scope: 'local' })`: this device's session is removed and its refresh token is revoked on the server; other devices keep theirs. The server itself has no inactivity timeout (paid plan only; AA-2 accepted for family testing).

### D-2. Each person's value lives on their own `people` row (AC3, AC4; ATD §3.6)
New column `people.idle_timeout_minutes smallint not null default 30`, with `CHECK (idle_timeout_minutes between 5 and 240)` as the authority. No column grant is added: clients keep S2.4's column list. Two new functions, `SECURITY DEFINER` with an empty `search_path`, granted to `authenticated` only:
- `my_idle_timeout() returns smallint`: the caller's own value.
- `set_my_idle_timeout(p_minutes integer) returns smallint`: refuses a null or a value outside 5 to 240 with `idle_timeout_out_of_range` (SQLSTATE 22023), then updates only the caller's own active person through `private.current_person()`.

Both raise `not_allowed` (42501) when the caller has no active person. Nobody can read or change another person's value, a parent included: AC3 says "their sessions only", and no AC lets a parent set a child's timeout. The history triggers on `people` fire only on role, status and deleted_at (DIP-S2.6), so a change writes no history row. This is the smallest access change AC3 needs: one column and two functions acting on the caller's own row.

### D-3. When counting starts, and when a record cannot be trusted (AC1, AC2)
- Whenever the app finds nobody signed in, it removes `ohh.idle`. So a session with no record is a fresh sign-in on this device (or one from a build before this story), and counting starts then.
- A record that is unreadable, belongs to another person, holds minutes outside the limits, or has a last-use time in the future (the clock moved back) signs the person out. This fails closed.
- While the person keeps touching the app, the last-use time is written at most every 15 seconds. The exact time is written when the app goes to the background.

### D-4. The value used on the phone (AC3)
After each check, the phone reads the person's value with `my_idle_timeout()` and keeps it in the record. A change made on another device is picked up the next time the app comes to the front. A change saved on this phone applies at once and restarts the count. When the value can't be read (no network), the last known value stays, or 30 for a fresh sign-in.

### D-5. Limits and messages, shared by the screen and checked again by the database (AC4)
In `packages/shared/src/session-rules.ts`: `IDLE_TIMEOUT_MINUTES = { min: 5, max: 240, default: 30 }`, `isIdleMinutes`, `parseIdleMinutes` (digits only, one to three, spaces around allowed) and `idleExpired`. Messages:
- outside the limits, from the phone's check or the database's 22023: "Choose a whole number of minutes from 5 to 240."
- saved: "Saved. The new time applies to your sign-ins."
- any other error or no network: "Couldn't save. Check your connection and try again."

### D-6. Settings screen (Backlog §10 Screen: Settings, Menu list; PSDD screen list)
New `app/settings.tsx`, reached from a Settings link on Home. In this story it holds only the idle timeout: one number field labelled "Sign me out after this many minutes without use (5 to 240)", a Save button and a message. Password, sign out and account deletion join this menu in their own stories (S3.4, S4.x). It uses S1.4's shared components (`Screen`, `HeaderBlock`, `Input` with the number pad, `Banner`, `Button`).

### D-7. New devices need no new code (AC1; DIP-S3.1 D-2)
S3.1 already keeps the session in the Keychain / Keystore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so a backup restored on a new phone carries no session, and there is no way to move a session between devices. S3.3 keeps the idle record under the same rule and adds a test that a fresh sign-in starts counting from that moment. One edge, recorded and not built: on an iPhone the Keychain can survive deleting and reinstalling the app, so a reinstall on the same phone may find the session. That is the same device, and its idle record survives too, so the timeout still applies.

### D-8. Every return to the front shows the loading state until the check passes
`AuthProvider` shows `loading` while the check runs, at app start and each time the app comes back to the front, so a timed-out session never shows a screen first. A session that passes shows at once, with no extra network wait (the value is read after). Only touches on the app's own screens count as use, through a capture handler on the root view; typing on the keyboard alone does not.

### D-9. E2E evidence by the owner on the tablet (departure: DVP TC-3.3-1 to -4 "E2E on preview build")
The four test cases run here as unit tests over the guard and the save function, and as pgTAP tests in CI for AC3 and AC4. An automated E2E on a phone needs a device test runner, which no story adds. Now that Android preview builds exist, §8 lists four short steps the owner can do on the tablet with the next build. The pull request records VC-5 as "owner check on the tablet".

### D-10. Not built here
Face ID or 2FA to reopen a session (extras 10 and 2; S11.10 owns "reopen with Face ID"); a server-side inactivity timeout (AA-2); a parent setting another person's timeout; password change, sign out and account deletion on Settings (other stories); a "find my own person row" function (still waiting for the first story that shows a name).

## 1. Overview

**Business intent.** Make sure a phone left unused signs out, so a child can't open a parent's budget on that phone, and let each person choose how long that takes within safe limits (Backlog S3.3; PIB §6.6; PSDD FC-07).

**What this story delivers.**
- In the database: `people.idle_timeout_minutes` with its CHECK, and `my_idle_timeout()` and `set_my_idle_timeout()` (D-2).
- In `packages/shared`: the limits, the check and the messages (D-5).
- On the phone: the idle guard (D-1, D-3, D-4), its wiring in `AuthProvider` (D-8), and the Settings screen with a link from Home (D-6).

**Out of this story:** see D-10.

**Trust boundary.** The phone calls the two functions through PostgREST with the person's own session; the functions decide whose row changes and refuse values outside the limits. The timeout itself runs on the phone (AA-2).

## 2. Technical Specification

**Versions.** No new dependency and no version change.

**Files.**
1. `supabase/migrations/20261212120000_idle_timeout.sql` (new): the column, its CHECK and comment; the two functions; grants (execute to `authenticated` only; `public` and `anon` revoked).
2. `supabase/tests/database/s3_3_idle_timeout.test.sql` (new): 25 pgTAP tests (§6).
3. `packages/shared/src/session-rules.ts` and `session-rules.test.ts` (new); `index.ts` exports it.
4. `packages/shared/src/database.types.ts`: regenerated (the new column and the two functions).
5. `apps/mobile/lib/idle.ts` (new): `createIdleGuard({ storage, now, signOut, fetchMinutes })` with `resumed`, `touched`, `backgrounded`, `tick`, `msUntilExpiry`, `minutesChanged`, `signedOut`; `IDLE_STATE_KEY`, `TOUCH_WRITE_INTERVAL_MS`.
6. `apps/mobile/lib/idle-settings.ts` (new): `loadIdleMinutes(client)`, `saveIdleMinutes(client, typed)` over an injected RPC client.
7. `apps/mobile/lib/idle.test.ts` (new): 21 tests for files 5 and 6.
8. `apps/mobile/lib/supabase.ts`: `idleStorage()` (same secure-store rule as the session).
9. `apps/mobile/lib/session.tsx`: `AuthProvider` runs the guard (D-8), keeps the timer, listens to `AppState`, and gives screens `idle` through `useAuth()`.
10. `apps/mobile/app/settings.tsx` (new) and `app/home.tsx` (a Settings link).

**Database change**, so the merge triggers the `db-dev` run (approval by the owner if the environment asks for it).

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Anything in D-10.
   - A grant on `people.idle_timeout_minutes` to any client role, or any way to read or change another person's value.
   - A timeout value outside 5 to 240 anywhere, or a default other than 30.
   - Our own session store or token handling; storing the idle record anywhere but `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
   - Signing out other devices when one device times out (`scope: 'local'` only).
   - Logging a user id, token, session or timestamp, in the app or in tests.
   - Any change to Supabase, Vercel, EAS or GitHub settings or secrets; any SQL run by hand or through a connector; any change to earlier migrations or pgTAP files, `ci.yml`, `db-dev`, `reference/september-2026/` or the repo checks.
   - A skipped, optional or `todo` test; real people's data in code or tests (invented names only).

4. **Pre-checks.** This DIP approved; no other pull request open (one at a time); `origin/dev` at or after 201d326.
5. Branch `feature/S3.3-session-rules` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S3.3.md` ("S3.3: Add DIP").
6. Tests first ("S3.3: Session rule tests"): `packages/shared/src/session-rules.test.ts`, `apps/mobile/lib/idle.test.ts`, `supabase/tests/database/s3_3_idle_timeout.test.sql`. They fail until the code exists.
7. Migration ("S3.3: Idle timeout setting"): §2 item 1.
8. Code ("S3.3: Idle timeout on the phone and Settings"): §2 items 3 and 5 to 10.
9. Types ("S3.3: Regenerate database types"): §2 item 4, from the CI log's generated-types diff if the hand-written version differs.
10. Local runs before pushing: `pnpm run ci`. Negative runs, each reverted before commit, outcomes recorded for the pull request:
    - (a) the timeout counts as expired only after, not at, the set minutes;
    - (b) another person's record accepted;
    - (c) a value outside the limits sent to the database;
    - (d) the database's refusal shown as "couldn't save";
    - (e) an expired record left in the store;
    - (f) a last-use time in the future accepted.
    Checked on the build machine while writing this DIP: each one failed at least one test (shared 190 and mobile 48 tests otherwise passing), and `pnpm run ci` passed with the code. In CI, as their own commits: (g) a column grant `update (idle_timeout_minutes)` to `authenticated`; (h) `set_my_idle_timeout` without its range check (the CHECK answers 23514, not 22023); (i) a default of 60.
11. Push and open the pull request into `dev`. Confirm every required check is green and the Vercel build of the branch, if any, succeeded.
12. Send the review report (the diff without the lockfile and generated types, the AC mapping, test results, the owner steps of §8) to the reviewer. **Stop.**
13. After the owner's approving review on the head commit and with the required checks green, merge with a merge commit. Report the `db-dev` run, then start an Android preview build so the owner can do the §8 checks.

## 4. Code Requirements

**Business logic:** D-1 to D-8.

**Data transformations:** the typed minutes trimmed and read as a whole number; the idle record read from JSON into a checked shape, or treated as untrusted (D-3).

**Validation rules:** minutes are a whole number from 5 to 240, checked on the phone, in `set_my_idle_timeout()` and by the CHECK.

**Error handling:** 22023 → the limits message; any other error or a thrown call → "couldn't save"; a failure to read the value keeps the last known value; a failure to read or write the idle record signs out (fail closed); a failed sign-out call still removes the local session (supabase-js).

**Edge cases:** exactly 30 minutes; 29 minutes 59 seconds; 4, 5, 240, 241, 0, empty, decimals, words; another person signing in on the same phone; a stale record from a crash; the clock moved back; no network when saving; a change on another device; a child's session; a session from a build before this story.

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

- **Obligation 1 (Injection):** the functions take one integer through PostgREST; no SQL built from input. The migration is one-time DDL with no input.
- **Obligation 2 (Input validation):** the phone checks the typed value; `set_my_idle_timeout()` checks it again, and the CHECK is the last word. The stored idle record is parsed and checked before use.
- **Obligation 3 (Output encoding):** only fixed messages and a number are shown, through React's escaping.
- **Obligation 4 (Secrets):** only the publishable key from S1.3's settings; none in code, tests or fixtures.
- **Obligation 5 (Logs):** no logging added; tests use invented ids.
- **Obligation 6 (Authentication, fail closed):** Supabase Auth's own sign-out revokes the refresh token; an untrusted record signs out; the functions refuse a caller with no active person.
- **Obligation 7 (Least privilege):** no column grant; execute on the two functions for `authenticated` only; each acts on the caller's own row.
- **Obligation 8 (Cryptography):** none written; HTTPS with normal certificate checks.
- **Obligation 9 (Parsing):** the record is parsed with `JSON.parse` into a plain object checked field by field; nothing else is deserialized.
- **Obligation 10 (Errors):** fixed messages only (D-5).
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** the update touches one row by the caller's own id; repeated saves are idempotent; double taps on Save are ignored while a call runs.

## 5. API Contract

No route of ours. Two new PostgREST functions, both `POST` with the person's session:
- `POST /rest/v1/rpc/my_idle_timeout` with `{}` → `200` and a number from 5 to 240; `42501` when the caller has no active person.
- `POST /rest/v1/rpc/set_my_idle_timeout` with `{ "p_minutes": <integer> }` → `200` and the saved number; `22023` (`idle_timeout_out_of_range`) outside 5 to 240 or null; `42501` when the caller has no active person.

Sign-out on timeout: `POST /auth/v1/logout?scope=local`.

## 6. Acceptance Criteria

From Backlog S3.3, each mapped to its DVP test case. All tests use invented names. The shared and mobile files ran on the build machine while writing this DIP (shared 190, mobile 48 tests, all passing); the pgTAP file first runs in CI.

1. **AC1 (TC-3.3-1, unit; owner check per D-9).** A fresh sign-in starts counting from that moment with the person's own value (or 30 when it can't be read). New devices: S3.1's this-device-only storage (D-7), and the idle record under the same rule.
2. **AC2 (TC-3.3-2, unit; owner check per D-9).** Opening the app at 30 minutes signs out and removes the record; at 29 minutes it stays signed in and restarts the count; the timer signs out an untouched app at the set time; a touch after the time signs out; a touch inside it restarts the count.
3. **AC3 (TC-3.3-3, unit and pgTAP).** A person sets their own value and reads it back; the others in the same household and another household keep theirs; a child sets their own; 5 and 240 are accepted; the phone uses a changed value from the next check and picks up a change made on another device.
4. **AC4 (TC-3.3-4, unit and pgTAP, negative).** 4, 241, 0, null, empty text, words and decimals are refused with "Choose a whole number of minutes from 5 to 240."; the phone makes no call for them; the database refuses them with 22023 and the CHECK refuses 300 even without the function; nothing changes.
5. **Security (pgTAP and unit).** Signed-in callers can neither read nor update the column directly; `anon` cannot run the setter; a caller with no person is refused; an unreadable record, another person's record, minutes outside the limits or a future last-use time sign out.

## 7. Non-Functional Requirements

- **Performance:** one secure-store read and write per return to the front; writes at most every 15 seconds while touched; one small database call after each check.
- **Reliability:** no network never keeps a timed-out session open; the last known value is used.
- **Accessibility:** the field has a label that says the limits; messages show in a Banner.
- **Data:** invented names only.

### Security

- **ASVS Level 2 chapters in scope:** V3 Session management (V3.3 session termination, V3.3.2 idle timeout, V3.5 token storage), V4 Access control (V4.1, V4.2 one's own data only), V5 Validation (V5.1 input limits), V7 Error handling (V7.4).
- **Trust boundaries crossed:** phone → PostgREST functions; phone → Supabase Auth (sign-out).
- **Sensitive data handled:** the session (unchanged from S3.1), the last-use time and the person's id in the device's secure store.
- **Weaknesses this story must not introduce:** CWE-613 a session that never ends after idle time; CWE-639 changing another person's setting; CWE-20 a value outside the limits stored; CWE-922 the idle record in plain storage.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S3.3-session-rules`
- **Deploy:** merging into `dev` runs `db-dev`, which applies the migration to Supabase dev. The phone gets it from the next Android preview build (step 13).
- **Owner steps:**
  1. Approving review on GitHub.
  2. Approve the `db-dev` run if GitHub asks for it.
  3. Optional, on the tablet with the next build: (a) sign in, open Settings, save 5 and see "Saved"; (b) type 4 and see the limits message; (c) leave the app untouched in front for 5 minutes and see the Sign in screen; (d) sign in again, switch to another app for 5 minutes, come back and see the Sign in screen.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review with the required checks green (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** revert the merge in a new pull request, with a migration that drops the two functions and the column.

## 9. Observability

- Sign-outs on timeout show in Supabase Auth's logs as `logout` events for that session.
- The app logs nothing about the timeout.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/`, `supabase/tests/database/`, `packages/shared/src/`, `apps/mobile/lib/`, `apps/mobile/app/`.
- **Expected integration behavior:** S3.4 and later stories add their rows to Settings; S11.10 (Face ID) can reopen a timed-out session instead of a full sign-in; later screens keep reading the session from `useAuth()`.
- **Data flow impact:** one new column on `people`, read and written only through the two functions; one record per device in the secure store.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations and pgTAP files; `ci.yml`; `db-dev`; the repo checks; `reference/september-2026/`; hosted Supabase, Vercel, EAS and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S3.3.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 10, the CI job links, the negative runs); Deviations from this DIP with reasons; Not tested (E2E on the tablet until the owner does §8 step 3, D-9); the owner steps of §8; ends with the attribution line required by the session.

**Stop points.** After sending the review report; never merge without the owner's approving review; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 80
- **Reasoning:** the shared and phone code already ran on the build machine with `pnpm run ci` passing, and six broken versions were each caught by a test. Held down by: the SQL and pgTAP first running in CI (no local database on the build machine); the phone wiring in `AuthProvider` being checked only by the owner on the tablet (D-9); and the ATD's accepted gap that a modified app could skip the timer (AA-2).
- **Top Risk Areas:** (1) `AuthProvider` timing: a missed `AppState` event leaves a timed-out session open until the next touch, which then signs out. (2) supabase-js changing which auth events fire at start-up; the check runs on every new session, so the risk is an extra loading moment, not a skipped check. (3) A phone whose clock jumps forward signs the person out early; that only costs a sign-in.
