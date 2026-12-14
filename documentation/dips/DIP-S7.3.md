# DIP — S7.3 Daily spending limit and "not approved"

| Field | Value |
|---|---|
| Story | S7.3 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 18 of family-testing batch 2. Execution Safety "Safe, Idempotent: Yes, test data only". One small migration (local and CI only; the AI never applies SQL to a hosted database). No Stripe, no new native module, no new environment variable. |
| Sources | BACKLOG.md S7.3 (ACs 1 to 4; Intent "A per-child daily limit with a visible marker when it's broken"; Do NOT implement "Blocking the child from logging"; Screen: "Allowance and limits; KidHome; Approvals (history)"); PSDD FC-22, FC-23, J8, J10; ATD §3.5 (daily-limit trigger); DVP row 33, TC-7.3-1 to TC-7.3-4; EverHome mockup (gold notice card under the header, "over his daily limit"); migrations 20261212064000 (daily_limits, minor trigger, notices), 20261212070500 (access), 20261213200000 (latest `set_transaction_approval`), 20261214160000 (precedent for a new notice kind); DIP-S2.3 D-8; DIP-S7.1 D-5; DIP-S7.2 D-1; DIP-S5.6; Execution Manifest §5.3 |

## What already exists
- **Table and access (S2.3, S2.4):** `daily_limits` (household, child, amount greater than 0 and at most 10,000.00; one row per child). The trigger `daily_limits_minor` refuses a row for anyone not under 18 (`minor_required`). Parents of the household may insert, update and delete; the child and parents read; a child (or other adult) writing is refused by RLS (tested in s2_4).
- **The marking (S2.3 D-8, S6.8):** `private.set_transaction_approval()` sets `approval_status = 'not_approved'` on the child's own live manual expense in their personal budget when the child is under 18, a limit exists, and the day's spending (household time zone; goal moves left out) goes over it. It records and never blocks. A child 18 or over is skipped (`is_minor`), so AC3 already holds in the database.
- **Child home (S7.1):** shows "Today you can spend $X more without asking" with a used / limit bar from the same rule (dated today or later in the household time zone, so it resets at midnight there). With no limit row the section is hidden.
- **Entries list (S6.4):** already shows "Not approved" on a marked entry, for the child and for a parent viewing the child's budget.
- **Notices (S5.6):** Home shows unread notices as cards with "Got it" and counts them in the menu badge. Kinds today: `visibility_changed`, `child_deleted_account`.
- **Allowance and limits (S7.2):** the per-child page (`/allowance-child?budget=…`) left a slot for the daily limit (DIP-S7.2 D-1).
- **Not built:** the Approvals screen with Requests history (S7.5, not in batch 2).

So what S7.3 adds is: the parent's screen to set, change and remove the limit (AC1), the parents seeing a not-approved entry on Home (AC2), and tests that pin all four ACs end to end.

## Blocking Questions / Decisions Required

