# DIP — STEW-143: the phone app on an Individual plan hides family-only screens and says "account"

| Field | Value |
|---|---|
| Story | STEW-143 (filed by the coordinator from DIP-STEW-142 items 9 to 13). Owner's answer, Dec 14, 2026 16:29 UTC, to "Should an Individual account, with just one person, still see Household totals and People and privacy in the phone app's menu?": "Yes, hide both". |
| DIP ID | DIP-STEW-143 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. No open product question; two small choices for the reviewer (B-1, B-2) with a default. |
| Sources | DIP-STEW-142 (items 9 to 13, D-1 "account"); mobile `lib/menu.ts`, `app/menu.tsx`, `lib/household.ts`, `lib/shell.ts`, `components/ShellProvider.tsx`, `lib/people.ts`, `app/(app)/people.tsx`, `app/(app)/household.tsx`, `lib/nickname.ts`, `app/(app)/settings.tsx`, `lib/delete-account.ts`, `app/(app)/delete-account.tsx`; migration `20261212070500_access_rules.sql` (households_read, `grant select on public.households to authenticated`) |

## Scope (owner and coordinator)
- On an Individual plan: hide **Household totals** and **People and privacy**, both the menu rows and their screens. A direct route lands on My budget, not an error.
- On an Individual plan, the other three places use "account" words (DIP-STEW-142 D-1): the menu group title, the nickname in Settings, and Delete account for the last parent.
- Family stays exactly as it is. No database change, no new native module (JavaScript only, an update over the air is enough if the fingerprint is unchanged).

## How the phone knows the plan
- Today only People reads `households.plan`. The shell and Settings already read the household row (`name, nickname`) through `households_read`, which returns the caller's own household to any member; `public.households` is granted for select to `authenticated`, so adding `plan` to that same read needs no new access.
- **D-1.** `loadHouseholdNames` reads `name, nickname, plan` and returns `plan: 'family' | 'individual' | null` (null for any other value). The shell keeps it (`ShellData.plan`, kept across a failed read like the name), Settings gets it with the names, and the Menu screen (outside the shell) reads it next to `loadMe`.
- **D-2. Fail open to today's menu.** An unread or unknown plan shows what Family shows today. Hiding is convenience only: the database rules still decide what each person may read and do, and an Individual household has one person, so nothing private appears either way.

## Decisions
- **D-3. Menu (items 9, 10, People and privacy).** `menuFor(me, plan)`: on Individual, drop the rows whose href is `HOUSEHOLD_PATH` or `PEOPLE_PATH`, and title the second group **"Account"** instead of "Household". The rest (Categories, Allowance and limits, History) stays.
- **D-4. Direct routes.** `app/(app)/household.tsx` and `app/(app)/people.tsx` redirect to `/home` once the shell knows the plan is Individual (`hiddenForPlan(path, plan)` in `lib/menu.ts`, the same list the menu uses). Until the plan is read they behave as today. Add a child / Invite an adult are only reached from People, and People already says "This plan is for one person."
- **D-5. Settings nickname (item 11).** Individual: heading "Account nickname", field "Account nickname (shown at the top of the app)", messages "Account nickname saved." / "Account nickname cleared." / "Only parents can change the account nickname." Family keeps "Family nickname" and its messages. `saveNickname(client, typed, plan)` picks the message set; the RPC is unchanged.
- **D-6. Delete account, owner who is the only parent (item 12).** `loadPeople` also returns the plan; `deleteViewFor(me, people, plan)` gives `{ kind: 'last-parent', plan }`. Individual words: "You're the only person on this account, so deleting it deletes everything in it. That's coming soon." and the not-pressable row "Delete my account and everything in it" (still "Coming soon", S3.5). Family keeps today's lines.
- **D-7. Item 13** ("Couldn't load the people in your household…") is on People, which Individual no longer sees (D-4), so no change.

## For the reviewer
- **B-1. Group title word.** Default "Account" (D-1 of DIP-STEW-142). Alternative "Your account". Default unless you say otherwise.
- **B-2. Allowance and limits** stays in the Individual menu (not asked; an adult alone may still set a daily limit for themself). Hiding it would be a product choice for the owner; I'm not changing it.

## Tests
- `lib/menu.test.ts`: Individual parent: no Household totals or People and privacy, group titled "Account", Categories/Allowance/History kept; Family parent and unknown plan (null) unchanged; children/other adults unchanged; `hiddenForPlan` for both paths and plans.
- `lib/household.test.ts`: `plan` read and checked (family, individual, junk → null); the select asks for `name, nickname, plan`.
- `lib/shell.test.ts`: `loadShellData` carries the plan; `keepGoodData` keeps the last good plan when a read fails; signing out clears it.
- `lib/nickname.test.ts`: Individual messages say "account", Family unchanged.
- `lib/delete-account.test.ts`: Individual last parent gets the plan; Individual words have no "household"; Family unchanged.
- `lib/people.test.ts`: `loadPeople` returns the plan.
- Source checks: `people.tsx` and `household.tsx` redirect with `hiddenForPlan`; Settings uses the plan's nickname words.

## Phone taps (after the update reaches the phone)
- Signed in on an Individual account: Menu shows no Household totals or People and privacy; the second group is "Account". Settings shows "Account nickname"; saving says "Account nickname saved." Delete account says the account and everything in it go, coming soon.
- Signed in on a Family account: everything as before.
