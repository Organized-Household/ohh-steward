# DIP — STEW-111 (S9.1): Learning signals report

| Field | Value |
|---|---|
| Story | STEW-111 / S9.1 Learning signals report (E9). Batch 4. |
| DIP ID | DIP-STEW-111 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. **Read only**: one migration adding one report function that clients can't call, one saved query file, one pgTAP file. No app change. Four choices with defaults. |
| Sources | Backlog S9.1; PIB M1 to M3 (targets: 3 of 4 weeks logged; a goal reached within 3 months; 80% of days within the limit); S6.8 goals (`balance_records` kind goal, `target_amount`, `balance_record_totals`); S7.3 daily limit (`daily_limits`, `transactions.approval_status = 'not_approved'` set by `private.set_transaction_approval`); `transactions.created_by`, `transfer_id`; `supabase/README.md` (no SQL by hand from the AI; CI applies migrations) |

## Today
- The data for all three signals is in the database: entries (`transactions`, with who entered them and when), goals with targets and balances, and each child's daily limit. An entry a child makes that takes the day over the limit is marked `not_approved` by the database at the time it is saved.
- Nothing reads them together. PIB: "The learning signals are read from the database by the owner in v1 (a simple report or query)."

## Decisions
- **D-1. Where it lives (B-1).** A function `private.learning_signals()` in a new migration, plus `supabase/reports/learning-signals.sql`, the saved query the owner pastes into the Supabase SQL editor. The file opens a read-only transaction, selects from the function and rolls back. The function is `stable` and `security invoker`, so Postgres itself refuses any write inside it, and it runs with the rights of whoever calls it (the owner in the SQL editor). Execute is revoked from public, anon and authenticated: no app or client can call it, and the private schema isn't exposed by the API.
- **D-2. One row per child (AC1, AC3).** Every child under 18 (D-8 3) in every household, ordered by the two labels. Columns: `household_label`, `child_label` (D-8 1), then the figures in D-3 to D-5. A child with nothing yet gets zeros, never nulls or an error (every count is `coalesce`d; no division).
- **D-3. M1 weekly logging (B-2).** `weeks_with_entry`: Monday-to-Sunday weeks, in the household's time zone, in which the child entered at least one live entry themselves (`created_by` is the child, not deleted, moves between their own accounts left out). `weeks_counted`: weeks from the week the child was added to this week, both counted, so the owner can read "3 of 4".
- **D-4. M2 goals reached.** `goals_reached`: the child's goals (in their own budget, not deleted; archived ones still count) whose current balance is at or above the target. `goals_total`: all such goals.
- **D-5. M3 days within the limit (B-3).** Counted only for a child with a daily limit, from the day it was set to yesterday (today isn't over), in the household's time zone. `days_within_limit`: those days with no live `not_approved` entry. `days_counted`: those days. A child with no limit shows 0 and 0. An over-limit entry that a parent later marks approved is no longer `not_approved`, so its day stops counting as an over day (reviewer note).
- **D-6. Read only (AC2).** No insert, update, delete or DDL in the function or the file. pgTAP checks the function is `stable`, that clients can't execute it, and that running it leaves every table's row count unchanged.
- **D-7. Periods within budget (B-4).** M3 also names "75% of periods within budget", which the story's AC leaves out. Not added unless the reviewer picks (b).
- **D-8. Reviewer conditions (approved with B-1 to B-4 all (a)).**
  1. No names and no birth month in the output. Each child and household shows only an opaque label: `child-` or `household-` followed by the first 8 characters of the md5 of the person or household id. Joseph's rule is no PII, and the report may one day run on real families.
  2. Execute on `private.learning_signals()` is revoked from public, anon and authenticated; pgTAP checks that a signed-in client can't call it.
  3. Deleted people are left out, and only children under 18 by the birth-month rule (`private.is_minor`) are listed. Households have no soft delete today (a deleted household has no rows left), so nothing more is needed there; if one is added later, this report must leave it out too.
  4. The saved `.sql` file opens with a comment: read only, run on dev until REL-1, and nothing gets copied out of the editor.

## Scope
- Migration `20261215110000_learning_signals.sql`: `private.learning_signals()` and its grants.
- `supabase/reports/learning-signals.sql` and a short "Reports" section in `supabase/README.md` saying how the owner runs it (dev SQL editor; never from the AI).
- pgTAP `stew111_learning_signals.test.sql`. No generated-type change (private schema). No app, web or native change.

## Tests (pgTAP, invented data)
- A child who entered things in 3 of the last 4 weeks (plus a deleted entry, a parent's entry and a goal move in the 4th week, none of which count) shows 3 weeks with an entry.
- Two goals, one at its target and one below: 1 of 2. A deleted goal isn't counted.
- A limit set 5 days ago with one over-limit day: 4 of 5 days (yesterday back). An over-limit entry later deleted doesn't count.
- A second child with nothing at all: every figure 0, no error (AC3). A child from another household is listed under its own household label. A deleted child and an 18+ child aren't listed. No name or birth month appears in any column.
- The function is stable, not callable by anon or authenticated, and running it changes no row count (AC2).

## Choices for the reviewer
- **B-1. Where the report lives.** (a) A private function plus a saved file that calls it (D-1); pgTAP can test it on invented data. (b) Only the saved SQL file, with the logic inside it; tested by a new CI step that loads invented data. **Default: (a)**, it is tested the same way as everything else.
- **B-2. What counts as logging.** (a) Entries the child entered themselves, by the week they entered them. (b) Any entry in the child's budget, by its date. **Default: (a)**: M1 is about the child's habit.
- **B-3. What counts as a day within the limit.** (a) A day with no entry marked over the limit when it was saved (keeps the past as it was, even after the limit changes). (b) Each day's spending recomputed against today's limit. **Default: (a).**
- **B-4. Periods within budget.** (a) Leave out, as the story's AC does. (b) Add `periods_within_budget` and `periods_counted` (ended months whose spending stayed at or under the planned Money out). **Default: (a).**
