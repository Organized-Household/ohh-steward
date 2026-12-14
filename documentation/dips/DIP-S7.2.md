# DIP — S7.2 Allowance: expected and received

| Field | Value |
|---|---|
| Story | S7.2 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 17 of family-testing batch 2. Execution Safety "Safe, Idempotent: Yes, received marking checked to run once". One migration (local and CI only; the AI never applies SQL to a hosted database). No Stripe, no new native module, no new environment variable. |
| Sources | BACKLOG.md S7.2 (ACs 1 to 4; Intent "Allowance as expected, then received"; Screen: "Allowance and limits (pattern: People list, AddSpending form); KidHome"); PSDD FC-21, J8 step 2 ("Allowance shows 'expected' on its day; when the money is in hand, taps 'I got it' and it's added"), screen list row "Allowance and limits (per child)"; ATD §2 (C7 job; `mark_allowance_received` named as an RPC), §3.2 (`allowance_schedules`, `allowance_entries`: unique (schedule, due date), "expected entries never count in a balance"), §3.6 (amount greater than 0, at most 10,000.00), DD-06, NFR-7, TR-9; DVP row 32, TC-7.2-1 to TC-7.2-4; KidHome mockup ("I got it", "Expected today. Tap when you have it.", "Received today. Added to your money."); migrations 20261212064000 (tables, `transaction_source` 'allowance' must be income), 20261212070500 (parents write schedules, everyone with the budget reads, entries read-only), 20261212073000 (history), 20261214180000 (S7.6 job); DIP-S7.1 B-1 (a); DIP-S7.6; Execution Manifest §5.3 |

## What already exists
- Tables: `allowance_schedules` (amount, frequency weekly / every_two_weeks / monthly, day, start_date, destination_record_id, active) and `allowance_entries` (schedule, due date, status expected / received, received_transaction_id, received_by; unique (schedule_id, due_date)). An entry has **no amount**: today it is read from the schedule.
- Access: a parent who can edit the child's budget (`can_edit_budget`, so under 18) may insert and update a schedule; a child or other adult cannot (policies check `role = 'parent'`). Everyone who can view the budget reads schedules and entries. Entries have no insert or update grant for anyone.
- The hourly job (S7.6) creates every due expected entry from the later of the start date and the day the schedule was saved (`created_at`), up to today in the household's time zone.
- Child home (S7.1) shows each active schedule's latest due entry, read-only, with no "I got it" (DIP-S7.1 B-1 (a)).
- Transactions: `source` cannot be set by a client (no column grant); the check `source <> 'allowance' or direction = 'income'` already exists. Balances come from transactions only, so an expected entry already counts in no balance.
- History (S2.6): a parent's insert, update or delete in a child's personal budget is recorded for `transactions`, `balance_records` and `budget_lines`, but **not** for `allowance_schedules`.
- The menu has "Allowance and limits" for parents with no link yet (S7.2, S7.3).

## Blocking Questions / Decisions Required

No question for the owner. Four for the reviewer.

