# DIP — S1.1 Monorepo reset with September code kept as reference

| Field | Value |
|---|---|
| Story | S1.1 (Epic E1 Foundation and design system), Backlog Rev 2 |
| DIP ID | DIP-S1.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-11 |
| Readiness | L3 Approved. Execution Readiness Validator re-run 23:18 UTC: PASS. BQ-1 and BQ-2 resolved by the owner. Approved by Claude's DIP review on Dec 11, 2026, 23:17 UTC (owner's decision: Claude approves DIPs). Frozen from this point. |
| Sources | BACKLOG.md S1.1; ATD Rev 2 §1 (C1, C2, C11), §4 NFR-3 and NFR-9, §5 TR-7, DD-01, Technology Stack; DVP Rev 2 §1, §2 row 1, TC-1.1-1 to TC-1.1-4, VC-1 to VC-9; Execution Manifest Rev 2 §1, §3, §5 |

## Blocking Questions / Decisions Required

Grounding done on Dec 11, 2026 (23:05–23:20 UTC) by reading both GitHub repositories and the Vercel project, read only.

What the approved documents assume: `https://github.com/Organized-Household/ohh-steward` holds the September code on a `dev` branch (DVP §1: "Base Branch `dev` (seen on the Vercel preview address; S1.1's DIP confirms it in the repository before any work)").

What is actually there:
- `Organized-Household/ohh-steward` (public) has one branch, `main`, with one commit (`ab106b9`, "Initial commit", Sept 4, 2026) holding only `README.md`. There is no `dev` branch and no September code.
- The September code is in a different repository, `https://github.com/jwpunzalan/ohh-steward` (public), branch `dev` at `4b1930fa33624345134fa3c35a764f257b0caa75` ("Merge pull request #32 … 7.2 Reports … Audit Log viewer"). It holds `apps/web` (Next.js 15.5), `apps/mobile` (Expo SDK 57), `supabase/` (20 migrations, 4 Edge Functions), `tests/`, `documentation/dips/` (29 DIPs), `.github/workflows/rls-ci-01.yml`, npm workspaces with `package-lock.json`, 2.9 MB without `.git`. A secret scan of that tree found no keys, tokens or passwords; only `.env.example` files with empty values.
- The Vercel project `ohh-steward` (the preview and production addresses on record) is linked to `jwpunzalan/ohh-steward`, not to the Organized-Household repository. Reconnecting it to the new repository is the owner's step (Vercel settings), checked in S1.3; this story does not touch Vercel.

### BQ-1. Where the September reference code comes from — RESOLVED

**Owner's decision (Dec 11, 2026, 23:13 UTC):** "Organized-Household", answering a question that described this choice as building in Organized-Household/ohh-steward and copying the September code into a read-only reference folder. That is option A below; the DIP is written for option A.


1. **What is missing:** the September code is not in the target repository, so AC1 ("the September apps and packages are under a reference folder") has nothing to move.
2. **Why it blocks:** the agent cannot invent the source, and copying from another repository is a choice the documents did not make.
3. **Options:**
   - A. Copy a snapshot of `jwpunzalan/ohh-steward` at `dev` commit `4b1930fa33624345134fa3c35a764f257b0caa75` (all files except `.git`) into `reference/september-2026/` in the Organized-Household repository, as one commit, without its git history. The old repository stays as the full history.
   - B. Keep the September code only in `jwpunzalan/ohh-steward` and put no reference folder in the new repository. This changes AC1 and AC4, so the Backlog story would need an owner-approved change.
   - C. Something else the owner names.
4. **Recommended:** A. It matches AC1, AC4 and the PIB C7 wording ("one monorepo, Organized-Household/ohh-steward … September code is reference only") with no story change.
5. **Impact if not decided:** S1.1 cannot start, and every later story waits on it.
6. **Default if no response:** none (answered: option A).

### BQ-2. The `dev` base branch does not exist — RESOLVED

**Resolved (Dec 11, 2026, 23:16 UTC):** the owner created `dev`. Checked on GitHub at 23:18 UTC: `dev` and `main` both at `ab106b9`. Neither branch is protected yet; branch protection stays an owner item (DVP §1) and is not changed by this story.


