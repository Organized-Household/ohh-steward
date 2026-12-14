# DIP — S5.3 Parent visibility switch with notice

| Field | Value |
|---|---|
| Story | S5.3 (Epic E5 People and household administration), Backlog Rev 2 |
| DIP ID | DIP-S5.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with B-1 (a) and D-3 accepted as a deviation (direct column update gated by the existing grant and RLS; no new function). Reviewer notes: a 0-row answer stays a refusal; {other parent} is the display name from people, never an email; the PR says People still renders through ShellPage. Story 12 of family-testing batch 2 (owner, Dec 13: "continue on with stories 11 to 20, the same strategy with holding Branch"). Needs no Stripe. |
| Sources | BACKLOG.md S5.3 (ACs 1 to 3, intent "Owner-only switch; the database rules from S2.4 do the hiding", scope boundary "Out of scope here: Per-budget sharing options"); PIB §6.2, A7 ("Parents see each other's budgets until the account owner turns it off"); PSDD FC-11, J7, screen table ("People and privacy (people list, places used, visibility switch) → People"); ATD §3.4, §3.5; DVP row 26 ("People screen switch for the owner only; call set_parent_visibility(); notice to the other parent; audit event; RLS reflects the change at once"), TC-5.3-1 to TC-5.3-3, VC-1–VC-9; Execution Manifest §5.3; migrations 20261212064000 (`households_visibility_notice` → `private.notify_visibility_change`), 20261212070500 (`grant update (parent_visibility)`, `households_owner_update`, `private.can_view_budget`), 20261212073000 (audit trigger writes `visibility_changed`), 20261213140000 (`my_budgets()` filters by `can_view_budget`); DIP-S2.3 D-10, DIP-S2.4 D-5, DIP-S5.6 D-7; coordinator note Dec 13 (every new screen through the (app) shell; phone taps in the PR) |

## What already exists
The database side of this story is already in place and tested:
- `households.parent_visibility` (default on), with `update (parent_visibility)` the only column a signed-in caller may change, and the policy `households_owner_update` letting only the household's owner save it. S2.4's tests already show a second parent, a child and another household's owner are refused, and the owner's change is saved.
- The trigger `households_visibility_notice` writes one `visibility_changed` notice to every other active parent when the value really changes (DIP-S2.3 D-10). S5.6 shows that notice on Home with the menu badge.
- The audit trigger writes a `visibility_changed` history entry with the old and new value and the person who made the change (S2.6 tests).
- `private.can_view_budget()` hides the other parent's personal budget while the setting is off and always shows the household budget to parents. The budget picker on Home, Accounts and Add spending all read `my_budgets()`, which filters by it, so a change shows on the next read.

What is missing for the ACs: the control on People, its confirm step, the read-only view for the other parent, and the messages. No database change is needed.

## Blocking Questions / Decisions Required

No question for the owner. B-1 was decided by the reviewer: (a).

### B-1. What the control says, and which way is "on" (AC1; reviewer)
The AC names the control "Privacy between parents" and J7 says the owner turns it "off" to hide the budgets. Read plainly, "privacy off" would mean "parents see each other", the opposite of J7. The database value is `parent_visibility` (on = parents see each other), and S5.6's notice already says "Joseph turned off parent visibility".
- **(a) Recommended:** a card headed "Privacy between parents", whose line states the current state in plain words and whose button names what it does: "Parents see each other's personal budgets." with "Stop sharing between parents", or "Parents don't see each other's personal budgets." with "Share between parents again". On and off then match the database and S5.6's notice, and nobody has to work out which way a switch means.
- (b) A switch labelled "Privacy between parents", where switched on means hidden (the inverse of `parent_visibility`). The notice wording from S5.6 would then read opposite to the switch.
- (c) Ask Joseph which wording he wants before building.

### D-1. Where it shows (AC1, AC3; People)
A new "Privacy between parents" card on People, below the people list and above the invites. People already renders through the (app) group shell (`ShellPage`, title "People", Back to My budget), so the card does too; no new screen.
- The account owner sees the state line and the button (B-1 a).
- Any other parent sees the same state line and "Only the account owner can change this." with no button (AC3).
- A child or other adult does not see the card; the setting is about parents' budgets only.
The viewer's role and owner flag come from `my_person()` (`loadMe`), which People already reads.

