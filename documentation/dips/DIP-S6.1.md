# DIP — S6.1 Menu and the "+" button

| Field | Value |
|---|---|
| Story | S6.1 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 82. Awaiting the reviewer. One question for the reviewer (B-1, how much of AC2 this story can deliver before S6.2 and S6.3). No owner Blocking Question; one owner step (approving review) and an optional check on the tablet (§8). |
| Sources | BACKLOG.md S6.1 (and S5.1, S5.4, S6.3, S6.6, S7.4, S7.5, S11.2 for who may open each screen); PIB Rev 3 §6.2 Visibility, roles; PSDD Rev 3 FC-30, FC-24, screen lists (parents and other adults; children), A6 "+" alongside menu; DESIGN_DIRECTION.md (Evergreen, "navigation stays menu, not tabs"); approved mockups EverMenu, EverHome, EverKid; ATD Rev 2 §3.4 (`current_person()`), expo-router; DVP Rev 2 §2 row 15, TC-6.1-1 to TC-6.1-3, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.4 (column grants on `people`, `current_person()`), DIP-S3.1 (`AuthProvider`, Home placeholder), DIP-S3.3 (Settings, D-10 "a find my own person row function, still waiting for the first story that shows a name") |

## Blocking Questions / Decisions Required

No question for the owner. One question for the reviewer (B-1) with a recommended answer; the DIP is written to that answer. The decisions below follow the Backlog ACs, the mockups and the ATD; each is listed so the reviewer can change it before code is written.

### B-1. AC2 needs two screens that come later (reviewer)
AC2 says "+" opens Add spending **for the budget they are looking at**. Add spending is S6.3, and choosing which budget you look at is S6.2 (budget picker). Both come after S6.1 in the approved sequence (Dec 18–22 row: S6.1, S5.4, S6.7, S6.5, S6.2, S6.3), and the Backlog lists neither as a dependency of S6.1.
- **(a) Recommended:** S6.1 builds the "+" button, the address it opens (`/add-spending?budget=<id>`) and a placeholder Add spending screen that says "Adding spending comes in a later update." Home passes no budget yet. S6.2 passes the budget being looked at; S6.3 replaces the placeholder and reads the budget from the same address. TC-6.1-2 here covers the button and the address; S6.3's tests finish AC2 end to end, and its DIP says so.
- (b) Move AC2 to S6.3 and leave "+" out of S6.1.

### D-1. The phone learns who is signed in with one new read function (AC1, AC3)
The menu has to know the signed-in person's role, name and owner flag. Today the phone can read the display fields of everyone in its household (S2.4 grants `id, household_id, display_name, role, status, deleted_at, created_at`), but not `auth_user_id`, so it can't tell which row is its own. New function, `SECURITY DEFINER` with an empty `search_path`, granted to `authenticated` only:
- `my_person() returns table (display_name text, role public.person_role, is_owner boolean)`: the caller's own active, not-deleted person through `private.current_person()`. No row when there is none (not an error: "who am I" has an honest empty answer).

It returns nothing the caller can't already read except which of the household's rows is theirs. No grant on `people` changes; `auth_user_id` stays unreadable. This is the "find my own person row" function DIP-S3.3 D-10 left for the first story that shows a name; the Menu mockup shows one ("Dad", "Parent · account owner").

### D-2. Which rows each role sees (AC1, AC3)
The rows and their order follow the EverMenu mockup. Who may use each screen comes from that screen's own story; the menu only hides rows, and the database still refuses what a role may not do (S2.4, S2.5).

