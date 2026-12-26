# DIP — STEW-201: Household do-over, one member at a time (owner only)

| Field | Value |
|---|---|
| Story | STEW-201 (Dec 26). Joseph: "Yes, if the steward account owner would like a household do-over they should be able to. But this isn't one click, this should be one member at a time and then when it's only the owner's budget is left, then do-over is possible."; "parents have to ask the 18+ to archive their own account"; warnings: "can we please provide the user with warnings telling them what's happening before they give their confirmation that they really want to do this". Coordinator: order children, other adults (they reset their own), shared Household budget, owner last; members stay; "Step N of M" at each step. Batch 7. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Data + migration.** Builds on STEW-200 (`reset_budget`, `undo_budget_reset`, `budget_reset_preview`, the warning). |
| Sources | STEW-200 DIP and migration `20261226030100_budget_reset.sql`; `private.can_view_budget` (Household budget: parents only); `households.owner_person_id`; `private.is_minor`; Household screen (`app/(app)/household.tsx`, hidden on an Individual plan, DIP-STEW-143 D-4). |

## Decisions
- **D-1. What a do-over is.** Not a new kind of delete: it is STEW-200's reset, done for every budget in the household in a fixed order, with one screen that walks the owner through it. Members, budgets, accounts, goals, categories, planned amounts and allowance setup all stay. Removing a member stays separate (S3.4).
- **D-2. The order and who does each step.**
  1. Each child under 18, one at a time (by name): the owner resets it here, with STEW-200's warning. The child gets STEW-200's notice.
  2. Each other adult (another parent, an other adult, a child who is 18 or older): they reset their own budget (STEW-200 D-1). The step tells the owner who to ask and what they tap; it is done when that budget is clear.
  3. The shared Household budget: the owner resets it here, and only once every budget in steps 1 and 2 is clear.
  4. The owner's own budget, last (STEW-200's own reset).
  A budget is **clear** when it has no live entries and every account and goal has a 0 opening balance (so every balance is 0). A step already clear shows as done, whoever cleared it.
- **D-3. Household budget reset (database).** `may_reset_budget` gains one case: the Household budget, for the household's owner, when every personal budget of an active member other than the owner is clear. Otherwise `reset_budget` refuses it with `household_not_ready` (owner) or `not_allowed` (anyone else). Undo works as in STEW-200 (latest reset, ends on a new entry or an account or goal change). Every other active parent gets a `budget_reset` notice (and `budget_reset_undone` on undo), since parents are who can see the Household budget.
- **D-4. Read: `steward.household_do_over_status()`**, owner only (else `not_allowed`). Returns the steps in order: kind (`child`, `adult`, `household`, `owner`), budget id, the person's name (none for the Household budget), `clear` (true/false), and for steps the owner does (`child`, `household`, `owner`) nothing else, since the warning reads its numbers from `budget_reset_preview`. For an `adult` step it gives only the name and `clear`, never amounts or counts, so the owner learns nothing about a budget they can't see except whether it's clear. Budgets of archived or removed members, and archived budgets, are left out.
- **D-5. Phone.** On the Household screen, for the owner only (not on an Individual plan): a "Household do-over" button that opens the do-over screen. The screen:
  - Opens with what it is: **"Household do-over"**: "This resets every budget in the household, one at a time: children first, then other adults (they reset their own), then the Household budget, then yours. Everyone and every account, goal, category and allowance setup stays. Each step shows a warning first, and each reset can be undone until someone adds or approves a new entry."
  - Lists the steps, each with "Step N of M", the name, and Done or To do. Only the first step that isn't done can be opened; later ones wait.
  - A child step opens STEW-200's warning with the heading "Step 2 of 6: Kit's budget" above it and the red confirm "Reset Kit's budget".
  - An adult step says: "Step 3 of 6: Sam resets their own budget. Ask Sam to open Transactions on their phone and tap Reset budget at the end. This step is done once Sam's budget has no entries and every balance is 0." with **Check again**.
  - The Household step: "Step 5 of 6: the Household budget." then the warning: title "Reset the Household budget?", the archive and balance lines, what stays, "Every other parent will get a notice that you reset the Household budget.", the undo line; confirm **"Reset the Household budget"** and **Cancel**.
  - The owner step: "Step 6 of 6: your budget." then STEW-200's own warning; after it, "Your household do-over is done."
  - Undo stays where STEW-200 put it (the Transactions list) for each budget.

## Choices
- **B-1. An other adult who won't reset.** (a) The Household budget waits until every member's budget is clear (his "when it's only the owner's budget is left"). (b) The owner may skip an adult. **Default: (a).**
- **B-2. Where the do-over starts.** (a) A button on the Household screen, owner only. (b) A Menu item. **Default: (a)**: it is about the whole household and stays out of the everyday Menu.
- **B-3. Household budget reset outside the do-over.** (a) Only from the do-over screen (the Transactions list shows no Reset for the Household budget). (b) Also from the Transactions list once ready. **Default: (a)**, so it is never one click.

## Tests
- pgTAP: status refused for a non-owner; steps in order (minor, adults, household, owner) with names and `clear`; adult step carries no counts; archived/removed members left out; Household reset refused (`household_not_ready`) while a child or adult budget isn't clear, allowed once all are clear; refused for a non-owner parent (`not_allowed`); other parents get the notice; undo of the Household reset works and notifies; a step clear because the member reset it themselves shows done.
- Phone unit: step list and "Step N of M"; only the first open step can be opened; adult step text; Household warning lines; messages.

## Smoke test for Joseph
1. As the owner, open Household, tap Household do-over, read the opening text.
2. Step 1 (a child): read the warning, reset. It shows Done.
3. A step for another adult: ask them to reset theirs; tap Check again: Done.
4. Household budget step opens only now; reset it. Then your own. "Your household do-over is done."

## Review (coordinator, Dec 26)
OK to build with B-1 (a), B-2 (a), B-3 (a), plus one fix: "clear" can't be "no live entries", because an expected allowance created on payday after a reset would undo a finished step. Only active members count, so a removed member never blocks the Household step.

**Clear, as built:** every account and goal of the budget has a 0 opening balance, and either (1) its latest reset is not undone and no live manual or request entry was added since that reset (automatic entries such as an allowance don't count, the same rule as STEW-200's undo), or (2) it has no live entries at all (it never had any, or they were all deleted one by one; such a budget can't be reset because there is nothing to reset, so it counts as clear). Tested: a payday allowance after a child's reset keeps that step Done; a removed member never blocks the Household step.
- Build note (coordinator's note on PR 167): the undo line now reads "until someone adds or approves a new entry, or changes an account or goal", since a request a parent approves after a reset is a new entry that ends undo.
