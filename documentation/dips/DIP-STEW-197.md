# DIP — STEW-197: The profile card shows the plan; Individual becomes Personal

| Field | Value |
|---|---|
| Story | STEW-197 (Dec 26). Joseph's Dec 22 adjustments ("Family-Monthly, Family-Yearly, Personal-Monthly, Personal-Yearly"; "Rename to Personal"), his go Dec 26 ("Go ahead."). Batch 7. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Display only; no migration, no money, no Stripe change.** Phone part ships as an OTA update. |
| Sources | `packages/shared/src/plans.ts` PLANS.individual.name = 'Individual' (plan cards, register summary "Steward Individual, yearly"); `apps/web/app/home-content.tsx` "choose Family or Individual", "Choose Individual". Phone: `components/ProfileCard.tsx` (initials, role, Preferences / Sign out), `lib/household.ts` reads `name, nickname, plan` from `households` (members already have table-level select); `households.billing_period` is 'monthly' or 'yearly'. |

## Decisions
- **D-1. Rename on screen only.** PLANS.individual.name = 'Personal'; the home page says "choose Family or Personal" and "Choose Personal". The stored id stays `individual` (database enum, Stripe price setting names, URLs `?plan=individual`), so nothing else moves. Stripe product names are Joseph's Dashboard step (already noted Dec 22).
- **D-2. Profile card plan line.** Under the role, for parents (owner and other parent) only: "Family-Monthly", "Family-Yearly", "Personal-Monthly" or "Personal-Yearly", from `households.plan` and `billing_period`. Children and other adults see no plan line. Nothing shows while the plan isn't read yet.
- **D-3. One read.** The shell's household read adds `billing_period` to the columns it already reads; no new query.

## Choices
- **B-1. Format.** (a) Joseph's words: "Family-Monthly". (b) "Family plan · Monthly". **Default: (a).**
- **B-2. Status.** (a) Plan and period only. (b) Also "Free test" or the end date after a cancel. **Default: (a)**: the end date is in a private table and he asked only for the plan.

## Known limit
- If the owner switches monthly/yearly in Stripe's portal, `billing_period` isn't updated by the webhook today, so the line keeps the sign-up choice. Noted for the pre-store review.

## Tests
- Shared: PLANS.individual.name is 'Personal'. Web: home and register show "Personal", no "Individual" on screen.
- Phone unit: plan line text for each plan and period; shown for owner and parent, hidden for others and when unread; household read includes billing_period.

## Smoke test for Joseph
1. On steward-preview, the home page plan card says Personal; `/register?plan=individual` shows "Steward Personal".
2. On the phone (after the update, close and reopen twice), tap your initials: under "Account Owner" it says e.g. "Family-Yearly". A child's card shows no plan.
