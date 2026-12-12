# ohh-steward
OHh Steward is a household budgeting app that keeps families on the same page about money. Parents set budgets and invite members from either the web app or the mobile app, with real-time spend pacing, multi-currency support, and a full audit trail. No bank linking, no data selling.

## Repository layout

```
.
├── .github/workflows/ci.yml       lint, typecheck, tests, builds and secret scans on every pull request
├── apps/web/                      Next.js App Router (marketing, registration, server routes)
├── apps/mobile/                   Expo app with expo-router (daily use)
├── packages/shared/               shared TypeScript (@ohh/shared)
├── supabase/                      database migrations, dev reset and checks (S1.2, see supabase/README.md)
├── tooling/repo-checks/           repository-wide checks
├── documentation/dips/            one DIP per story, frozen after approval
└── reference/september-2026/      September 2026 code, read only
```

reference/september-2026 is read only; do not import from it.

Run everything CI runs with `pnpm install` then `pnpm run ci` (pnpm 12.29.0, Node 24).

## Hosting environments

| Branch | Web (Vercel) | Phone (EAS profile) | Supabase project |
|---|---|---|---|
| `dev` | Preview: https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app | `development`, `preview` | dev (`poqvothxwmjbtitqtbgh`) |
| `main` | Production: https://ohh-steward.vercel.app | `production` | prod (to be created before the first release) |

- Values are entered by the owner, never committed: Vercel → Settings → Environment Variables (Preview, Production) and EAS → Environment variables (development, preview, production). The names are in `apps/web/.env.example` and `apps/mobile/.env.example`.
- `packages/shared` checks every configuration: a secret key in a public field is refused, preview and development builds must use the dev project, and production must not.
- `GET /api/health` shows the environment, the Supabase project reference and the commit.
- After each successful Vercel deployment, the `Preview check` workflow confirms the site serves that commit with the right project and exposes no secret key. Vercel Authentication is turned off for this project (owner's choice, Dec 12, 2026), so the check and dev phone builds can reach the site; it holds only invented test data.
- `pnpm run check:mobile-profiles` exports the development and production phone bundles and confirms each carries only its own project.