1. **What is missing:** the base branch named in the Execution Manifest §1.1 and DVP §1.
2. **Why it blocks:** the agent branches from `dev` and opens its pull request into `dev`; the Execution Manifest forbids direct pushes to `dev` or `main`, and DVP §1 lists "`dev` and `main`, branch protection on both, Actions enabled" as an owner item before S1.1.
3. **Options:** A. The owner creates `dev` from `main` on GitHub, turns on branch protection for both (pull request required, one approving review, the CI check from this story required once it has run once), and confirms Actions are enabled. B. Use `main` as the base for S1.1 only (not recommended; it breaks the dev → preview, main → production flow in PIB C7).
4. **Recommended:** A.
5. **Impact if not decided:** no branch to open the pull request against.
6. **Default if no response:** none (answered: option A).

### Owner setup still open before S1.1 (Execution Manifest §3, DVP §1)

- Claude GitHub App on the Organized-Household organization: not yet. Reads of the repository work; this session's push check was refused on Dec 11 with "Claude doesn't have GitHub access to organized-household/ohh-steward".
- A second GitHub account with approver rights on the repository: not checked (it needs the app). Needed before the first pull request can be approved.

---

## 1. Overview

**Business intent.** The owner wants a clean monorepo where the new OHh Steward build starts from nothing, so that September's code cannot leak into the new design while it can still be read (Backlog S1.1 user story; PIB O9, C7, A15; PSDD FC-35).

**What this story delivers.**
- The September code, kept read only under `reference/september-2026/`, which no build, test, lint, typecheck or deploy reads.
- A pnpm workspace with Turborepo (ATD DD-01) holding three new, empty workspaces that build: `apps/web` (Next.js App Router), `apps/mobile` (Expo, expo-router) and `packages/shared` (TypeScript library).
- One GitHub Actions workflow that runs lint, typecheck, tests, both app builds and a secret scan on every pull request into `dev` or `main`, and fails the check when any of them fails.
- A lint rule that fails when any workspace imports from the reference folder, naming the import.
- The folder for story DIPs: `documentation/dips/`, one file per story, named `DIP-<story id>.md` (this file is the first).

**Out of this story (scope boundary from the Backlog):** database reset and migration pipeline (S1.2), Vercel and EAS environment links (S1.3), design tokens and base components (S1.4), owner accounts (S1.5).

**Trust boundary.** This story has no runtime inputs. The untrusted inputs are: (a) the September files being copied, which are third-party-equivalent content and must never be executed, imported or built; (b) pull request content that CI runs against, which must run with read-only repository permissions and no secrets; (c) packages downloaded from the npm registry, limited to the exact versions named here.

## 2. Technical Specification

**Stack and versions (pinned; ATD Technology Stack, DD-01, TR-7).** Versions checked against the npm registry on Dec 11, 2026. If any exact version below cannot be installed, stop and report it as a Blocking Question; do not substitute.

