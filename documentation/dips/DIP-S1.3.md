# DIP — S1.3 Hosting environments for web and mobile

| Field | Value |
|---|---|
| Story | S1.3 (Epic E1 Foundation and design system), Backlog Rev 2 |
| DIP ID | DIP-S1.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L3 Approved (reviewer, Dec 12, 2026, 03:17 UTC). BQ-1 and BQ-2 answered by the owner on Dec 12 (option A each). Execution Readiness Validator: PASS (Dec 12, ~03:20 UTC). Frozen. |
| Sources | BACKLOG.md S1.3; PIB Rev 3 O1, O7, C7, D4; PSDD Rev 3 FC-35, E1; ATD Rev 2 §1.1, §1.2 (C1, C2, C10), §7, §8, NFR-3, DD-10, TR-5, AA-4, AA-5; DVP Rev 2 §1.2, §1.5, §2 row 2, TC-1.3-1 to TC-1.3-4, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §3, §5; DIP-S1.1 (merged into `dev` at `b014dd5`); Vercel deployment `dpl_3fg9t3bE8WjGZNwp2cHjiJZhtW46` (dev, READY, Dec 12) |

## Blocking Questions / Decisions Required

### BQ-1. There is no Steward prod database for AC2 to point at — RESOLVED: option A (owner, Dec 12, 2026, 03:08 UTC)

AC2 says the production site talks to Supabase prod only, and DD-10 sends the EAS `production` profile to prod. On Dec 11 the owner decided not to resume `epyrsgsmvorxewmuuexr` (paused, at the free-project limit) and to go on "without a steward prod"; a new prod project is needed before the first release (REL-1). So the prod side of this story cannot be configured or proved now.