### D-2. Confirm, then save (AC1)
Pressing the button opens an inline confirm in the card, the same pattern as archiving an account:
- Turning off: "Stop sharing personal budgets between parents? You and {other parent} won't see each other's personal budgets. The household budget stays shared. {other parent} will get a notice." Buttons "Stop sharing" and "Cancel".
- Turning on: "Share personal budgets between parents again? You and {other parent} will see each other's personal budgets. {other parent} will get a notice." Buttons "Share again" and "Cancel".
- {other parent} is the display name of the other active parent from the people list; with two or more it is "the other parents"; with none the notice sentence is left out ("No other parent is in the household yet.").
"Stop sharing" or "Share again" saves with `update households set parent_visibility = <new> where id = <household id>` through PostgREST, returning the saved value. The trigger writes the notice and the audit trigger writes the history, so the phone writes nothing else. On success the card shows the new state and a notice banner ("Parents no longer see each other's personal budgets." or "Parents see each other's personal budgets again."). On failure, or if no row comes back, the state is left as it was and the banner reads "Couldn't change this. Check your connection and try again." for a network error, or "Only the account owner can change this." for a refusal (42501, or no row returned).

### D-3. DVP's `set_parent_visibility()`
DVP row 26 names a function. DIP-S2.3 D-10 moved the notice into a trigger and S2.4 already opened the owner's column update, so a function would only repeat the same update. The phone updates the column directly; RLS is the gate (FC-03). Recorded as a deviation from the DVP wording with the same result. Accepted by the reviewer.

### D-4. The pickers and Household totals (AC2)
No phone change: every budget list reads `my_budgets()`, and Home's `pickDefault` already falls back to the person's own budget when the one they had picked is no longer listed, so an owner looking at the other parent's budget when they turn sharing off lands on their own. Household totals is S6.6 (later in this batch); its DIP will read only budgets `can_view_budget` allows and say when one is left out (J6). This story adds the pgTAP proof that the switch, used through the API as the phone uses it, changes what `my_budgets()` returns at once.

### D-5. Reading the state
`loadPeople` already reads the household row (`plan, login_code`); it adds `id, parent_visibility`. A row without a boolean `parent_visibility` or an id is an error, as today for an unknown plan.

### D-6. No new build
Screen code and a lib change only. No app.json change and no new package; the phone takes it by EAS Update. I check both runtime fingerprints before the PR.

### D-7. Not built here
Per-budget sharing options (scope boundary); Household totals (S6.6); push notifications (S11.1); a history screen; changing the owner (S5.5); any change to grants, policies or triggers.

## Acceptance checks
- AC1: the owner presses "Stop sharing between parents", confirms, and the card shows the new state; the second parent then sees the S5.6 notice and badge; the history has a `visibility_changed` entry by the owner. The same the other way.
- AC2: with sharing off, the second parent's budget picker lists their own budget, the household budget and the children's, not the owner's; the owner's picker lacks the second parent's. With sharing on, both appear again.
- AC3: the second parent sees the card read-only with no button; an update sent as them is refused and nothing changes.

## Tests
- pgTAP `s5_3_visibility_switch.test.sql`: the owner's update through the API saves and returns the row; at once the second parent's `my_budgets()` drops the owner's budget and keeps the household and child budgets, and the owner's drops the second parent's; one unread notice for the second parent and none for the owner, a child or an other adult; one `visibility_changed` audit entry with the owner as actor; turning it back on restores both lists and writes a second notice and entry; saving the same value again writes neither; the second parent's update is refused (42501) and the value is unchanged; a child's and another household's owner's attempts change nothing.
- Vitest `lib/visibility.test.ts` (new lib `lib/visibility.ts`): state line and button wording for on and off; who sees the card and who sees the button (owner, other parent, child, other adult); confirm wording with one, two and no other parents; save sends the right value and household id; a refusal, an empty answer and a network error give the right message and keep the old state; `loadPeople` reads `parent_visibility` and rejects a row without it.
- Static shell test: People still renders through `ShellPage`; the new card lives inside it.
- Break checks: show the button to a non-owner; send the current value instead of the new one; treat an empty answer as success; drop the household id filter; each must fail a test.
- `pnpm run ci`, all pgTAP files locally, mobile tsc, eslint and vitest; fingerprints unchanged.

## Phone taps for Joseph (collected for the batch check)
1. As the owner: Menu, People. The "Privacy between parents" card says parents see each other's personal budgets. Press "Stop sharing between parents", then "Stop sharing". The card changes.
2. As the second parent: My budget shows the notice and the menu badge; the budget picker no longer offers the owner's budget; the household budget is still there.
3. As the second parent: Menu, People. The card shows the state with "Only the account owner can change this." and no button.
4. As the owner: turn sharing back on; the second parent gets a second notice and the owner's budget is back in their picker.

## Owner steps
None to merge beyond the usual batch approval.