| Area | Package | Version |
|---|---|---|
| Runtime | Node.js (CI and `engines`) | 24.x (matches the Vercel project setting `24.x`) |
| Package manager | pnpm (`packageManager` field) | 12.29.0 |
| Task runner | turbo | 2.11.14 |
| Language | typescript (all workspaces) | 6.0.3 (typescript-eslint 8.75.0 and eslint-config-next 16.5.1 require < 6.1.0) |
| Lint | eslint | 9.39.5 |
| Lint | typescript-eslint | 8.75.0 |
| Lint (web) | eslint-config-next | 16.5.1 |
| Tests | vitest | 5.1.2 |
| Secret scan | secretlint | 14.1.0 |
| Secret scan | @secretlint/secretlint-rule-preset-recommend | 13.1.0 |
| Web | next | 16.5.1 |
| Web | react, react-dom | 19.3.0 |
| Web | @types/react | 19.3.3 |
| Web, shared | @types/node | 24.19.5 |
| Mobile | expo | 58.1.2 |
| Mobile | expo-router | 58.0.35 |
| Mobile | react | 19.3.0 (Expo SDK 58's pinned React) |
| Mobile | react-native | 0.88.2 (Expo SDK 58's pinned React Native) |

Expo's own peer packages that expo-router needs at install time (for example `react-native-screens`, `react-native-safe-area-context`, `expo-linking`, `expo-constants`) are added only with `pnpm exec expo install <name>` from `apps/mobile`, which picks the SDK 58 version; record each one and its version in the pull request description.

**Target layout after this story.**

```
.
├── .github/workflows/ci.yml
├── .npmrc                         node-linker=hoisted (TR-7)
├── .secretlintrc.json
├── .secretlintignore
├── .gitignore
├── README.md                      kept; one section added (see step 13)
├── package.json                   root, private, packageManager pnpm@12.29.0
├── pnpm-workspace.yaml            apps/*, packages/* only
├── pnpm-lock.yaml
├── turbo.json
├── eslint.config.mjs              shared flat config, reference guard
├── tsconfig.base.json
├── vitest.config.ts               root repo checks only
├── tooling/repo-checks/*.test.ts  root repo checks (guard and scan)
├── apps/web/                      new, empty Next.js App Router app
├── apps/mobile/                   new, empty Expo app with expo-router
├── packages/shared/               new, empty TypeScript library (@ohh/shared)
├── supabase/migrations/.gitkeep   placeholder only; S1.2 fills supabase/
├── documentation/dips/DIP-S1.1.md this DIP, frozen
└── reference/september-2026/      September snapshot, read only
    └── README-REFERENCE.md        what it is, source commit, "do not import"
```

**Workspace names.** Root `ohh-steward`; `apps/web` = `@ohh/web`; `apps/mobile` = `@ohh/mobile`; `packages/shared` = `@ohh/shared`.

**Turborepo tasks (`turbo.json`).** `build` (depends on `^build`; outputs `.next/**` excluding `.next/cache/**`, `dist/**`), `lint`, `typecheck` (depends on `^build`), `test`. Root tasks for the repo-wide checks: `//#test:repo` (runs `vitest run` with the root config) and `//#scan:secrets`.

**Scripts per workspace.**

| Workspace | build | lint | typecheck | test |
|---|---|---|---|---|
| @ohh/shared | `tsc -p tsconfig.build.json` (emits `dist/`) | `eslint .` | `tsc --noEmit` | `vitest run` |
| @ohh/web | `next build` | `eslint .` | `tsc --noEmit` | `vitest run` |
| @ohh/mobile | `expo export --platform ios --platform android --output-dir dist` | `eslint .` | `tsc --noEmit` | `vitest run` |

Root `package.json` scripts: `build` = `turbo run build`, `lint` = `turbo run lint`, `typecheck` = `turbo run typecheck`, `test` = `turbo run test test:repo`, `scan:secrets` = `secretlint "**/*"`, `ci` = `turbo run lint typecheck test test:repo build && pnpm run scan:secrets && pnpm run scan:build`, where `scan:build` = `secretlint --no-gitignore "apps/web/.next/**/*" "apps/mobile/dist/**/*" "packages/shared/dist/**/*"`. `--no-gitignore` is required because build output is gitignored and secretlint 14 skips gitignored files by default (checked in its `--help` on Dec 11, 2026); the root `.secretlintignore` still applies and skips only `.next/cache`.

**Reference guard (AC4).** In `eslint.config.mjs`, applied to every `**/*.{ts,tsx,js,jsx,mjs,cjs}` file outside `reference/`:

```js
{
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [{
        group: ['**/reference/**', 'reference/**', '**/september-2026/**'],
        message: 'Importing from the September reference folder is not allowed (S1.1). Rebuild the code instead.'
      }]
    }]
  }
}
```

ESLint's message for this rule names the import path (for example `'../../reference/september-2026/apps/web/lib/x' import is restricted …`), which satisfies "a lint error naming the import". The same config adds `reference/**` to `ignores`, so the September files are never linted.

**Exclusion of the reference folder from every tool (AC1).**
- `pnpm-workspace.yaml` lists only `apps/*` and `packages/*`, so the September `package.json` files are not workspaces and their dependencies are not installed.
- `tsconfig.base.json` and every workspace `tsconfig.json` set `"exclude": ["node_modules", "dist", ".next", "../../reference", "reference"]` as applies; no `include` reaches the folder.
- `vitest.config.ts` (root) sets `exclude: ['reference/**', '**/node_modules/**']`; workspace Vitest configs only include their own `src/**` or `app/**`.
- `turbo.json` inputs stay inside each workspace; nothing reads `reference/`.
- GitHub reads workflows only from the root `.github/workflows/`, so `reference/september-2026/.github/workflows/rls-ci-01.yml` never runs.
- Vercel and EAS links are S1.3; this story adds no `vercel.json` and no `eas.json`.

**Secret scan (AC3).** `.secretlintrc.json`:

```json
{ "rules": [{ "id": "@secretlint/secretlint-rule-preset-recommend" }] }
```

`.secretlintignore` excludes only `node_modules/**`, `pnpm-lock.yaml`, `.turbo/**`, `**/.next/cache/**`. The reference folder is scanned too: a key in the September snapshot fails the check like any other.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Deleting any September code. It moves into `reference/september-2026/` unchanged.
   - Editing any file inside `reference/september-2026/` after the copy, apart from adding `README-REFERENCE.md`.
   - Copying, adapting or importing any September code into `apps/`, `packages/` or any new file (Backlog constraint).
   - Any app feature, screen beyond the single placeholder root of each app, route handler, API route, middleware, auth code, Supabase client, environment variable read, or database code.
   - Anything under `supabase/` other than `supabase/migrations/.gitkeep` (S1.2).
   - `vercel.json`, `eas.json`, EAS project ids, Vercel settings, or any change to the Vercel project or its Git link (S1.3).
   - Design tokens, fonts, theme or base components (S1.4).
   - Any secret, key, token, password or real environment value in a file, fixture, CI log or build output; any `.env` file other than none (this story reads no environment values).
   - Any GitHub Actions `secrets.*` reference, `pull_request_target` trigger, `write` permission, deploy step, or migration step in CI.
   - Disabling, skipping or loosening a lint rule, type check, test or the secret scan to get a green run; `--passWithNoTests` is not used.
   - Any dependency not named in §2, any version range (`^`, `~`) in a `package.json`, or a different package manager.
   - Changes to the `jwpunzalan/ohh-steward` repository, branch protection settings, repository settings, or the `main` branch directly.

4. **Pre-checks (stop and report if any fails).**
   - The base branch `dev` exists in `https://github.com/Organized-Household/ohh-steward` and is identical to or ahead of `main`. If not, stop (BQ-2).
   - BQ-1 is resolved as option A (owner, Dec 11, 2026). No check needed at run time.
   - No open pull request already touches this layout.
   - `documentation/dips/DIP-S1.1.md` does not exist yet on `dev`.

5. Create branch `feature/S1.1-monorepo-reset` from the current `dev`.

6. Save this DIP verbatim as `documentation/dips/DIP-S1.1.md` and commit it first (`S1.1: Add DIP`). Do not edit it afterwards.

7. **Copy the September snapshot.** Fetch `https://github.com/jwpunzalan/ohh-steward` at commit `4b1930fa33624345134fa3c35a764f257b0caa75` into a scratch directory outside the repository. Copy every tracked file except the `.git` directory into `reference/september-2026/`, preserving paths. Do not run `npm install`, any script, or any build inside the snapshot. Verify: `find reference/september-2026 -type f | wc -l` equals the source's tracked file count (`git -C <scratch> ls-files | wc -l`), and `diff -r` between the scratch tree (without `.git`) and `reference/september-2026` (without `README-REFERENCE.md`) is empty. Commit (`S1.1: Add September code as read-only reference`).

8. Add `reference/september-2026/README-REFERENCE.md` with exactly: what the folder is (September 2026 OHh Steward code, kept for reading only), the source repository URL and full commit SHA, the date copied, and the rule: nothing in the new build may import, copy or run it; it is excluded from install, lint, typecheck, tests, builds and deploys; changes to it are not accepted.

9. **Root workspace.** Create `package.json` (private, `"packageManager": "pnpm@12.29.0"`, `"engines": { "node": ">=24 <25" }`, the scripts in §2, root devDependencies: turbo, typescript, eslint, typescript-eslint, vitest, secretlint, @secretlint/secretlint-rule-preset-recommend, @types/node, all exact versions from §2). Create `pnpm-workspace.yaml` (`packages: ['apps/*', 'packages/*']`), `.npmrc` (`node-linker=hoisted`), `turbo.json` (tasks in §2), `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "bundler"`, `module: "esnext"`, `target: "es2022"`, `skipLibCheck: true`, exclude as in §2). Extend `.gitignore` with `node_modules/`, `.turbo/`, `.next/`, `dist/`, `.expo/`, `.env`, `.env.*`. Create `.secretlintrc.json` and `.secretlintignore` as in §2.

10. **packages/shared.** `package.json` (`name: "@ohh/shared"`, private, `type: "module"`, `main`/`types` pointing at `dist/index.js`/`dist/index.d.ts`, `exports` for `.`, scripts in §2), `tsconfig.json` (extends base), `tsconfig.build.json` (emits declarations to `dist/`), `src/index.ts` exporting one constant `export const PACKAGE_NAME = '@ohh/shared' as const;`, and `src/index.test.ts` asserting that constant. No other code.

11. **apps/web.** Create by hand (not `create-next-app`, so no extra files): `package.json` (`@ohh/web`, private, dependencies next, react, react-dom, `@ohh/shared` as `workspace:*`; devDependencies typescript, @types/react, @types/node, eslint, eslint-config-next, vitest), `tsconfig.json` (extends base plus Next's required options, `jsx: "preserve"`, Next plugin), `next.config.ts` with `transpilePackages: ['@ohh/shared']` and nothing else, `app/layout.tsx` (html/body, `<title>OHh Steward</title>`), `app/page.tsx` rendering the text "OHh Steward" and the `PACKAGE_NAME` value imported from `@ohh/shared` (proves the workspace link), `eslint.config.mjs` extending the root config and `eslint-config-next`, and `app/page.test.ts` that imports the page module and asserts it exports a default function. No environment reads, no API routes, no middleware.

12. **apps/mobile.** Create by hand: `package.json` (`@ohh/mobile`, private, `main: "expo-router/entry"`, dependencies expo, expo-router, react, react-native, `@ohh/shared` as `workspace:*`, plus the peers added with `expo install` per §2; devDependencies typescript, @types/react, eslint, vitest), `app.json` (`name: "OHh Steward"`, `slug: "ohh-steward"`, `scheme: "ohhsteward"`, `plugins: ["expo-router"]`, no `extra.eas`, no project id), `tsconfig.json` extending `expo/tsconfig.base` and the root strict options, `metro.config.js` using `getDefaultConfig(__dirname)` from `expo/metro-config` with no custom resolver (Expo SDK 58 detects the monorepo; hoisted linking covers TR-7), `app/_layout.tsx` (a plain `Stack`), `app/index.tsx` rendering the text "OHh Steward" and `PACKAGE_NAME` from `@ohh/shared`, `eslint.config.mjs` extending the root config, and `lib/app-name.ts` plus `lib/app-name.test.ts` (a one-line constant and its test, so Vitest has a non-React-Native target and needs no RN transform). No Supabase client, no secure store, no environment reads.

13. **Lint, guard and repo checks.** Write the root `eslint.config.mjs` (typescript-eslint recommended, `ignores` for `reference/**`, `**/dist/**`, `**/.next/**`, `**/.expo/**`, `**/node_modules/**`, and the reference guard from §2). Write `vitest.config.ts` (root; `include: ['tooling/repo-checks/**/*.test.ts']`, exclude as in §2). Add:
    - `tooling/repo-checks/reference-guard.test.ts`: uses ESLint's Node API (`new ESLint({ cwd: <repo root> })`, `lintText`) with three cases: (a) `import x from '../../reference/september-2026/apps/web/lib/supabase/client';` with `filePath: 'apps/web/app/guard-check.ts'` → exactly one error, `ruleId === 'no-restricted-imports'`, message contains `reference/september-2026/apps/web/lib/supabase/client`; (b) `import { PACKAGE_NAME } from '@ohh/shared';` in the same path → zero `no-restricted-imports` errors. (`require(...)` calls are not covered by AC4 and are not tested.) The test files are virtual (`lintText`), nothing is written to disk.
    - `tooling/repo-checks/secret-scan.test.ts`: runs the secretlint CLI with `child_process.spawnSync('pnpm', ['exec', 'secretlint', <temp file path>], { cwd: <repo root> })` (argument array, no shell) on a file under `os.tmpdir()`. It builds a fake AWS-style key at runtime by joining fragments (`['AKIA', 'Z'.repeat(16)].join('')`) so no key literal exists in the repository, writes it to a temp file, runs the scan, and asserts a non-zero exit or a reported finding; then asserts a clean temp file passes. Delete the temp files in `afterAll`.
    - `tooling/repo-checks/reference-excluded.test.ts`: reads `pnpm-workspace.yaml`, the root and workspace `tsconfig*.json`, `vitest.config.ts` and `turbo.json` as text and asserts none includes `reference`, apart from the `exclude`/`ignores` entries listed in §2; asserts `reference/september-2026/README-REFERENCE.md` exists; and reads `.github/workflows/ci.yml` as text and asserts it contains no `secrets.`, no `pull_request_target`, and no `permissions` value other than `contents: read` (AC5).
    Add to `README.md` one section, "Repository layout", with the tree from §2 and the line "reference/september-2026 is read only; do not import from it".

14. **CI workflow `.github/workflows/ci.yml`.**
    - `name: CI`; `on: pull_request: branches: [dev, main]`.
    - `permissions: contents: read` at the top level; no other permission.
    - `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }`.
    - One job `checks` on `ubuntu-latest`, `timeout-minutes: 20`, steps: `actions/checkout@v4` (with `persist-credentials: false`), `pnpm/action-setup@v4` (version read from `packageManager`), `actions/setup-node@v4` with `node-version: 24` and `cache: pnpm`, `pnpm install --frozen-lockfile`, `pnpm run ci`.
    - No `secrets.*`, no `env` with credentials, no deploy, no `pull_request_target`.
    - The check name shown on pull requests is `CI / checks`; tell the owner this name in the pull request description so it can be made required in branch protection (owner's setting, not changed by this story).

15. **Install and lock.** Run `pnpm install` once to produce `pnpm-lock.yaml`; commit it. Then run `pnpm install --frozen-lockfile` from a clean clone to prove the lockfile is complete.

16. **Local verification (all must pass before opening the pull request).** From the repository root with no environment variables set:
    - `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`: 0 errors, all tests pass (VC-1, VC-2).
    - `pnpm run build`: `apps/web/.next` and `apps/mobile/dist` are produced (TC-1.1-1, TR-7).
    - `pnpm run scan:secrets` and `pnpm run scan:build`: 0 findings (TC-1.1-3, VC-6).
    - `git grep -n -I -E "reference/september-2026" -- ':!reference' ':!documentation/dips' ':!README.md' ':!tooling/repo-checks' ':!eslint.config.mjs'` returns nothing.
    - Negative run for AC2 (not committed): add a type error to `packages/shared/src/index.ts`, run `pnpm run ci`, confirm a non-zero exit naming `@ohh/shared#typecheck`; revert. Repeat once with a lint error in `apps/mobile/app/index.tsx` and once with a failing assertion in `apps/web/app/page.test.ts`. Record the three outputs (last 10 lines each) in the pull request description.
    - Negative run for AC4 (not committed): add `import '../../reference/september-2026/apps/web/next.config';` to `apps/web/app/page.tsx`, run `pnpm --filter @ohh/web lint`, confirm the error names that import; revert.

17. Commit the scaffolding in small commits (root workspace; shared; web; mobile; lint and repo checks; CI). Commit messages start with `S1.1:`. Push the branch and open a pull request into `dev` titled `S1.1: Monorepo reset with September code kept as reference`, with the description in §10.

18. Wait for `CI / checks` to finish on the pull request. If it fails, fix the cause within this DIP and push again; never weaken a check. Do not merge: the owner approves on GitHub, then Claude merges (Execution Manifest §5.2).

## 4. Code Requirements

**Business logic:** none. This story adds no runtime behavior.

**Data transformations:** one file copy (step 7), byte for byte, verified by file count and `diff -r`.

**Validation rules:**
- `pnpm-workspace.yaml` must contain exactly `apps/*` and `packages/*`.
- Every `package.json` dependency must be an exact version or `workspace:*`.
- `pnpm install --frozen-lockfile` must succeed on a clean clone.
- The guard rule must report the exact import string.

**Error handling:**
- If the snapshot copy count or `diff -r` does not match, stop; do not commit a partial copy.
- If an exact version in §2 cannot be installed, or an `expo install` peer conflicts with the pinned React or React Native, stop and report the exact error as a Blocking Question.
- If `expo export` needs a network login or an EAS project id, stop and report; do not add one (S1.3).
- If secretlint reports a finding in `reference/september-2026/`, stop and report the file and rule id only, never the matched value; do not edit the snapshot and do not add it to the ignore file.

**Edge cases:**
- Hidden files in the September tree (`.github/`, `.vscode/`, `.gitignore`) are copied too; they are inert inside `reference/`.
- The September `package-lock.json` stays inside `reference/` and is not read by pnpm.
- The September `.gitignore` inside `reference/` does not affect files at the root.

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

- **Obligation 4 (Secrets)** is the main one. AC3 makes it testable: secretlint runs over the whole repository, the September snapshot included, and over the build output of all three workspaces. The secret-scan test builds its fake key at runtime so no key literal enters the repository. CI uses no `secrets.*`. No `.env` file is created; the apps read no environment values in this story.
- **Obligation 5 (Logs)**: if secretlint flags anything, report the file path and rule id only; never paste the matched value into a commit message, pull request description or CI log step.
- **Obligation 7 (Least privilege)** applies to CI: `permissions: contents: read`, `persist-credentials: false` on checkout, trigger `pull_request` (never `pull_request_target`), so code from a pull request runs without a write token or secrets.
- **Obligation 11 (Dependencies)**: only the packages in §2, exact versions, lockfile committed, `--frozen-lockfile` in CI. Expo peers come only through `expo install` and are listed in the pull request. GitHub Actions are limited to `actions/checkout@v4`, `pnpm/action-setup@v4` and `actions/setup-node@v4`.
- **Obligation 1 (Injection)** applies to scripts and tests: the copy and test helpers pass paths as arguments to Node APIs (`fs`, `child_process.spawn` with an argument array), never through a shell string with interpolated values.
- **Obligation 9 (Parsing)** applies to the September snapshot: it is treated as untrusted content. Nothing in it is installed, executed, imported, or parsed as configuration by any tool.
- Obligations 2, 3, 6, 8, 10 and 12 have no surface in this story (no inputs, no output rendering of user data, no auth, no crypto, no error responses, no shared state). Nothing in this story may weaken them for later stories; in particular, no TLS or certificate setting is changed in CI or tooling.

## 5. API Contract

None. This story adds no endpoint, route handler, server action, Edge Function or message contract. The web app has one static page and the mobile app one placeholder screen; neither calls a network service.

## 6. Acceptance Criteria

From Backlog S1.1, each mapped to its DVP test case. Each is independently verifiable.

1. **AC1 (TC-1.1-1, CI pipeline run).** Given the repository's dev branch, when this story merges, then the September apps and packages are under `reference/september-2026/`, which no build, test or deploy reads, and `apps/web`, `apps/mobile` and `packages/shared` exist as new, empty workspaces that build. Verified by: the CI run's `build` tasks succeed for all three workspaces; `reference-excluded.test.ts` passes; `pnpm ls -r --depth -1` lists exactly the root and the three workspaces.
2. **AC2 (TC-1.1-2, CI pipeline run, negative).** Given any pull request into dev, when CI runs, then lint, type checks and tests run for all three workspaces, and the pull request shows a failed check if any of them fails. Verified by: the CI log shows `lint`, `typecheck` and `test` for `@ohh/shared`, `@ohh/web` and `@ohh/mobile`; the three negative runs in step 16 each exit non-zero.
3. **AC3 (TC-1.1-3, CI pipeline run, negative security).** Given the repository and build output, when they are searched for keys, passwords or tokens, then none is found; configuration is read from environment settings only. Verified by: `scan:secrets` and `scan:build` report 0 findings in CI; `secret-scan.test.ts` proves the scanner fails on a runtime-built fake key, so a real key added later would fail the check; `git grep` for `process.env` and `EXPO_PUBLIC_` outside `reference/` returns nothing (no configuration is read yet).
4. **AC4 (TC-1.1-4, CI pipeline run, negative).** Given the reference folder, when a workspace imports anything from it, then the build fails with a lint error naming the import. Verified by: `reference-guard.test.ts` passes (error names `reference/september-2026/apps/web/lib/supabase/client`); the step 16 negative run fails lint with the import named.
5. **Negative security criterion (Secure Coding Baseline, obligations 4 and 7).** The CI workflow file contains no `secrets.` reference, no `pull_request_target`, and no permission other than `contents: read`. Verified by a check in `reference-excluded.test.ts` that reads `.github/workflows/ci.yml` as text and asserts these three facts.

## 7. Non-Functional Requirements

- **Performance:** a full CI run (install with cache, lint, typecheck, tests, both builds, both scans) finishes in under 10 minutes on `ubuntu-latest`; the job timeout is 20 minutes. Turborepo caching locally only; no remote cache (no token).
- **Scalability:** the workspace globs and Turborepo pipeline accept new packages under `apps/*` and `packages/*` without CI changes.
- **Reliability:** CI is deterministic: frozen lockfile, pinned versions, no network calls in tests, no dependence on secrets or external services. Re-running the workflow on the same commit gives the same result. The story is idempotent (re-applying leaves the same layout).
- **Maintainability (ATD NFR-9):** TypeScript strict in every workspace; shared base tsconfig; one small, reviewable pull request apart from the reference snapshot, which is one isolated commit so reviewers can skip it.
- **Accessibility (NFR-8):** not applicable; no UI beyond placeholder text.

### Security

- **ASVS Level 2 chapters in scope:** V14 Configuration (V14.1 build and deploy pipeline, V14.2 dependency pinning and lockfile), V6 Stored Cryptography only as far as V6.4 secret management (no secrets in source), V7 Error Handling and Logging as far as keeping secrets out of CI logs, V1 Architecture (V1.14 configuration, least privilege for the CI token).
- **Trust boundaries crossed:** (1) third-party code entering the repository as the September snapshot; (2) pull request code executed by GitHub Actions; (3) packages downloaded from the npm registry.
- **Sensitive data handled:** none at runtime. The September snapshot was scanned on Dec 11, 2026 and contains only empty `.env.example` files; any finding at copy time stops the story.
- **Weaknesses this story must not introduce:** CWE-798 hard-coded credentials (in code, fixtures, CI, build output); CWE-532 secrets in logs; CWE-829 inclusion of functionality from an untrusted control sphere (importing or running the September code, unpinned dependencies, `pull_request_target`); CWE-250 and CWE-732 excessive privilege for the CI token.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S1.1-monorepo-reset`
- **Deploy:** none. This story deploys nothing. No migration, no Vercel deploy setting, no EAS build. Vercel's existing project is still linked to the September repository; relinking is S1.3.
- **Merge:** the owner approves the pull request on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **After merge (owner, optional):** add `CI / checks` as a required status check on `dev` and `main` branch protection.
- **Rollback:** revert the merge commit on `dev` through a pull request. Nothing outside the repository changes.

## 9. Observability

- The GitHub Actions run for each pull request is the record: the `CI / checks` job log shows each Turborepo task by workspace (`@ohh/shared#lint`, `@ohh/web#build`, and so on) and the secretlint summary (counts and file paths only).
- No runtime logging, metrics or tracing is added (no runtime code).
- The pull request description records: the snapshot source commit and file count, the `expo install` peers and versions, the three AC2 negative-run outputs and the AC4 negative-run output, and the CI run link.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** the repository root only. This story creates the workspace root, three workspaces, the shared lint and TypeScript configuration, the CI workflow, the repo-check tests and the DIP folder. There is no existing build to extend; the only existing file is `README.md`, which keeps its text and gains one section.
- **Expected integration behavior:** every later story adds code inside `apps/web`, `apps/mobile` or `packages/shared` (and `supabase/` from S1.2) and is checked by the same `CI / checks` job. Imports between workspaces go through package names (`@ohh/shared`), never relative paths across workspaces, and never into `reference/`.
- **Data flow impact:** none at runtime. In CI, source flows: checkout → install (pinned) → lint, typecheck, tests → builds → secret scans of source and build output.
- **Dependencies to add:** exactly those in §2 (exact versions), plus the expo-router peers added by `expo install` (recorded in the pull request). Nothing else.
- **Constraints (must NOT be altered):** `reference/september-2026/` content after the copy; `main` and `dev` branches directly; repository and branch-protection settings; the Vercel project and its Git link; the `jwpunzalan/ohh-steward` repository; any Supabase project.
- **DIP folder decision (DVP §6):** `documentation/dips/DIP-<story id>.md`, one per story, saved verbatim as the first commit of the story branch and not edited after approval. Notes from the coding run go in the pull request description, not the DIP.

**Pull request description (plain GitHub markdown):**
- Before: the repository held only a README; the September code lived in another repository. After: one pnpm and Turborepo monorepo with three empty workspaces that build, the September code read-only under `reference/september-2026/`, and a CI check on every pull request.
- How: the commits in order, the snapshot source commit and file count, the pinned versions and `expo install` peers.
- Evidence: CI run link; local outputs of step 16 including the negative runs; the check name `CI / checks` for branch protection.
- Deviations from this DIP, with reasons (none expected).
- Not tested: native iOS and Android builds (EAS, S1.3); Vercel deploy (S1.3).
- Ends with the attribution line required by the session.

**Stop point.** Save this DIP verbatim to `documentation/dips/DIP-S1.1.md` and never append to it. Open the pull request into the base branch and stop. Do not merge, do not change repository settings, do not touch Vercel, EAS or Supabase.

---

## Confidence Assessment

- **Confidence Score:** 82
- **Reasoning:** the story is small and its four ACs map one to one onto CI checks and repo tests. Versions were checked against the registry today and chosen for known peer limits (TypeScript < 6.1 for typescript-eslint and eslint-config-next; React and React Native fixed by Expo SDK 58). The score is held down by the two owner items (BQ-1 source of the September code, BQ-2 missing `dev` branch) and by build-tool risk.
- **Top Risk Areas:** (1) Expo SDK 58 with pnpm hoisted linking in a Turborepo monorepo (TR-7): `expo export` may need extra Metro settings; the DIP says stop and report rather than improvise. (2) pnpm 12 and Turborepo 2.11 interplay on lockfile format; checked only at install time. (3) The secretlint preset (13.1.0) trails the CLI (14.1.0); if it fails to load, that is a Blocking Question, not a reason to swap tools.