- **Option A (recommended):** build everything now. Production names are defined, but their values stay empty until the new prod project exists. The code refuses to start a production build or serve production health with the dev database (fail closed), so the production site can never quietly use dev. AC1, AC3 (development profile and the production profile's guard) and AC4 are proved in this story; AC2 is proved at the first release, when the owner adds the new prod values and the preview check below runs against production. The expected prod project reference is added to `packages/shared` in that release's pull request. The project reference `epyrsgsmvorxewmuuexr` named in AC2 is replaced by the new project's reference.
- **Option B:** create or resume a Steward prod project now so AC2 can be proved in this story. That is the owner's account step and may cost money or require pausing another project.

**Owner's answer (verbatim, Dec 12, 2026, 03:08 UTC):** "I don’t mind not having a prod db. I don’t usually deploy to prod until close to the end anyway." Option A applies: AC2 is proved at the first release.

### BQ-2. Preview access (ATD AA-5, TR-5) — RESOLVED: option A (owner, Dec 12, 2026, 03:16 UTC)

The Vercel project has Vercel Authentication on with the scope "all deployments except custom domains", so both https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app and https://ohh-steward.vercel.app answer anyone not signed in to the owner's Vercel team with a login page. That blocks the automated check of AC1 and AC4 below, and later blocks dev phone builds from calling server routes (S3.x).

- **Option A (recommended):** the owner turns off Vercel Authentication (Vercel → Project → Settings → Deployment Protection). This opens both the dev preview and the production address https://ohh-steward.vercel.app, because the current scope covers every deployment without a custom domain. The production site is meant to be public anyway (marketing, pricing, registration, PIB O7), and only `dev` and `main` build (the project's Ignored Build Step). The preview holds no secrets and only invented test data; server routes check the caller's token themselves (NFR-1). No bypass secret exists anywhere.
- **Option B:** keep protection on and use Vercel's "Protection Bypass for Automation". The owner generates the bypass secret in Vercel, stores it as a GitHub environment secret for the check below, and later as an EAS environment value for development and preview phone builds. Downside: that value is embedded in dev phone builds and must be rotated if a build leaks.
- **Option C:** keep protection on and check AC1 and AC4 by hand in the owner's browser. The automated preview check is left out; dev phone builds cannot call server routes until this is revisited.

**Owner's answer (verbatim, Dec 12, 2026, 03:16 UTC), after the plain explanation that both addresses would open to anyone with the link:** "Turn it off". Option A applies. The owner changes the setting himself (owner setup 2); Claude does not change Vercel settings.

### Decision recorded (not blocking): where the environment label shows

AC3 says the app shows its environment on the sign-in screen for non-production builds. There is no sign-in screen yet (S3.1). This story adds the label as a shared component and shows it on the app's first screen; S3.1's DIP places it on the sign-in screen. If the owner prefers otherwise, it becomes a Blocking Question.

### Owner setup (Execution Manifest §3, DVP §1.5)

These are the owner's steps. No value passes through Claude.

1. **Vercel, Preview environment:** add `NEXT_PUBLIC_SUPABASE_URL` = `https://poqvothxwmjbtitqtbgh.supabase.co` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the dev project's publishable key (Supabase → Project Settings → API Keys). Leave Production empty until the new prod project exists (BQ-1).
2. **Vercel:** turn off Vercel Authentication (Project → Settings → Deployment Protection), per BQ-2 option A.
3. **Expo:** use the owner's existing Expo account (the one used for FlockPulse; the owner confirmed on Dec 12 that he still has it) and create a new EAS project named `ohh-steward` under it, and tell Claude the account name and the project ID (neither is secret). In EAS → Environment variables, add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` with the dev values for the `development` and `preview` environments. Leave `production` empty until the new prod project exists.

## 1. Overview

**Business intent.** The owner wants every merge into `dev` to show up on the preview site and every release to `main` on the production site, each with its own database, and phone builds that say which environment they are in, so testing can happen safely before anything goes live (Backlog S1.3; PIB O1, O7, C7; PSDD FC-35; ATD DD-10).

**What this story delivers.**
- One shared environment module in `packages/shared` that turns a Supabase URL and key into a checked configuration: it reads the project reference, refuses a secret key, refuses the dev database for production and anything but the dev database for preview and development.
- Web: environment reading in `apps/web`, a `GET /api/health` route that reports the environment, the Supabase project reference and the commit it was built from, and nothing else.
- Mobile: EAS build profiles `development`, `preview` and `production` (DD-10), the environment read at build time, and a visible environment label for non-production builds.
- CI: a check that runs after every successful Vercel deployment of `dev` (and later `main`) and proves the deployed build is the merged commit, uses the right Supabase project, and exposes no secret key in its page or scripts; and a check that the development and production phone bundles each carry only their own Supabase project.

**Out of this story:** Supabase clients and sign-in (S3.x); server-only keys, Stripe values, store links and the phone's API base URL (each added by the story that first uses it); custom domains (D4 resolved with Vercel addresses); real EAS builds, test tracks and store accounts (S1.5, S9.2); waking or creating prod (owner, BQ-1).

**Trust boundary.** Untrusted inputs: (a) environment values typed by a person into Vercel and EAS, which may be wrong or may be a secret pasted in the wrong field; (b) the deployment event and URL that Vercel sends to GitHub; (c) responses from the deployed site read by the CI check.

## 2. Technical Specification

**Versions.** No version changes to existing packages. Added: `expo-dev-client` in `apps/mobile`, pinned to 58.0.22 (Expo SDK 58.1.2 lists `~58.0.22` in `bundledNativeModules.json`, checked Dec 12; latest patch in that range at implementation, pinned exactly) (the S1.1 method, because `expo install` is blocked in the build environment), recorded in the pull request. `eas.json` declares `"cli": { "version": ">= 28.3.0", "appVersionSource": "remote" }` (eas-cli 28.3.0 is current on npm, Dec 12, 2026). No other new dependency. If either cannot be used, stop and report it as a Blocking Question.

**Environment names (ATD §8, NFR-3).** Only the public values the ACs need are defined in this story.

| Name | Where | Value |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel Preview, Production | `https://<project ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel Preview, Production | the project's publishable (public) key |
| `EXPO_PUBLIC_SUPABASE_URL` | EAS environments development, preview, production | as above |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | EAS environments development, preview, production | as above |
| `EXPO_PUBLIC_APP_ENV` | `eas.json` build profile `env` (committed, not secret) | `development`, `preview` or `production` |
| `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA` | set by Vercel | read only |

**`packages/shared/src/env.ts`** (exported from the package index):
- `SUPABASE_DEV_REF = 'poqvothxwmjbtitqtbgh'`. (A `SUPABASE_PROD_REF` constant is added in the first release's pull request, BQ-1 option A.)
- `type AppEnv = 'development' | 'preview' | 'production'`.
- `supabaseRefFromUrl(url: string): string` — accepts only `https://<ref>.supabase.co` with an optional trailing slash, where `<ref>` is 20 lowercase letters or digits; parsed with the `URL` class, protocol and host compared exactly, no path, query, port or credentials allowed; otherwise throws `EnvError('invalid_supabase_url')`.
- `assertPublicKey(key: string): void` — throws `EnvError('missing_key')` if empty; `EnvError('secret_key')` if it starts with `sb_secret_`, or if it is a JWT whose payload (base64url-decoded, parsed with `JSON.parse` inside `try`) has `role` other than `anon`. The error never includes the key.
- `resolveConfig({ appEnv, supabaseUrl, publishableKey }): { appEnv, supabaseRef, supabaseUrl, publishableKey }` — runs both checks, then: `development` and `preview` must use `SUPABASE_DEV_REF`, else `EnvError('wrong_project')`; `production` must not use `SUPABASE_DEV_REF`, else `EnvError('wrong_project')`.
- `showEnvironmentLabel(appEnv): boolean` — `true` unless `production`.
- `environmentLabel(appEnv): string` — `"Development · dev database"`, `"Preview · dev database"`; production has none.
- `EnvError` carries only a fixed `code`.

**`apps/web/lib/env.ts`:** `webAppEnv()` maps `VERCEL_ENV` (`production` → `production`, `preview` → `preview`, unset or anything else → `development`); `webConfig()` calls `resolveConfig` with `process.env.NEXT_PUBLIC_SUPABASE_URL` and `process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (each read by its full literal name so Next.js can inline it).

**`apps/web/app/api/health/route.ts`:** `export const dynamic = 'force-dynamic'`; `GET` only. Success: `200` with `{ "environment": <appEnv>, "supabaseRef": <ref>, "commit": <VERCEL_GIT_COMMIT_SHA or "local"> }`. On any `EnvError`: `503` with `{ "environment": <appEnv>, "error": <code>, "commit": … }`. Never returns the URL or the key. Header `Cache-Control: no-store`. No other methods (Next.js answers `405`).

**`turbo.json`:** `build.env` lists the four `NEXT_PUBLIC_…`/`EXPO_PUBLIC_…` Supabase names and `EXPO_PUBLIC_APP_ENV`, so they enter the build cache key.

**`apps/mobile/eas.json`:**
```
{
  "cli": { "version": ">= 28.3.0", "appVersionSource": "remote" },
  "build": {
    "development": { "developmentClient": true, "distribution": "internal", "environment": "development", "env": { "EXPO_PUBLIC_APP_ENV": "development" } },
    "preview": { "distribution": "internal", "environment": "preview", "env": { "EXPO_PUBLIC_APP_ENV": "preview" } },
    "production": { "environment": "production", "autoIncrement": true, "env": { "EXPO_PUBLIC_APP_ENV": "production" } }
  }
}
```
**`apps/mobile/app.json`:** add `"owner": "<Expo account>"` and `"extra": { "eas": { "projectId": "<EAS project ID>" } }` once the owner gives them (owner setup 3); until then the pull request leaves both out and says so.

**`apps/mobile/lib/environment.ts`:** reads `process.env.EXPO_PUBLIC_APP_ENV`, `process.env.EXPO_PUBLIC_SUPABASE_URL`, `process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` by literal name (Expo inlines them at build time); an unknown or missing app env counts as `production` for the label (no label shown) but still must pass `resolveConfig`. Exports `mobileConfig()` returning the config or the `EnvError` code.

**`apps/mobile/components/EnvironmentLabel.tsx`:** renders `environmentLabel(appEnv)` as text with `accessibilityRole="text"` when `showEnvironmentLabel` is true; renders nothing for production. **`app/index.tsx`:** shows the label; if `mobileConfig()` failed, shows "This build is not configured" and the error code instead of the app content (no Supabase client is created in this story).

**`.github/workflows/preview-check.yml`:**
- Trigger: `deployment_status` only. `permissions: contents: read`. No `secrets.` reference under BQ-2 option A.
- Job `check` runs only if `github.event.deployment_status.state == 'success'`.
- Step 1 validates inputs: `github.event.deployment.environment` must be `Preview` or `Production`; the expected base URL is chosen from that, never taken from the event: Preview → `https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app`, Production → `https://ohh-steward.vercel.app`. The deployment SHA must match `^[0-9a-f]{40}$`. Event values reach the shell only through `env:`, never `${{ }}` inside `run:`.
- Step 2 (AC1/AC2): `curl --fail --silent --proto '=https'` `<base>/api/health`, retried up to 10 times 15 seconds apart until `commit` equals the deployment SHA (alias update lag); then asserts `environment` is `preview` with `supabaseRef == poqvothxwmjbtitqtbgh` for Preview, or `production` with a `supabaseRef` other than the dev reference for Production. A `503` or a mismatch fails the job with the returned code and the expected value.
- Step 3 (AC4): fetches `<base>/`, extracts every same-origin `/_next/static/…` script URL from the HTML (only paths matching `^/_next/static/[A-Za-z0-9/._-]+\.js$`), fetches each, and fails if the HTML, the scripts or the health response contain `sb_secret_`, `service_role`, `SUPABASE_SERVICE_ROLE` or `SUPABASE_SECRET`. Matches are reported by file path and pattern name, never by surrounding text.
- Runs from the workflow file at the deployed commit (GitHub uses the deployment's SHA for `deployment_status`), so it exists for `dev` from this story's merge on and for `main` from the first release on.

**`tooling/mobile-profiles/check.mjs`** (root script `check:mobile-profiles`, added to `ci` before the secret scans): for profiles `development` and `production`, runs `pnpm --filter @ohh/mobile exec expo export --platform android --output-dir <tmp>/<profile>` with `EXPO_PUBLIC_APP_ENV` from `eas.json` and test values: development → `https://poqvothxwmjbtitqtbgh.supabase.co` with key `sb_publishable_ci_dev`; production → `https://aaaaaaaaaaaaaaaaaaaa.supabase.co` with key `sb_publishable_ci_prod` (an invented reference). Asserts each bundle contains its own URL and app env and not the other profile's URL. Spawns with argument arrays; temp directories removed afterwards. These are not secrets (invented keys; the dev URL is public by design).

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Production releases without the owner's approval; any merge into `main`.
   - Secret values in the repository, CI logs, `eas.json` or `app.json`.
   - Custom domains (D4 resolved with the Vercel addresses).
   - Changing Vercel, EAS or GitHub settings or environment values (owner's), including deployment protection.
   - Creating Supabase clients, sign-in, server-only keys, Stripe values, store links or the phone's API base URL.
   - Running a real EAS build or submit, or creating the Expo account or project.
   - Waking, creating or changing any Supabase project.
   - Editing `reference/september-2026/` or S1.2's files.

4. **Pre-checks.** `dev` contains `b014dd5`; `CI / checks` passed on it; this DIP approved (BQ-1 and BQ-2 answered). If not, stop.
5. Branch `feature/S1.3-hosting-environments` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S1.3.md` ("S1.3: Add DIP").
6. Write the tests first and watch them fail:
   - `packages/shared/src/env.test.ts`: valid dev URL gives `poqvothxwmjbtitqtbgh`; `http://`, another host, a path, a port, credentials, an uppercase or 19-character ref each throw `invalid_supabase_url`; empty key throws `missing_key`; `sb_secret_x` and a JWT with role `service_role` throw `secret_key` and the message does not contain the key; a JWT with role `anon` and `sb_publishable_x` pass; `preview` or `development` with a non-dev ref throw `wrong_project`; `production` with the dev ref throws `wrong_project`; `showEnvironmentLabel` is false only for production.
   - `apps/web/app/api/health/route.test.ts`: with dev values and `VERCEL_ENV=preview` returns 200 and the three fields, and the body does not contain the key or the URL; with a secret key returns 503 `secret_key`; with no values returns 503 `invalid_supabase_url`; `Cache-Control` is `no-store`.
   - `apps/mobile/lib/environment.test.ts`: the label text for development and preview, none for production; a misconfigured build returns the error code.
   - `tooling/repo-checks/hosting.test.ts`: `eas.json` has exactly the three profiles, each `environment` equal to its name and `EXPO_PUBLIC_APP_ENV` equal to its name, and no value that looks like a key or URL; `preview-check.yml` triggers only on `deployment_status`, has only `contents: read`, contains both fixed base URLs, uses no `${{ github.event` inside a `run:` block, and (option A) contains no `secrets.`; `turbo.json` `build.env` lists the five names.
7. Implement §2 until the tests pass: `packages/shared/src/env.ts`, `apps/web/lib/env.ts`, the health route, `turbo.json`, `eas.json`, `expo-dev-client`, `apps/mobile/lib/environment.ts`, `EnvironmentLabel.tsx`, `app/index.tsx`, `preview-check.yml`, `tooling/mobile-profiles/check.mjs` and the `check:mobile-profiles` script.
8. Add `.env.example` files to `apps/web` and `apps/mobile` listing the names with empty values and a comment that values live in Vercel and EAS. Add a "Hosting environments" section to the README: which branch builds where, which Supabase project each uses, where values are entered, and the BQ-2 choice.
9. Negative runs, each reverted before commit, outputs recorded for the pull request: (a) health route with a `service_role` JWT as the key → 503 `secret_key`; (b) mobile profile check with the production profile pointed at the dev URL → `resolveConfig` refuses at export and the check fails; (c) `preview-check.yml` step 3 run locally against a saved page containing `sb_secret_` → fails naming the pattern.
10. Run `pnpm run ci` locally. Push, open the pull request into `dev` (description in §10). **Stop.**
11. After the owner's approving review, merge. Then confirm on GitHub: the Vercel deployment of the merge commit succeeded and `preview-check` passed with `environment: preview`, `supabaseRef: poqvothxwmjbtitqtbgh` and the merge commit's SHA, and found no secret pattern. If owner setup 1 or BQ-2 is not done yet, the check fails safely (503 or login page); report that instead.

## 4. Code Requirements

**Business logic:** none for users. Configuration checks only.

**Data transformations:** URL string → project reference; environment name → label.

**Validation rules:** as in `env.ts` above; every rule rejects by default.

**Error handling:** misconfiguration never falls back to another project; the web health route answers 503 with a fixed code; the phone shows a "not configured" screen with the code; nothing logs a URL or key.

**Edge cases:** trailing slash on the URL; keys with surrounding spaces (rejected, not trimmed: a pasted value with spaces is a setup error to fix); `VERCEL_ENV` unset in local builds; Vercel alias still pointing at the previous build (retry until the SHA matches); a deployment of a branch other than `dev` or `main` (cannot happen with the current Ignored Build Step; if it does, its `environment` is `Preview` and the check compares the fixed dev alias's SHA, so it fails rather than passes wrongly).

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

- **Obligation 1 (Injection):** no SQL. The CI scripts pass every value to `curl`, `pnpm` and `expo` as argument arrays or through `env:`; GitHub event fields never appear inside `${{ }}` in a `run:` block (script injection, CWE-78). The script URLs fetched in step 3 are only same-origin paths matching a fixed pattern.
- **Obligation 2 (Input validation):** environment values typed into Vercel and EAS are validated by `supabaseRefFromUrl` and `assertPublicKey` with closed rules; the deployment event's environment must be one of two values and its SHA must be 40 hex characters; the check's base URL comes from a fixed list, never from the event.
- **Obligation 4 (Secrets):** this story stores no secret. Public values (dev URL, publishable keys) are entered by the owner in Vercel and EAS, not committed. The guard refuses a secret key placed in a public field, and the preview check proves none reaches the browser. Test keys are invented.
- **Obligation 5 (Logs):** the health route and checks report codes, project references and file paths, never keys or page text around a match.
- **Obligation 6 (fail closed):** any configuration error stops the web route (503) and the phone (not-configured screen); production can never use the dev database; the CI check fails on login pages, 503s and SHA mismatches.
- **Obligation 7 (Least privilege):** `preview-check.yml` has `contents: read` and, under BQ-2 option A, no secrets; only public keys reach clients (NFR-3).
- **Obligation 8 (TLS):** `curl --proto '=https'`, no `-k`; Supabase URLs must be `https`.
- **Obligation 9 (Parsing):** the JWT payload is parsed only to read `role`, inside `try`, never trusted beyond that; the health JSON in CI is parsed with `jq` and compared field by field.
- **Obligation 10 (Errors):** the health route returns fixed codes only; no stack traces.
- **Obligation 11 (Dependencies):** only `expo-dev-client` at the SDK's listed version, pinned exactly.
- Obligations 3 and 12: the label renders as plain React text; no shared state.

## 5. API Contract

`GET /api/health` (new, public, no authentication; returns no user data).

| Case | Status | Body |
|---|---|---|
| Configured | 200 | `{ "environment": "preview" \| "production" \| "development", "supabaseRef": "<20-char ref>", "commit": "<40-hex sha>" \| "local" }` |
| Misconfigured | 503 | `{ "environment": …, "error": "invalid_supabase_url" \| "missing_key" \| "secret_key" \| "wrong_project", "commit": … }` |

Headers: `Cache-Control: no-store`, `Content-Type: application/json`. Other methods: 405.

## 6. Acceptance Criteria

From Backlog S1.3, each mapped to its DVP test case.

1. **AC1 (TC-1.3-1, CI pipeline run).** Given a merge into dev, when Vercel builds, then https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app serves the build and talks to Supabase dev only. Verified by: `preview-check` on the merge commit (commit matches, `environment: preview`, `supabaseRef: poqvothxwmjbtitqtbgh`); `env.test.ts` (preview refuses any other project).
2. **AC2 (TC-1.3-2, CI pipeline run).** Given a merge into main, when Vercel builds, then https://ohh-steward.vercel.app serves the build and talks to Supabase prod only. Verified by: `env.test.ts` (production refuses the dev project) in this story; `preview-check` on the first release's merge into `main` (BQ-1 option A).
3. **AC3 (TC-1.3-3, CI pipeline run).** Given the Expo/EAS project, when a development or production build is made, then each profile reads its own Supabase project from environment settings, and the app shows which environment it is in on the sign-in screen for non-production builds only. Verified by: `check:mobile-profiles` in CI (each bundle carries only its own project), `hosting.test.ts` (profiles and environments), `environment.test.ts` (label for development and preview, none for production). Sign-in screen placement per the recorded decision.
4. **AC4 (TC-1.3-4, CI pipeline run).** Given a preview build, when the page is opened, then no secret key appears in the page source or network responses; only the public (anon) key is used on the client. Verified by: `preview-check` step 3; `scan:build` over `.next` (S1.1); `assertPublicKey` refusing a secret key at build and request time.
5. **Negative security criterion (Secure Coding Baseline, obligations 2, 4, 6).** A secret key placed in a public field is refused (health 503 `secret_key`, phone "not configured"); the production configuration refuses the dev database; the preview check fails on a secret pattern, a login page, a 503 or a commit mismatch, and takes its URL from a fixed list, not from the event. Verified by tests in step 6 and negative runs in step 9.

## 7. Non-Functional Requirements

- **Performance:** `/api/health` answers in under 200 ms on Vercel; `check:mobile-profiles` adds under 4 minutes to CI; `preview-check` finishes in under 5 minutes (timeout 10).
- **Reliability:** the preview check retries for alias lag and compares the exact commit; configuration checks are pure functions.
- **Maintainability:** one environment module shared by web and phone; names listed once in `.env.example` files and the README.
- **Accessibility:** the environment label is real text, readable by screen readers.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.14 configuration), V5 Validation (V5.1 input validation of configuration and event data), V6.4 secret management, V7 error handling and logging, V14 Configuration (V14.1 build pipeline, V14.3 no unintended information disclosure).
- **Trust boundaries crossed:** (1) Vercel and EAS settings → build and runtime configuration; (2) Vercel deployment event → GitHub Actions; (3) deployed site responses → CI check.
- **Sensitive data handled:** none; publishable keys are public by design and are never logged by this story's code.
- **Weaknesses this story must not introduce:** CWE-200 and CWE-540 exposure of a secret key in client code or page source; CWE-798 hard-coded credentials; CWE-78 script injection from event data into workflow shell steps; CWE-20 improper validation of configuration; CWE-209 error messages exposing configuration; CWE-295 disabled certificate validation.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S1.3-hosting-environments`
- **Deploy:** merging into `dev` triggers the Vercel preview build of `dev`; `preview-check` runs on its success. No merge into `main`. No EAS build.
- **Owner steps:** owner setup 1 to 3; approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** revert the pull request through a new pull request; Vercel can redeploy the previous dev build. No data involved.

## 9. Observability

- `/api/health` on each environment shows environment, Supabase project and commit.
- The `preview-check` run on each deployment is the record for AC1, AC2 and AC4.
- The CI log of `check:mobile-profiles` is the record for AC3.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `packages/shared` (new `env.ts`), `apps/web` (`lib/env.ts`, `app/api/health/route.ts`, `.env.example`), `apps/mobile` (`eas.json`, `app.json`, `lib/environment.ts`, `components/EnvironmentLabel.tsx`, `app/index.tsx`, `.env.example`, `expo-dev-client`), `turbo.json` (`build.env`), root `package.json` (`check:mobile-profiles`, added to `ci`), `.github/workflows/preview-check.yml`, `tooling/` (`mobile-profiles/check.mjs`, `repo-checks/hosting.test.ts`), README section.
- **Expected integration behavior:** later stories create Supabase clients from `webConfig()` and `mobileConfig()` only, so every client inherits the environment checks; S3.1 places `EnvironmentLabel` on the sign-in screen; the first release adds `SUPABASE_PROD_REF` and the prod values.
- **Data flow impact:** none yet; no database access in this story.
- **Dependencies to add:** `expo-dev-client` (pinned, SDK 58.1.2's listed version).
- **Constraints (must NOT be altered):** `reference/september-2026/`; S1.1's `checks` job and repository guarantees; S1.2's files; Vercel, EAS, GitHub and Supabase settings (owner's).
- **DIP file:** `documentation/dips/DIP-S1.3.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local `pnpm run ci`, the three negative runs, CI link; after merge, the `preview-check` run link); Deviations from this DIP with reasons; Not tested (AC2 until the first release, per BQ-1; real EAS builds); the owner's remaining setup; ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 80
- **Reasoning:** the code is small and pure, every AC maps to an automated check, and the environment guard makes the dangerous mistake (production on the dev database, or a secret key in the browser) impossible to ship silently. Held down by AC2 being proved only at the first release (BQ-1 option A), the automated preview check depending on the owner turning off Vercel Authentication (BQ-2 option A), and owner setup in three consoles.
- **Top Risk Areas:** (1) The Vercel branch alias may update after the `deployment_status` event; handled by retrying until the commit matches. (2) Event shape: checked on GitHub on Dec 12 for the S1.1 merge, the Vercel app's deployment has `environment: "Preview"`, `ref` = the full commit SHA, and a `success` status; the `Production` name is assumed by symmetry and proved at the first release. (3) `expo export` inlining of `EXPO_PUBLIC_` values in a pnpm monorepo; proved by `check:mobile-profiles` locally before the pull request.
