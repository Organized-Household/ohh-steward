# DIP — S3.1 Email sign-in and password reset

| Field | Value |
|---|---|
| Story | S3.1 (Epic E3 Sign-in and sessions), Backlog Rev 2 |
| DIP ID | DIP-S3.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 80. Approved by the reviewer Dec 12, 17:24 UTC, with D-6 changed to sign out everywhere (reviewer's choice). No owner Blocking Questions. |
| Sources | BACKLOG.md S3.1 (and S3.2, S3.3, S4.2, S4.5 for scope edges); PIB Rev 3 O1, §6.6; PSDD Rev 3 FC-05, FC-31, E3; ATD Rev 2 C6, I2, I8, NFR-2, AA-7; DVP Rev 2 §2 row 12, TC-3.1-1 to TC-3.1-4, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S1.3 (environment settings), DIP-S2.1 (first-sign-in trigger), DIP-S2.4 (column grants on `people`); reviewer's decisions of Dec 12, 17:05 and 17:09 UTC (plain styling, reset page on the dev web app, owner steps, email on Home) |

## Blocking Questions / Decisions Required

No question for the owner. The decisions below follow the Backlog ACs and the reviewer's decisions of Dec 12; each is listed so the reviewer can change it before code is written. Three are deviations from the planning documents (D-9 styling without S1.4's tokens, D-10 owner web sign-in moved to S4.5, D-11 the E2E evidence waits on the Expo project), all accepted by the reviewer; D-6 is the reviewer's choice.

### D-1. Supabase Auth through supabase-js, nothing custom (AC1; ATD C6, I2)
The phone signs in with `auth.signInWithPassword` and asks for a reset with `auth.resetPasswordForEmail`; the web page uses `auth.setSession`, `auth.updateUser` and `auth.signOut`. No session, token or password handling of our own. New dependencies, pinned exactly: `@supabase/supabase-js` 2.120.0 in `apps/mobile` and `apps/web`, `expo-secure-store` 58.0.4 in `apps/mobile` (latest on Dec 12; `expo-secure-store` 58 has no value size limit, checked in its source). `@supabase/ssr` is not added; web sign-in is S4.5's (D-10).

### D-2. The session lives in the Keychain / Keystore, this device only (NFR-2; PIB §6.6)
`createClient` on the phone gets a storage adapter over `expo-secure-store` with `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so a backup restored on a new phone carries no session and the person signs in again. `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: false`, `flowType: 'pkce'`; token refresh runs only while the app is in front (`AppState`). Keys outside `[A-Za-z0-9._-]{1,128}` are refused (the store's key rule).

### D-3. The reset link opens a page on the web app of the same environment (AC3; reviewer, Dec 12 17:05)
The phone asks for the reset with a second client that keeps nothing and uses the implicit flow, so Supabase's default recovery email sends the person to `/reset-password` with the recovery session in the part after `#`. The page has no PKCE verifier to need, and no email template changes. Redirect by environment: development and preview → `https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/reset-password`; production → `https://ohh-steward.vercel.app/reset-password` (no production database until the first release). A branded template with `token_hash` can come with S1.5's sender.

### D-4. The reset page reads the link once and stores nothing
On load the page copies `location.hash`, clears it from the address bar with `history.replaceState`, and accepts it only if `type=recovery` and both tokens match `^[A-Za-z0-9._-]{10,4096}$`. `error_code=otp_expired` shows "expired or already used"; anything else shows "not valid", without calling the service. Its client has `persistSession: false`, `autoRefreshToken: false`, `detectSessionInUrl: false`. The page is rendered on each request (`force-dynamic`) so the settings come from the server, and carries `robots: noindex, nofollow`. A build without valid settings shows "This site is not configured."

