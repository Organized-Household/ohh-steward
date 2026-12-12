# ohh-steward
OHh Steward is a household budgeting app that keeps families on the same page about money. Parents set budgets and invite members from either the web app or the mobile app, with real-time spend pacing, multi-currency support, and a full audit trail. No bank linking, no data selling.

## Repository layout

```
.
├── .github/workflows/ci.yml       lint, typecheck, tests, builds and secret scans on every pull request
├── apps/web/                      Next.js App Router (marketing, registration, server routes)
├── apps/mobile/                   Expo app with expo-router (daily use)
├── packages/shared/               shared TypeScript (@ohh/shared)
├── supabase/                      database migrations (from S1.2)
├── tooling/repo-checks/           repository-wide checks
├── documentation/dips/            one DIP per story, frozen after approval
└── reference/september-2026/      September 2026 code, read only
```

reference/september-2026 is read only; do not import from it.

Run everything CI runs with `pnpm install` then `pnpm run ci` (pnpm 12.29.0, Node 24).
