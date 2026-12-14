# DIP — S4.2 fix 1: the sign-up page fails with a server error

| Field | Value |
|---|---|
| Story | Fix to S4.2 Registration creates an unpaid household, found by the owner's batch-3 web taps (S4.6 step 4), Dec 14, 2026. |
| DIP ID | DIP-S4.2-F1 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. |
| Sources | Vercel runtime logs for deployment `dpl_Sgt6tmwJdfHCjskjtT2RXqhJ14G6` (dev, 049cfca), four `GET /register` errors 15:23 to 15:34 UTC: "Attempted to call initialPlan() from the server but initialPlan is on the client"; `apps/web/app/register/page.tsx`; `apps/web/app/register/register-content.tsx` |

## What happened
- `/register` is a server page. It calls `initialPlan(params.plan)` to pick the first plan card from `?plan=`.
- `initialPlan` lives in `register-content.tsx`, which starts with `'use client'`. Next.js turns every export of a client module into a client reference on the server, so calling it there throws. Every visit to `/register` fails, with or without `?plan=`.
- Unit tests import `initialPlan` directly, so they passed; `next build` does not catch a call of a client export either. The page has failed since S4.2 merged.
- Not a stale deployment and not an environment setting: the dev deployment is on 049cfca and the error is in the code.

## Decisions (no blocking questions)
- **D-1.** Move `initialPlan` into a new plain module `apps/web/app/register/plan.ts` (no `'use client'`). `page.tsx` imports it from there; `register-content.tsx` keeps only components and client helpers. Behaviour of `initialPlan` is unchanged.
- **D-2.** Add a guard test for the whole web app: a server file (no `'use client'`) under `apps/web/app` may import only components (names that start with a capital letter) and types from a `'use client'` module. This catches the same mistake on any page, not only this one.
- **D-3.** No change to env vars, Vercel settings or the database.

## Tests
- `register/page.test.ts`: `initialPlan` imported from `./plan`, same five cases.
- New `app/client-imports.test.ts`: the guard from D-2. Checked that it fails on the current `page.tsx` before the fix.

## Phone taps
- Web: Home → Pricing → "Sign up your household" opens the sign-up form (batch-3 taps S4.6 step 4 onward).