| Group | Row | Parent | Other adult | Child | Opens (screen's story) |
|---|---|---|---|---|---|
| Money | My budget | yes | yes | yes | `/home` (S6.2, S7.1) |
| Money | Household totals | yes | no | no | S6.6 (AC3: "a child or other adult ... refused") |
| Money | Requests to approve | yes | no | no | S7.5 (AC5) |
| Money | Add spending | yes | yes | yes | `/add-spending` (S6.3) |
| Money | Ask to buy | no | no | yes | S7.4 (PSDD child screens: AskParent) |
| Money | Savings goals | yes | yes | yes | S6.8 |
| Household | People and privacy | yes | no | no | S5.x (S5.1 AC4) |
| Household | Categories | yes | no | no | S5.4 (AC3) |
| Household | Allowance and limits | yes | no | no | S7.2, S7.3 |
| Household | History | yes | no | no | S11.2 (AC2) |

- "Ask to buy" is not in the parent mockup; it is the one child screen the mockup's parent list has no row for, and AC1 asks for every screen the role can use.
- A group with no rows for the role is not shown, so other adults and children see no Household heading.
- Footer, for everyone: Sign out and Settings (`/settings`, S3.3).
- Not listed: Transactions and Accounts (PSDD pattern screens, not in the Menu mockup). Their stories (S6.4, S6.5) add a row if they need one.
- No person (an account with no household, or a removed person): no rows, only the footer, and the line "Your account isn't part of a household yet."
- The person's own row could not be read (no network, an error, or an answer that fails the checks in D-6): no rows, the footer, and a Banner "Couldn't load the menu. Check your connection and try again." with a Try again button. Fail closed: an unknown role never gets the parent list.

### D-3. Rows for screens that don't exist yet
Most rows open screens from later stories. Such a row is shown in its place, dimmed, with "Coming soon" under the label, and is not a button (screen readers read "Household totals, coming soon"). When a screen's story lands, it marks its row ready and gives its address: one line in `lib/menu.ts`. Ready in this story: My budget, Add spending (placeholder, B-1), Settings and Sign out. No placeholder file per future screen, so no empty screen can be reached.

### D-4. The Menu screen (AC1; EverMenu)
New `app/menu.tsx`, opened from the menu button (S1.4's `MenuButton`, label "Open menu") at the top left of Home, and shown as a full-screen modal (`presentation: 'fullScreenModal'`). Full screen on the pair's `dark` colour, inside the safe area, with no system header:
- top row: "Steward" in the display font, and a round close button ("Close menu", an X drawn with two bars, 44 by 44) that goes back, or to Home when there is nothing to go back to;
- the person: a round initial on `accent` (`tint` for a child, as on EverKid), the display name in the display font, and the role line: "Parent · account owner", "Parent", "Other adult" or "Child";
- groups: heading in small capitals on `accent` ("MONEY", "HOUSEHOLD"), rows 50 high with a hairline in `line`, label on `bg` text colour;
- footer at the bottom: "Sign out" and "Settings" in `soft`.

Tapping a ready row replaces the menu with that screen, so Back from it returns to Home, not to the menu. Sign out is `client.auth.signOut({ scope: 'local' })`, as on Home today.

Two departures from the mockup, recorded for the reviewer:
- **No row icons.** The app has no drawing library (`react-native-svg` is not installed), and adding one is a native change that needs a new build. Rows keep the mockup's spacing without the icon. Icons can come with the design polish story that adds the library.
- **No badge on "Requests to approve".** The badge is FC-24, built in S7.5.

The menu rows, the close button and the "+" button are phone components in `apps/mobile/components/`, built from the shared tokens (`useThemeColors`, `space`, `radii`, `typeScale`). They are not added to `@ohh/shared/ui`, which has a web side; the web site has no menu.

### D-5. The "+" button and Add spending's address (AC2; EverHome; B-1)
- `AddSpendingButton({ budgetId? })`: a round 60 by 60 button on `dark` with an `accent` plus drawn with two bars, bottom right of the screen, label "Add spending". It opens `addSpendingHref(budgetId)`.
- `addSpendingHref(budgetId?)` gives `/add-spending` or `/add-spending?budget=<id>`. It adds the id only when it is a UUID; anything else gives the plain address.
- `readBudgetParam(value)` turns the address's `budget` value back into a UUID or `null` (an array, an empty value or anything not a UUID gives `null`). S6.3 uses it; it never queries with an unchecked value.
- `app/add-spending.tsx` (placeholder): title "Add spending" and the line "Adding spending comes in a later update." It reads nothing from the database. S6.3 replaces this file.
- Home shows "+" for everyone for now. When the child home (S7.1) replaces Home for children, it uses its own "I spent money" button (EverKid has no "+").

### D-6. Reading the person on the phone
`lib/me.ts`: `loadMe(client)` calls `my_person` and returns `{ status: 'ok', me }`, `{ status: 'none' }` or `{ status: 'error' }`. An answer counts only when it is an array of at most one row whose `display_name` is a non-empty string of at most 60 characters, whose `role` is one of `parent`, `other_adult`, `child`, and whose `is_owner` is a boolean; anything else is `error`. More than one row is `error`. The menu reads it each time it opens; nothing is stored on the phone.

### D-7. System headers (AC1: the screens match the mockups)
Expo Router shows a default header with the route's file name ("home"). The Home and Menu mockups have their own top rows, so `app/_layout.tsx` hides the header for `home` and `menu`, and gives `settings` the title "Settings" and `add-spending` the title "Add spending". Sign in, Forgot password and the design page keep their headers as they are; the screen stories that rebuild them decide.

### D-8. Home placeholder changes
Home (still the S3.1 placeholder until S6.2) gets the menu button at the top left and "+" at the bottom right. Its Settings link and Sign out button move to the menu's footer, as in the mockup. The "Signed in as" line and the environment label stay.

### D-9. Evidence: unit tests on the phone's logic, pgTAP for the function, the owner on the tablet (departure: DVP "Unit (component) + E2E on preview build")
The phone's tests run in Node with Vitest over `lib/**/*.test.ts`; there is no component test runner, and adding one (React Native Testing Library and a native test environment) is a new dependency no story names. So TC-6.1-1 to -3 run as unit tests over `menuFor`, `roleLine`, `loadMe`, `addSpendingHref` and `readBudgetParam`, which hold every decision the screens make; the screens only draw their result. The function is tested with pgTAP in CI. §8 lists short steps for the owner on the tablet with the next build. The pull request records VC-5 as "owner check on the tablet".

### D-10. Not built here
Bottom tabs (out of scope); row icons and the drawing library (D-4); the approvals badge (FC-24, S7.5); any screen behind a "Coming soon" row; the budget picker (S6.2); the real Add spending form (S6.3); the child home (S7.1); headers on Sign in and Forgot password (D-7); caching the person on the phone; a colour pair picker (later story).

## 1. Overview

**Business intent.** Give everyone one place to find every screen, and a quick "+" to log spending, without tabs (Backlog S6.1; PSDD FC-30, A6; DESIGN_DIRECTION "navigation stays menu, not tabs").

**What this story delivers.**
- In the database: `my_person()` (D-1).
- On the phone: the Menu screen with rows by role (D-2 to D-4), the "+" button with Add spending's address and a placeholder screen (D-5), the person read (D-6), headers (D-7), and Home with the menu button and "+" (D-8).

**Out of this story:** see D-10.

**Trust boundary.** The phone calls `my_person()` through PostgREST with the person's own session; the function decides whose row comes back. Hiding rows is convenience only: every screen behind a row is protected by the database rules from S2.4 and S2.5, and each screen's story adds its own refusal (for example S6.6 AC3, S11.2 AC2).

## 2. Technical Specification

**Versions.** No new dependency and no version change. `react-native-safe-area-context` 5.11.1 is already a dependency.

**Files.**
1. `supabase/migrations/20261212140000_my_person.sql` (new): the function and its comment; `public`, `anon` and `authenticated` revoked, execute granted to `authenticated`.
2. `supabase/tests/database/s6_1_my_person.test.sql` (new): 16 pgTAP tests (§6).
3. `packages/shared/src/database.types.ts`: regenerated (the new function).
4. `apps/mobile/lib/me.ts` (new): `Me`, `PersonRole`, `loadMe(client)` over the injected `RpcClient` from `idle-settings.ts`.
5. `apps/mobile/lib/menu.ts` (new): `MENU_GROUPS`, `menuFor(me)`, `roleLine(me)`, `initialOf(name)`, `MENU_TEXT` (the fixed lines of D-2 and D-3).
6. `apps/mobile/lib/add-spending.ts` (new): `addSpendingHref(budgetId?)`, `readBudgetParam(value)`, `ADD_SPENDING_PLACEHOLDER`.
7. `apps/mobile/lib/menu.test.ts`, `me.test.ts`, `add-spending.test.ts` (new): at least 25 tests for files 4 to 6.
8. `apps/mobile/components/MenuRow.tsx`, `CloseButton.tsx`, `AddSpendingButton.tsx` (new).
9. `apps/mobile/app/menu.tsx` and `app/add-spending.tsx` (new); `app/home.tsx` (D-8); `app/_layout.tsx` (D-7).

**Database change**, so the merge triggers the `db-dev` run (approval by the owner if the environment asks for it). The phone change is JavaScript only, so it reaches the tablet as an EAS Update on the preview channel; no new build is needed.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Anything in D-10.
   - Any grant on `people` (or any other table) to a client role, or a change to an earlier policy or function.
   - A `my_person()` that returns another person's row, a removed or deleted person, or any column beyond the three in D-1.
   - Showing a parent-only row (People and privacy, Categories, Allowance and limits, History, Household totals, Requests to approve) to anyone but a parent, or any row at all when the role is unknown.
   - Placeholder screens for "Coming soon" rows; a new dependency; a change to `@ohh/shared/ui`.
   - Logging a user id, name, role, token or session, in the app or in tests.
   - Any change to Supabase, Vercel, EAS or GitHub settings or secrets; any SQL run by hand or through a connector; any change to earlier migrations or pgTAP files, `ci.yml`, `db-dev`, the store or update workflows, `reference/september-2026/` or the repo checks.
   - A skipped, optional or `todo` test; real people's data in code or tests (invented names only).

4. **Pre-checks.** This DIP approved, with the reviewer's answer to B-1; no other pull request open (one at a time); `origin/dev` at or after 90a745b.
5. Branch `feature/S6.1-menu` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S6.1.md` ("S6.1: Add DIP"). If the reviewer chooses B-1 (b), the DIP is not edited: the pull request lists the "+" files as left out under "Deviations".
6. Tests first ("S6.1: Menu tests"): `apps/mobile/lib/menu.test.ts`, `me.test.ts`, `add-spending.test.ts`, `supabase/tests/database/s6_1_my_person.test.sql`. They fail until the code exists.
7. Migration ("S6.1: my_person function"): §2 item 1.
8. Code ("S6.1: Menu and the + button"): §2 items 4 to 6, 8 and 9.
9. Types ("S6.1: Regenerate database types"): §2 item 3, from the CI log's generated-types diff if the hand-written version differs.
10. Local runs before pushing: `pnpm run ci`. Negative runs, each reverted before commit, outcomes recorded for the pull request:
    - (a) People and privacy shown to a child;
    - (b) the Household group shown to an other adult;
    - (c) an unknown role read as a parent;
    - (d) a failed read (`error`) given the parent list;
    - (e) two rows from `my_person` accepted;
    - (f) `addSpendingHref` passing an id that is not a UUID;
    - (g) a "Coming soon" row made pressable.
    Each must fail at least one test. In CI, as their own commits: (h) execute on `my_person` granted to `anon`; (i) `my_person` without the `current_person()` join (any person of the household returned); (j) a column grant `select (auth_user_id)` on `people` to `authenticated`.
11. Push and open the pull request into `dev`. Confirm every required check is green and the Vercel build of the branch, if any, succeeded.
12. Send the review report (the diff without the lockfile and generated types, the AC mapping, test results, the owner steps of §8) to the reviewer. **Stop.**
13. After the owner's approving review on the head commit, the reviewer's word and the required checks green, merge with a merge commit. Report the `db-dev` run and the "Preview app update" run (EAS Update on the preview channel), and whether it says a new build is needed.

## 4. Code Requirements

**Business logic:** D-1 to D-8.

**Data transformations:** `my_person`'s answer checked field by field into `Me` (D-6); the role turned into its line (D-4); a display name turned into its first letter, upper-cased, or "?" when it has none; a budget id checked as a UUID before it goes into or comes out of the address (D-5).

**Validation rules:** in the database, the caller is identified only by `auth.uid()` through `private.current_person()`; the function takes no argument. On the phone, the answer's shape and the budget id are checked (D-5, D-6).

**Error handling:** a failed or malformed read shows the Banner with Try again and no rows (D-2); a thrown call is the same as an error; sign-out errors still remove the local session (supabase-js); every ready row's address is one of the app's routes (`/home`, `/settings`, `/add-spending`), and a test checks that list against the files in `app/`.

**Edge cases:** a parent who is the owner, a second parent, an other adult, a child under 18, a child 18 or over (same rows as any child); a removed or deleted person (no rows); an account with no household (no rows); a name with one letter, a long name (wraps, never cut), a name starting with a space or an emoji; no network; the menu opened twice quickly; Back from a screen opened from the menu; sign out from the menu; a child's session (hidden address, no email shown); larger system text (rows grow, no fixed text height).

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

- **Obligation 1 (Injection):** `my_person()` takes no argument and builds no SQL. The migration is one-time DDL with no input. The budget id goes into an address only after the UUID check.
- **Obligation 2 (Input validation):** the database identifies the caller from the session only. The phone checks `my_person`'s answer field by field and the `budget` value of the address before use.
- **Obligation 3 (Output encoding):** the display name and fixed lines are shown as text through React Native; nothing is built into markup.
- **Obligation 4 (Secrets):** only the publishable key from S1.3's settings; none in code, tests or fixtures.
- **Obligation 5 (Logs):** no logging added; tests use invented names and ids.
- **Obligation 6 (Authentication, fail closed):** Supabase Auth's session only; the function answers for the caller's own active person or nothing; an unknown or unreadable answer gives no rows; hiding rows is never the protection, the database rules are.
- **Obligation 7 (Least privilege):** no grant on any table; execute on one function for `authenticated` only; three columns of the caller's own row.
- **Obligation 8 (Cryptography):** none written; HTTPS with normal certificate checks.
- **Obligation 9 (Parsing):** the RPC answer is checked as plain JSON fields; nothing else is deserialized.
- **Obligation 10 (Errors):** fixed messages only (D-2); no database error text is shown.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** a read only; opening the menu twice runs two reads and the later answer wins; Sign out ignores a second tap while it runs.

## 5. API Contract

No route of ours. One new PostgREST function:
- `POST /rest/v1/rpc/my_person` with `{}` and the person's session → `200` and `[]` or `[{ "display_name": "...", "role": "parent" | "other_adult" | "child", "is_owner": true | false }]`. `anon` and callers without a session are refused (no execute grant).

Phone addresses: `/menu`; `/add-spending` and `/add-spending?budget=<uuid>` (D-5).

Sign-out from the menu: `POST /auth/v1/logout?scope=local`.

## 6. Acceptance Criteria

From Backlog S6.1, each mapped to its DVP test case. All tests use invented names.

1. **AC1 (TC-6.1-1, unit; owner check per D-9).** `menuFor` gives a parent both groups in the mockup's order (Money: My budget, Household totals, Requests to approve, Add spending, Savings goals; Household: People and privacy, Categories, Allowance and limits, History); an other adult gets Money only (My budget, Add spending, Savings goals); a child gets Money only (My budget, Add spending, Ask to buy, Savings goals). The owner's line reads "Parent · account owner", another parent's "Parent". Ready rows are My budget and Add spending, and their addresses are app routes; the rest say "Coming soon" and have no address. pgTAP: `my_person()` returns the caller's own name, role and owner flag for an owner, a second parent, an other adult and a child.
2. **AC2 (TC-6.1-2, unit; owner check per D-9; finished in S6.3 per B-1).** `addSpendingHref()` gives `/add-spending`; with a UUID it gives `/add-spending?budget=<id>`; with a non-UUID, an empty value or a path it gives `/add-spending`; `readBudgetParam` returns the UUID back and `null` for an array, an empty value or anything else.
3. **AC3 (TC-6.1-3, unit, negative).** For a child, no row labelled People and privacy, Categories, Requests to approve, Household totals, Allowance and limits or History, in any group; the same for an other adult; for `none` and `error`, no rows at all.
4. **Security (pgTAP and unit).** `my_person()` is `SECURITY DEFINER` with an empty `search_path`; `anon` and `public` cannot run it; a caller with no person, a removed person and a deleted person get no row; a caller never gets another person of their household or of another household; `authenticated` still cannot read `people.auth_user_id`. On the phone, two rows, an unknown role, a missing or long name, a non-boolean owner flag and a thrown call are each `error`.

pgTAP plan (16): the function exists with the three columns (1), is security definer (2) with `search_path=''` (3); execute for `authenticated` (4), not `anon` (5), not `public` (6); owner (7), second parent (8), other adult (9), child (10) each get their own row; exactly one row for each of those four (11); no row for an account with no person (12), a removed person (13), a deleted person (14); a person of another household never appears (15); `auth_user_id` still not readable by `authenticated` (16).

## 7. Non-Functional Requirements

- **Performance:** one small database call each time the menu opens; no call on Home.
- **Reliability:** no network shows the Banner with Try again; the footer (Settings, Sign out) always works.
- **Accessibility:** buttons have labels ("Open menu", "Close menu", "Add spending"); rows are buttons with their label; "Coming soon" rows are read with that phrase and are not buttons; touch targets at least 44 by 44; text grows with the phone's setting; colours from the approved pair (contrast checked in S1.4).
- **Data:** invented names only.

### Security

- **ASVS Level 2 chapters in scope:** V4 Access control (V4.1.1 enforced on the server, V4.2.1 one's own data only), V5 Validation (V5.1.3 input checks at the boundary), V7 Error handling (V7.4.1 generic messages).
- **Trust boundaries crossed:** phone → PostgREST function; phone → Supabase Auth (sign-out); the address's `budget` value → phone code.
- **Sensitive data handled:** the person's display name, role and owner flag, shown on their own phone only.
- **Weaknesses this story must not introduce:** CWE-639 another person's row returned; CWE-284 / CWE-602 relying on hidden rows instead of the database rules; CWE-200 `auth_user_id` or another person's data exposed; CWE-20 an unchecked budget id passed on.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S6.1-menu`
- **Deploy:** merging into `dev` runs `db-dev` (the function on Supabase dev) and "Preview app update" (the phone change as an EAS Update on the preview channel). The tablet picks it up when the app is opened twice (downloaded on the first open, shown on the next).
- **Owner steps:**
  1. Approving review on GitHub.
  2. Approve the `db-dev` run if GitHub asks for it.
  3. Optional, on the tablet after the update: (a) open the app, tap the menu button at the top left, and see your name, "Parent · account owner" and both groups; (b) tap Settings and see the Settings screen, then Back to Home; (c) tap "+" and see the Add spending placeholder; (d) sign in as a child and see only My budget, Add spending, Ask to buy and Savings goals; (e) tap Sign out in the menu and see the Sign in screen.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review, with the reviewer's word and the required checks green (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** revert the merge in a new pull request, with a migration that drops `my_person()`.

## 9. Observability

- The function's calls show in Supabase's API logs as `rpc/my_person`.
- The app logs nothing about the menu.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/`, `supabase/tests/database/`, `packages/shared/src/database.types.ts`, `apps/mobile/lib/`, `apps/mobile/components/`, `apps/mobile/app/`.
- **Expected integration behavior:** each screen's story marks its menu row ready and gives its address in `lib/menu.ts`; S6.2 passes the budget being looked at to `AddSpendingButton`; S6.3 replaces `app/add-spending.tsx` and reads the budget with `readBudgetParam`; S7.1 shows the child home with "I spent money"; S7.5 adds the badge; later stories may use `my_person()` wherever the signed-in person's name or role is shown.
- **Data flow impact:** one new read function; no table, column or grant change.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations and pgTAP files; `ci.yml`; `db-dev`; the update and store workflows; the repo checks; `@ohh/shared/ui`; `reference/september-2026/`; hosted Supabase, Vercel, EAS and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S6.1.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 10, the CI job links, the negative runs); Deviations from this DIP with reasons; Not tested (the screens on the tablet until the owner does §8 step 3, D-9; AC2 end to end until S6.3, B-1); the owner steps of §8; ends with the attribution line required by the session.

**Stop points.** After sending the review report; never merge without the owner's approving review and the reviewer's word; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 82
- **Reasoning:** the decisions the screens make are pure functions with unit tests, and the one database change is a small read function on the caller's own row, tested with pgTAP in CI. Held down by: AC2 depending on two later stories (B-1); the screens themselves being checked only by the owner on the tablet (D-9); the SQL first running in CI (no local database on the build machine); and the mockup's icons left out (D-4).
- **Top Risk Areas:** (1) `fullScreenModal` and `router.replace` behaving differently on Android and iPhone, so Back after a menu row lands somewhere unexpected; the owner's step 3(b) checks it, and the fallback is a plain push. (2) The EAS Update not reaching the tablet until the app is opened twice, which can look like "nothing changed". (3) A later story forgetting to mark its row ready; the row then stays "Coming soon", which is visible and harmless.
