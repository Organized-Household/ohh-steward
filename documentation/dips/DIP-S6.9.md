# DIP — S6.9 Reopen a finished step in first budget setup

| Field | Value |
|---|---|
| Story | S6.9, E6 Budgets, records and transactions (OWNER_CHANGES.md OC-12; Jira STEW-137). Batch 3, third story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S6.9 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with (a) for B-1, B-2 and B-3. Build note from the approval: "In this budget" lists only this budget's live accounts (archived and deleted left out), and the reopened Categories list only live categories. Build note: the account names come from the read setup already makes for this budget's live accounts (it now selects `name` as well as `id`, A to Z), not from a second `loadAccounts` call. |
| Sources | OC-12 (owner's words, Dec 14: "the first time I setup my budget, after categories which is the first you setup, i'm trying to get back to it before moving to step 2, but I couldn't anymore, it just gives me a 'Done'"); DIP-S6.5 (first setup, `setupSteps`, `set_up_budget`); DIP-S6.7 (accounts, `AddAccountForm`, the Accounts screen); DIP-S5.4 (categories screen, parents only); `apps/mobile/components/BudgetHome.tsx`, `apps/mobile/lib/periods.ts` |

## What is already there
- Home shows first setup while a budget has no month yet (`home.status === 'setup'`): three cards, 1 Categories, 2 An account, 3 Amounts.
- Which card is open comes only from the data (`setupSteps`): Categories is Done once the household has a live category, An account is Done once this budget has a live account, Amounts is always the step to do once the first two are Done. Finishing Amounts calls `set_up_budget`, which makes the first month, and Home then shows the month instead of setup.
- A Done card shows only its title and "Done". It can't be tapped, and its content is hidden, which is what Joseph ran into.
- Categories can already be changed on the Categories screen (parents only, S5.4), and accounts on the Accounts screen (S6.7). Setup's Categories step links to the Categories screen only while it is still to do.

## Blocking Questions / Decisions Required

### B-1. What a reopened step shows
- **(a) Recommended:** the step opens again with what was chosen and the same ways to change it:
  - **Categories:** the live category names as a list, an **Edit categories** button (the Categories screen, where they can add, rename or delete), and a **Done with this step** button that closes it again.
  - **An account:** the account form as before, so they can add another account, a short line naming the accounts already in this budget, an **Edit accounts** button (the Accounts screen, where they can rename or delete), and **Done with this step**.
  No new database function or table: the changes go through the screens and functions that already enforce the rules.
- (b) Reopen just shows an Edit button that goes to the Categories or Accounts screen, with no list in the card. Smaller, but the card doesn't show "what they chose" (AC1).

### B-2. Who can reopen a step
- **(a) Recommended:** the same people who could do that step. Categories reopen only for a parent (only parents can change categories, S5.4); for anyone else the Categories card stays a plain Done. An account reopens for anyone who sees setup (they could add the account in the first place).
- (b) Anyone who sees setup, with the Categories screen refusing a non-parent. That shows a button that only leads to a refusal.

### B-3. How a reopened step closes and setup carries on (AC2)
- **(a) Recommended:** a reopened step stays open until they tap **Done with this step** (or open another Done step, which closes the first: one open at a time). It stays open while they go to the Categories or Accounts screen and come back, so they see their change. Closing it shows Done again and setup carries on at the next unfinished step, which is still worked out from the data, so a change made elsewhere can never put setup out of step. If the change empties the step (all categories or all accounts deleted), the step is simply to do again, as today.
- (b) The step closes itself on any reload. They'd lose the open card each time they come back from the Categories screen.

## Decisions

### D-1. A Done step can be tapped (AC1)
`Step` gains an optional `onReopen`. When a step is Done and may be reopened (B-2), its title row is one `Pressable` with `accessibilityRole="button"`, at least 44 px tall, labelled "Categories, Done. Change" (or "An account, Done. Change"), and the right side reads **Done · Change** so the tap is visible. Without `onReopen` the card is as today.

### D-2. The open step lives in memory only (B-3)
`BudgetHome` keeps `reopened: 'categories' | 'account' | null` in state. A pure helper in `lib/periods.ts`, `setupView(steps, reopened, isParent)`, returns for each step whether its content shows and whether it can be reopened:
- a step that is `todo` shows its content as today;
- a `done` step shows its content only when it is the reopened one;
- a reopened step that is no longer `done` (emptied by a change elsewhere) falls back to `todo`, and the reopened mark is dropped;
- Categories can be reopened only by a parent; An account by anyone;
- Amounts is never Done in setup, so it never reopens.
Nothing is saved; leaving Home or restarting the app shows plain setup again.

### D-3. The reopened content (B-1 a)
- Categories: `live.map(c => c.name)` as a comma list (as the starter list is shown today), **Edit categories** (`router.push('/categories')`), **Done with this step**.
- An account: "In this budget: …" (names from the accounts already loaded for the budget; a small read through the existing `loadAccounts` filtered to this budget, which only returns what the person may see), **Edit accounts** (`ACCOUNTS_PATH`), the existing `AddAccountForm` (adding reloads Home and keeps the step open), **Done with this step**.
- Texts go in `PERIOD_TEXT`: `change: 'Change'`, `doneChange: 'Done · Change'`, `closeStep: 'Done with this step'`, `editAccounts: 'Edit accounts'`, `inBudget: (names) => 'In this budget: ' + names`.

### D-4. After setup (AC3)
Nothing changes once the month exists: the month view doesn't use `Step`, and `setupView` is only called inside the `setup` branch. A test shows the month view has no Change control.

### D-5. Tests
- Vitest `lib/periods.test.ts`, `setupView`: Done categories is reopenable for a parent and not for an adult who isn't one; Done account is reopenable for both; a reopened step shows its content; only one step is open; a reopened step that became `todo` shows as `todo` and drops the mark; Amounts never reopens.
- Vitest static screen check (`readFileSync`, as earlier screen tests): `BudgetHome` passes `onReopen` only for Done steps, has the **Done with this step** and **Edit accounts** buttons, and the month branch has no `onReopen`.
- No database change, so no pgTAP change.

### D-6. Phone only, OTA
TypeScript only in `apps/mobile`. No native module, so the fingerprints stay Android 522c6149… and iOS cbb8d83b…, and it reaches the phones by OTA once batch 3 is in dev. Home still renders inside `ShellPage` through the (app) group shell.

### D-7. Not built here
Reopening Amounts (finishing it is what starts the month); changing a month's plan after setup (Edit plan already does that, S6.5); saving which step was open.

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | `setupView` tests (Done step reopenable, content shown); static check of Done · Change and the reopened content |
| 2 | `setupView` tests (closing shows Done; the next step comes from the data; an emptied step is to do again) |
| 3 | static check that the month view has no reopen control |

## Phone taps for Joseph (invented data, on a new test household)
1. Sign up a new test household and open Home: setup shows 1 Categories, 2 An account, 3 Amounts.
2. Tap **Use these categories**. Card 1 shows **Done · Change**.
3. Tap card 1: it opens with the category names, **Edit categories** and **Done with this step**.
4. Tap **Edit categories**, rename "Groceries" to "Food", go back: card 1 is still open and shows "Food".
5. Tap **Done with this step**: card 1 shows Done · Change and card 2 is the step to do.
6. Add an account "Test Chequing". Tap card 2: it shows "In this budget: Test Chequing", the add form and **Edit accounts**. Tap **Done with this step**.
7. Fill amounts and tap Start: Home shows the month, with no Change anywhere.