One for the coordinator (it touches an AC's wording, so the coordinator decides whether Joseph needs to hear it) and two for the reviewer.

### B-1. "…and in Requests history" when Requests history doesn't exist yet (coordinator)
AC2 says parents see the not-approved entry "on Home and in Requests history". Requests history is part of the Approvals screen, which is S7.5 and not in batch 2.
- **(a) Recommended:** S7.3 delivers the Home half now (B-2) and the entry's "Not approved" mark in the child's entries list (already there). S7.5's DIP takes over the history half: when Approvals is built, its history lists not-approved entries beside decided requests. I add one line to the S7.3 PR and to my notes so S7.5 can't miss it. AC2's pgTAP checks the marking and the notice; the history check moves to S7.5.
- (b) Build a small read-only "Not approved" history list now under Allowance and limits, to be folded into Approvals later. More screen work now, and a second place to keep in step later.

### B-2. How parents see it on Home (reviewer)
- **(a) Recommended:** a notice. A new notice kind `over_daily_limit` (added like `child_deleted_account` in 20261214160000). An after-insert-or-update trigger on `transactions` inserts one notice for each active parent of the household when a row becomes `not_approved` (on insert, or on an update that changes it to `not_approved`, so an edit to an already-marked entry doesn't notify again). Payload `{transaction_id, budget_id, child_person_id, amount, occurred_on}`, checked by a constraint like the other kinds. Home's existing notice cards show it ("Sam spent over today's limit" / "$12.00 on Dec 13. Saved as not approved."), with "Got it" and a second button "See spending" that opens that child's entries (`/transactions?budget=…`). It counts in the menu badge like every notice. The child's name is read from `people` when shown (a deleted child reads as "Your child"). This matches the mockup's gold card under the header and reuses S5.6's read, dismiss and badge rules.
- (b) A live card on parent Home that queries not-approved transactions from the last 7 days across the children's budgets, with no dismiss. No migration, but it never goes away inside 7 days, doesn't reach the badge, and duplicates what S7.5's history will do.

### B-3. Does a change to the limit go into History (S2.6)? (reviewer)
History records a parent's edits in a child's personal budget (transactions, balance records, budget lines, and since S7.2 allowance schedules). `daily_limits` has no budget column and isn't in that list.
- **(a) Recommended:** leave it out for S7.3; the ACs don't ask for it, and the Standing Rule says to raise rather than add. Listed as a follow-up for the History story (S11.2).
- (b) Record it now as `child_budget_edit` against the child's personal budget (extends `audit_events_table_name` and `audit_record`, as S7.2 did).

## Decisions (no question needed)

### D-1. Daily limit section on the per-child page (AC1, AC3, AC4)
On `/allowance-child?budget=…`, under the allowance form, a "Daily limit" section inside the same `ShellPage`:
- Under 18 (the same test as Child home's `isUnder18` on the child's birth date): the current limit or "No daily limit", an amount field (greater than 0, at most 10,000.00, two decimals, the same check as the allowance amount), **Save limit**, and **Remove limit** when one exists (secondary button). Save inserts the row or updates its amount; Remove deletes it. A save that changes 0 rows is shown as "You can't change this limit."
- 18 or over, or no birth date: one line, "Daily limits are for children under 18," with no field. An old row left from before the child turned 18 is still listed with Remove only, because the database ignores it (AC3) and a parent may tidy it up.
- The page only lists children's budgets a parent can edit (S7.2), and the menu item is parents only, so a child never reaches it; the refusal itself is the database's (AC4).
- Text comes from `ALLOWANCE_TEXT` / a new `LIMIT_TEXT` in `lib/allowance.ts`; database errors map through one function (`minor_required` → "Daily limits are for children under 18.", others → "Couldn't save the limit. Try again.").

### D-2. Child home (AC1)
No change. It already shows what's left today and resets at midnight in the household time zone. Unit tests already cover `limitView`; a pgTAP check pins the reset (an expense dated yesterday, in the household time zone, doesn't count today).

### D-3. Menu
"Allowance and limits" keeps its link; the comment drops "S7.3 adds the daily limit". No new menu item.

### D-4. Not built here
Blocking the child from logging (story boundary); Requests history (S7.5, per B-1 (a)); asking to buy (S7.4); limits for anyone 18 or over; per-category limits; notifying the child.

## Acceptance checks
- AC1: a parent sets a limit for a child under 18; the child's live expenses that day count against it in the household time zone; an expense dated yesterday doesn't (pgTAP with fixed dates). Unit tests on the section's states and amount check; phone check.
- AC2: a child's expense that takes the day over the limit is saved (not blocked), has `approval_status = 'not_approved'`, and creates one `over_daily_limit` notice per active parent and none for the child or other adult; an edit to that entry creates no second notice; an expense under the limit creates none (pgTAP). Home shows the card (unit test on the notice wording; phone check).
- AC3: a child 18 or over with an old limit row logs over it: `not_needed`, no notice; inserting a limit for them is refused with `minor_required` (pgTAP).
- AC4: the child inserting, updating or deleting their own limit is refused, and the amount is unchanged afterwards (pgTAP).

## Tests
- pgTAP `s7_3_daily_limit.test.sql`, invented households only (DVP §4.2): the AC checks above, the notice payload constraint, and that the notice trigger function is not callable by clients. Existing files (s2_3, s2_4, s2_5, s6_8, s7_1) keep passing unchanged; if one counts notices, it is updated only where the new trigger changes the count, never weakened.
- `database.types.ts` gets the new enum value by hand in the generator's exact format (CI's drift check).
- Unit (Vitest): the limit section's logic in `lib/allowance.ts` (states, amount check, error mapping, save and remove calls), the new notice in `lib/notices.ts` (parse, wording, "See spending" link), and a static shell test that the section renders inside the page's `ShellPage` with no banner of its own.
- No E2E in CI (Playwright blocked); the PR lists the phone taps with an invented child.

## Owner steps
None for this story. The migration reaches the dev database through the normal CI path when the batch merges to dev. Joseph checks the limit and the Home card on the phone with the batch.