### D-5. Messages never say whether an email has an account (AC2, AC3, AC4; Backlog S3.1 §7)
In `packages/shared/src/auth.ts`, used by both apps:
- sign-in: `invalid_credentials` and `user_not_found` → "The email or password is wrong."; `email_not_confirmed` → confirm first (DVP row 12 item 3; ATD AA-7; Supabase Auth checks the password first and returns it only after a right one, checked in its source on Dec 12); limit (HTTP 429, `over_request_rate_limit`, `over_email_send_rate_limit`) → "Too many tries. Wait a few minutes, then try again."; anything else → check your connection.
- reset request: success and every other 4xx → "If there is an account for that email, we have sent it a link to reset the password."; limit → too many tries; network or 5xx → could not send.
- new password: `weak_password`, `same_password`, limit, anything else → ask for a new link.
Emails are trimmed and lower-cased and must look like an address (≤ 254 characters). A password over 72 bytes (Auth's limit) is refused on the reset page and answered as "wrong" on sign-in without a call. The limit itself is Supabase Auth's (AC4: "as the service does"); the app adds none.

### D-6. After the new password is saved, every device is signed out (reviewer's choice, Dec 12 17:24)
`signOut({ scope: 'global' })`: the recovery session ends all of the person's sessions, on every device, and the page says "Your password is changed, and you are signed out on every device. Go back to the app and sign in." A reset is often done because someone else may know the password, which matters on a family money app with children; someone who forgot the password is usually not signed in anyway. If the sign-out call fails, the password stays changed and the same message shows. Negative run (f) guards this: the page signing out only itself fails a test.

### D-7. Screens and Home (AC1; reviewer, Dec 12 17:09)
Expo Router screens: `app/index.tsx` (the S1.3 settings check stays; then Home when a stored session exists, otherwise SignIn), `app/sign-in.tsx` (Email, Password, Sign in, Forgot password?), `app/forgot-password.tsx` (Email, Send reset link, Back to sign in), `app/home.tsx` (placeholder: "Signed in as" the session's email, and Sign out with `scope: 'local'`). The environment label from S1.3 shows on all four. A display name needs a "find my own person row" function, because `people.auth_user_id` has no client grant (DIP-S2.4); that function comes with the first story that shows the name.

### D-8. The first-sign-in time needs no new code (AC1; DIP-S2.1)
S2.1's trigger on `auth.users` copies `last_sign_in_at` into `people.first_signed_in_at` the first time, and Supabase Auth sets `last_sign_in_at` on each password sign-in. S2.1's pgTAP checks (set once, kept on the second sign-in) already cover it; S3.1 adds no SQL. The E2E step in §8 confirms it on dev.

### D-9. Plain React Native styling (deviation: Backlog S3.1 §4 depends on S1.4, §7 asks for its tokens; reviewer, Dec 12 17:05)
S1.4 is on hold for new mockups. The screens use React Native's own `Text`, `TextInput`, `Button` and `Link` with no colours, fonts or spacing of ours, and accessibility labels on every field. S1.4 restyles them with its tokens; NFR-8's contrast and touch-target checks (VC-9) are done then.

### D-10. Owner-only web sign-in moves to S4.5 (deviation: DVP row 12 item 4)
DVP row 12 lists "web sign-in for the owner only"; Backlog S3.1's ACs are about the phone, and S4.5's AC1 and AC2 are exactly that web sign-in. S3.1 builds only the web reset page; S4.5's DIP builds web sign-in with `@supabase/ssr`.

### D-11. E2E evidence waits on the Expo project (deviation: DVP VC-5, TC-3.1-1 to -4 "E2E on preview build")
The four test cases run here as unit tests over the same functions the screens call. The E2E half needs a development build, which needs the owner's Expo project (still open with S1.5), a test account in Supabase dev and the redirect allow-list (§8). Until then the PR records VC-5 as "waiting on owner steps", and the build runs the E2E steps and attaches screenshots in a follow-up PR when those exist. The web reset page can be checked on the dev preview after the merge.

### D-12. Not built here
Username and PIN (S3.2); idle timeout (S3.3); sign-up and invites (S4.2, S5.1); web sign-in (S4.5); social sign-in, 2FA, Face ID; a deep link from the reset page back into the app; an email template or sender (S1.5); the "find my own person row" function (D-7); any database change.

## 1. Overview

**Business intent.** Let adults and children with an email sign in on the phone and get back in when they forget the password, without ever telling anyone whether an email has an account (Backlog S3.1; PIB O1, §6.6).

**What this story delivers.**
- Shared sign-in rules and messages in `packages/shared` (D-5).
- On the phone: session storage in the Keychain / Keystore (D-2), the Supabase client, the SignIn, Forgot password and placeholder Home screens (D-7).
- On the web: the `/reset-password` page (D-3, D-4).

**Out of this story:** see D-12.

**Trust boundary.** The phone and the browser talk only to Supabase Auth over HTTPS with the publishable key; Auth checks the password, sends the email, rate-limits and issues sessions. The app holds the session only in the device's secure store, and the web page holds the recovery session only in memory.

## 2. Technical Specification

**Versions.** Added, pinned exactly: `@supabase/supabase-js` 2.120.0 (`apps/mobile`, `apps/web`), `expo-secure-store` 58.0.4 (`apps/mobile`). No tool or other package version changes.

**Files.**
1. `packages/shared/src/auth.ts` (new) and `auth.test.ts`: `RESET_PASSWORD_PATH`, `resetRedirectUrl(appEnv)`, `AUTH_MESSAGES`, `normalizeEmail`, `passwordTooLong`, `signInMessage`, `resetRequestMessage`, `newPasswordMessage`, `parseRecoveryFragment`, `checkNewPassword`; `index.ts` exports it.
2. `apps/mobile/lib/secure-storage.ts` (new): `createSecureStorage(store, keychainAccessible)` over an injected store (D-2).
3. `apps/mobile/lib/supabase.ts` (new): `supabaseFor(config)` (one client, D-2) and `resetClientFor(config)` (D-3).
4. `apps/mobile/lib/auth-actions.ts` (new) and `auth-actions.test.ts`: `signInWithEmail(client, email, password)` and `requestPasswordReset(client, email, redirectTo)` over an injected auth client, plus the storage tests.
5. `apps/mobile/lib/session.tsx` (new): `AuthProvider` and `useAuth()` (settings, client, session state from `getSession` and `onAuthStateChange`).
6. `apps/mobile/app/_layout.tsx` (wrap in `AuthProvider`), `app/index.tsx` (settings check, then redirect), new `app/sign-in.tsx`, `app/forgot-password.tsx`, `app/home.tsx`; `components/EnvironmentLabel.tsx` comment only.
7. `apps/web/app/reset-password/page.tsx`, `ResetPasswordForm.tsx` (client component), `reset-flow.ts` and `reset-flow.test.ts` (`openRecoveryLink`, `changePassword` over an injected auth client).

**No database change**, so no migration, no generated types change and no `db-dev` run.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**


3. **Do NOT implement:**
   - Anything in D-12.
   - A message, status or timing that tells an existing email from an unknown one (D-5).
   - Our own password check, lockout, token parsing beyond D-4's shape check, or session store; storing a session or token anywhere but `expo-secure-store` on the phone and memory on the web page.
   - Logging an email, password, token or the link's fragment, in the app or in tests.
   - Any change to Supabase, Vercel, EAS or GitHub settings or secrets (the owner's, §8); any SQL or migration; any change to earlier DIPs' files beyond the four listed in §2 item 6; any change to `ci.yml`, `db-dev`, `reference/september-2026/` or the repo checks.
   - A skipped, optional or `todo` test; real people's emails in code or tests (invented names at `example.invalid`).

4. **Pre-checks.** This DIP approved; no other pull request open (one at a time); `origin/dev` at or after b9fdf97.
5. Branch `feature/S3.1-email-sign-in` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S3.1.md` ("S3.1: Add DIP").
6. Tests first ("S3.1: Sign-in and reset tests"): `packages/shared/src/auth.test.ts`, `apps/mobile/lib/auth-actions.test.ts`, `apps/web/app/reset-password/reset-flow.test.ts`. They fail until the code exists.
7. Dependencies ("S3.1: Add Supabase client and secure store"): `pnpm add --save-exact` as in §2; lockfile committed.
8. Code ("S3.1: Email sign-in, reset request and reset page"): §2 items 1 to 7.
9. Local runs before pushing: `pnpm run ci`. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) the reset message differs for an unknown email; (b) sign-in tells an unknown email from a wrong password; (c) the service limit not mapped to "try again later"; (d) a non-recovery link accepted; (e) session storage not limited to this device; (f) the page signs out only itself, not every device; (g) the reset page indexable; (h) the email sent untrimmed. Checked on the build machine while writing this DIP (17:21 UTC): each one failed exactly one test (shared 41, mobile 15, web 14 tests otherwise passing), and `pnpm run ci` passed with the code.
10. Push and open the pull request into `dev`. Confirm every required check is green and the Vercel build of the branch, if any, succeeded.
11. Send the review report (the diff without the lockfile, the AC mapping, test results, the owner steps of §8) to the reviewer. **Stop.**
12. After the owner's approving review on the head commit and with the required checks green, merge with a merge commit. Then check the reset page on the dev preview with no link and with an invalid one (it should say "not valid"), and report.

## 4. Code Requirements

**Business logic:** D-1 to D-8. Sign-in success is whatever Supabase Auth returns; the app decides only which message to show.

**Data transformations:** emails trimmed and lower-cased; the recovery fragment read into two tokens or a closed set of failures (D-4).

**Validation rules:** email shape and length; password present and ≤ 72 bytes; the two new-password entries equal; recovery tokens' shape and `type=recovery`. Supabase Auth applies its own password policy and limits server-side.

**Error handling:** every Auth error maps to one of `AUTH_MESSAGES` (D-5); a thrown call (no network) maps to the "check your connection" message; no error text, code or stack reaches the screen.

**Edge cases:** an unknown email; a right email with a wrong password; an unconfirmed email; spaces and capitals in the email; a password with spaces; a 73-byte password; the service limit; no network; an expired, used or forged link; a link of another type; the same password again; a weak password; opening the app with a stored session; opening it on a build without settings.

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

- **Obligation 1 (Injection):** no SQL, shell or path built from input; supabase-js sends JSON over HTTPS.
- **Obligation 2 (Input validation):** emails, passwords and the recovery fragment are checked before any call (D-4, D-5); Supabase Auth validates again on its side, which is the real boundary.
- **Obligation 3 (Output encoding):** only fixed messages and the session's email are shown, through React's escaping; no HTML is built.
- **Obligation 4 (Secrets):** only the publishable key, from S1.3's environment settings; no key, token or password in code, tests or fixtures.
- **Obligation 5 (Logs):** no logging added; tests use invented `example.invalid` emails and fake tokens.
- **Obligation 6 (Authentication, fail closed):** Supabase Auth's primitives only; any error or exception leaves the person signed out with a message; a link that is not a valid recovery link is refused without a call.
- **Obligation 7 (Least privilege):** the publishable key only; the phone keeps its session readable only while the device is unlocked, on this device; the reset page keeps nothing.
- **Obligation 8 (Cryptography):** none written; HTTPS to Supabase with normal certificate checks.
- **Obligation 9 (Parsing):** the fragment is parsed with `URLSearchParams` into strings checked against a pattern; nothing is deserialized.
- **Obligation 10 (Errors):** fixed messages only (D-5).
- **Obligation 11 (Dependencies):** the two named in §2, pinned.
- **Obligation 12 (Concurrency):** double taps are ignored while a call runs; Supabase Auth owns its rate limits.

## 5. API Contract

No route of ours. Calls to Supabase Auth: `POST /auth/v1/token?grant_type=password` (sign-in), `POST /auth/v1/recover` with `redirect_to` (reset request), `PUT /auth/v1/user` (new password), `POST /auth/v1/logout?scope=global` (reset page) and `?scope=local` (Home's Sign out). New web page: `GET /reset-password`, no query parameters; reads the fragment in the browser.

## 6. Acceptance Criteria

From Backlog S3.1, each mapped to its DVP test case. All tests use invented emails. The files below were run on the build machine while writing this DIP: shared 41, mobile 15, web 14 tests, all passing.

1. **AC1 (TC-3.1-1, unit; E2E per D-11).** A right email and password reach Home: `signInWithEmail` calls the service with the trimmed, lower-cased email and the password as typed and returns success; Home shows when a session exists. The first-sign-in time: S2.1's pgTAP checks (D-8).
2. **AC2 (TC-3.1-2, unit, negative).** `invalid_credentials` and `user_not_found` both give "The email or password is wrong."; an invalid email, an empty password or one over 72 bytes is answered without a call.
3. **AC3 (TC-3.1-3, unit).** The reset request asks for the link to open the environment's `/reset-password`, and success and "no such user" show the same message; the page accepts only a recovery link, saves a new password entered twice, signs out on every device (D-6) and says so; expired, forged and other-type links get their own message without a call.
4. **AC4 (TC-3.1-4, unit, negative).** A 429 or a limit code on sign-in, reset request or new password shows "Too many tries. Wait a few minutes, then try again."
5. **Security (unit).** Session storage passes `WHEN_UNLOCKED_THIS_DEVICE_ONLY` on every read, write and delete and refuses bad keys; the reset page is `noindex, nofollow` and rendered per request.

## 7. Non-Functional Requirements

- **Performance:** two light screens and one page; no extra network call beyond Auth's.
- **Reliability:** no network gives a plain message and leaves the person where they were.
- **Accessibility:** every field has a label; messages are announced (`accessibilityLiveRegion`, `role="alert"` / `status`). Contrast and touch targets are S1.4's (D-9).
- **Data:** invented emails only.

### Security

- **ASVS Level 2 chapters in scope:** V2 Authentication (V2.1 password rules as Auth enforces them, V2.2 general authenticator security, V2.5 credential recovery), V3 Session management (V3.1, V3.3 logout, V3.5 token storage), V7 Error handling (V7.4), V8 Data protection (V8.2 client-side data).
- **Trust boundaries crossed:** phone → Supabase Auth; browser → Supabase Auth.
- **Sensitive data handled:** emails, passwords (typed, never kept), session and recovery tokens.
- **Weaknesses this story must not introduce:** CWE-204 / CWE-203 telling an account exists by message; CWE-922 a session in plain storage; CWE-598 tokens left in the address bar or history; CWE-532 credentials in logs; CWE-640 a reset that works without the emailed link.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S3.1-email-sign-in`
- **Deploy:** merging into `dev` lets Vercel build the dev web app with the new page. The phone app reaches devices only through an EAS build (owner step). No database change.
- **Owner steps (Supabase dev dashboard, Authentication):**
  1. URL Configuration: add `https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/reset-password` to the redirect allow-list. Without it, the email link goes to the Site URL instead.
  2. Email sender: until the S1.5 answer, Supabase's built-in sender delivers only to members of the Supabase organization and only a few emails an hour, so reset tests use those members' own addresses.
  3. For the E2E steps: a test user (Authentication, Add user) with one of those addresses, and the Expo project for a development build (open with S1.5).
  4. Approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review with the required checks green (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** revert the merge in a new pull request.

## 9. Observability

- Sign-in, reset and limit events are in Supabase Auth's logs; email delivery in its email logs (ATD I8).
- The app logs nothing about sign-in.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `packages/shared/src/` (new `auth.ts`), `apps/mobile/app/`, `apps/mobile/lib/`, `apps/web/app/reset-password/`, both apps' `package.json`, `pnpm-lock.yaml`.
- **Expected integration behavior:** S3.2 adds username and PIN on the same SignIn screen and `AuthProvider`; S3.3 adds the idle timer to `AuthProvider`; S4.5 adds web sign-in; S1.4 restyles the screens; later screens read the session from `useAuth()`.
- **Data flow impact:** none in the database; the phone stores one session in its secure store.
- **Dependencies to add:** §2's two.
- **Constraints (must NOT be altered):** migrations and pgTAP files; `ci.yml`; `db-dev`; the repo checks; `reference/september-2026/`; hosted Supabase, Vercel, EAS and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S3.1.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 9, the CI job links, the negative runs); Deviations from this DIP with reasons; Not tested (E2E on a phone build until the owner steps exist, D-11; real email delivery); the owner steps of §8; ends with the attribution line required by the session.

**Stop points.** After sending the review report; never merge without the owner's approving review; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 80
- **Reasoning:** all the code already ran on the build machine with `pnpm run ci` passing, and eight broken versions were each caught by a test. Held down by: no phone or real email in this story's checks (D-11); three deviations from the planning documents (D-9, D-10, D-11), accepted by the reviewer; and the reset depending on an owner setting (the redirect allow-list).
- **Top Risk Areas:** (1) The redirect allow-list not set: the email link opens the Site URL and the reset cannot finish; it shows on the first real reset, not in CI. (2) Supabase's built-in sender limits: reset emails stop after a few an hour until S1.5. (3) Supabase changing an error code: the message falls back to the generic one, never to one that tells an account exists.