### B-1. Where an entry's amount comes from (reviewer, raised in PR 56)
Today an expected entry shows the schedule's current amount, so raising the allowance from $10 to $15 would turn last Saturday's unreceived $10 into $15.
- **(a) Recommended (the reviewer's leaning):** store the amount on the entry when it's created. The migration adds `allowance_entries.amount numeric(12,2) not null` (range as §3.6), fills existing rows from their schedule, and the S7.6 job copies `s.amount` into each new entry. An expected entry keeps the amount that was due that day; `mark_allowance_received` pays the entry's amount; Child home reads the entry's amount (a small change to `lib/child-home.ts`).
- (b) Keep reading the schedule's current amount; a change applies to entries not yet received.

### B-2. A change to the schedule must not create back-dated entries (reviewer)
The S7.6 job creates every due date from the later of `start_date` and `created_at`. If a parent changes a weekly Saturday allowance to Monday, or turns a schedule off and on again, the next hourly run would create an expected entry for **every past Monday** since the schedule was first saved. That would be a lot of "money" the child never had.
- **(a) Recommended:** add `allowance_schedules.entries_from date not null`, set by a trigger to today (household time zone) on insert and whenever `frequency`, `day`, `start_date` or `active` (to true) changes; it is not writable by clients. The job uses `greatest(start_date, entries_from)` in place of `greatest(start_date, created_at)`. Existing schedules get `entries_from` = the date they were saved, so the job's behaviour for them is unchanged. Expected entries already created stay as they are (the child is still owed them); a parent who wants one gone can tell us later (no delete in this story).
- (b) Leave the job as is and stop parents changing frequency or day once saved (they make a new schedule instead). Simpler SQL, clumsier for parents.

### B-3. Which account the allowance goes into (reviewer)
The schedule has a `destination_record_id` in the child's budget.
- **(a) Recommended:** the parent picks from the child's live **accounts** (not goals); the default is the child's main spending account. When the child or parent taps "I got it" / "Mark received" and the chosen account has since been archived or deleted, the money goes to the child's live main spending account instead, and the entry still records it once; only when there is no live main spending account either is it refused ("Pick an account for this allowance first.").
- (b) Accounts or goals may be picked; an unusable destination is always refused.

### B-4. One schedule per child (reviewer)
The table allows several schedules for a child.
- **(a) Recommended:** the screen shows and edits **one** schedule per child: "Set up allowance" creates it, after that the same form edits it, and "Stop allowance" / "Start again" flip `active`. No database rule is added (Standing Rule); the screen picks the child's newest schedule.
- (b) Allow several schedules per child (a list per child with Add).

## Decisions (no question needed)

### D-1. "Allowance and limits" screen (AC1, AC4)
- Menu row "Allowance and limits" (parents only, as today) links to `/allowance`, rendered through the `(app)` shell's `ShellPage` (banner, menu and footer fixed).
- **List** (People list pattern): each active child in the household who is under 18, with one line: "Allowance, $10 every Saturday" or "No allowance yet". Children 18 and over are listed greyed with "18 or older: they manage their own money" (their budget is read-only to parents, so the database would refuse a change).
- **Per child** `/allowance/[personId]` (AddSpending form pattern): amount, how often (Every week, Every two weeks, Every month), the day (Monday to Sunday, or 1 to 31 with "Paid on the last day in shorter months" for 29 to 31), starts on (date, default today), into which account (B-3), and Save. Under the form: Stop allowance / Start again, then the history list (D-5).
- Writes go straight to `allowance_schedules` with the parent's own session (supabase-js, RLS decides, ATD §2 "ordinary write"). Error codes from the database map to plain messages; a refused write shows "Only a parent can change this allowance."
- Amount rules match the table check (more than $0, at most $10,000.00), validated on the phone first.
- S7.3 adds the daily limit section to the same per-child page; S7.2 leaves a slot for it and builds nothing of it.

### D-2. History records the schedule (AC1)
Add `allowance_schedules` to S2.6's child-budget history: a new case in `private.audit_record` (amount, frequency, day, start_date, destination_record_id, active) and an `after insert or update` trigger using the existing `private.audit_child_budget_edit()`. It writes `child_budget_edit` rows with the parent as actor, exactly like the other child-budget tables. `entries_from` is not recorded (it is derived).

### D-3. `mark_allowance_received(p_entry_id uuid)` (AC3)
- A `SECURITY DEFINER` SQL function with `search_path = ''` and its checks at the top, as ATD §2 names it. Granted to `authenticated` only.
- Allowed for: the child who owns the entry's budget, or a parent for whom `can_edit_budget(entry.budget_id)` is true. Anyone else gets `not_allowed` (nothing is revealed about entries they can't see).
- Locks the entry row (`for update`). If it is already received it returns the existing transaction id and creates nothing (**once**, also when two taps race). Only `expected` entries with `due_date <= today` (household time zone) can be received.
- Creates one income transaction in the child's budget: amount = the entry's amount (B-1), account = the schedule's destination or the fallback (B-3), `source = 'allowance'`, description "Allowance", no category, `occurred_on` = today in the household's time zone (the day the money was in hand). `created_by` is set by the existing trigger from the caller, so history shows who marked it, and a parent's marking is recorded by the S2.6 trigger.
- Sets the entry to received with `received_transaction_id` and `received_by` (the caller's person id), in the same database transaction.
- Returns `{status: 'received' | 'already_received', transaction_id}`; errors are `not_found`, `not_allowed`, `not_due`, `account_required`.

### D-4. "I got it" on Child home (AC2, AC3)
The S7.1 allowance row gets the mockup's gold "I got it" button on an expected entry: text "Expected today. Tap when you have it." (or "Expected Dec 12. Tap when you have it."). Tapping calls `mark_allowance_received`, then reloads the page: the row reads "Received today. Added to your money." and "Your spending money" goes up. A failure keeps the button and shows "Couldn't mark it. Check your connection and try again." When several entries are expected (a missed week), the row shows the oldest first, so each tap receives one.

### D-5. History of expected and received (DVP row 32 step 3)
On the per-child page, the last 12 entries newest first: "Sat Dec 12, $10, Expected" with a **Mark received** button for a parent (the same function), or "Sat Dec 5, $10, Received Dec 6 by Leo".

### D-6. What a received allowance becomes
The income is an ordinary entry afterwards, under the rules every entry already has (the child or a parent can edit or delete it; S2.6 history records a parent's change). If it is deleted, the allowance entry stays received; marking it again is refused. No new rule is added (Standing Rule).

### D-7. Not built here
The daily limit (S7.3); deleting or skipping an expected entry; paying money anywhere outside the app (story scope boundary); allowances for budgets other than a child's personal budget.

## Acceptance checks
- AC1: a parent saves an amount, frequency, day and start date for a child: the schedule is saved and a `child_budget_edit` history row records it (pgTAP; unit tests on the form; phone check).
- AC2: when a due day arrives (job run with a fixed "now"), an expected entry exists with the schedule's amount, Child home shows it, and `balance_record_totals` is unchanged (pgTAP; unit test on the row; phone check).
- AC3: the child, and separately a parent, mark it received: exactly one income transaction with `source = 'allowance'` is created and the account's balance goes up by the amount; a second call returns `already_received` and creates nothing (pgTAP).
- AC4: a child (and an other adult) inserting or updating a schedule is refused; a parent of an 18-or-older child is refused too (pgTAP; the screen never offers it).
- B-2: changing the day, or stopping and starting again, creates no back-dated entries (pgTAP with a fixed "now").

## Tests
- pgTAP `s7_2_allowance.test.sql`, invented households only (DVP §4.2): the AC checks above; amount stored on entries and kept after a schedule change (B-1); `entries_from` set by the trigger and not writable by a client (B-2); destination fallback and `account_required` (B-3); `not_allowed` for a sibling, the other adult and another household's parent; `not_due` for a future entry; a race (two calls) gives one transaction. The S7.6 test keeps passing; any expectation it has on columns is updated only where the new column changes it, never weakened.
- Unit (Vitest): `lib/allowance.ts` (schedule text "every Saturday", day choices per frequency, amount validation, error messages, history rows) and the Child home row with its button; static shell test for the two new screens (inside `ShellPage`, no banner of their own).
- No E2E in CI (Playwright blocked); the PR lists the phone taps with an invented child.

## Owner steps
None for this story. The migration reaches the dev database through the normal CI path when the batch merges to dev. Joseph checks the allowance on the phone with the batch.
