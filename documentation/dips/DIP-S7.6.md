# DIP — S7.6 Daily job: allowance due days and the 18th birthday

| Field | Value |
|---|---|
| Story | S7.6 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 15 of family-testing batch 2. Execution Safety "Safe, Idempotent: Yes". No screen. Needs no Stripe, no new native module, no new environment variable. |
| Sources | BACKLOG.md S7.6 (ACs 1 to 4; "Intent: Time-based rules handled without a person"; Screen: none; Do NOT implement: purging old data); PSDD FC-21 ("daily job creates expected entries"), FC-33 ("Allowance due dates and the 18th-birthday switch (skipped for a child with no app access until first sign-in) (or computed on read; ATD decides)"), J8, J11; ATD C7 ("pg_cron job: hourly, create allowance expected entries that are due in each household's time zone"), §2 Scheduled ("pg_cron → `create_due_allowance_entries()` every hour"), I9 ("idempotent; a missed hour is caught up on the next run: it creates every due entry up to today in the household time zone"), DD-06 ("18th birthday computed on read inside `is_minor`; allowance expected entries created by an hourly pg_cron job, idempotent by (schedule, due date), using the household time zone"), TR-9 (pgTAP across midnight and a birthday), NFR-7; DVP row 30 ("pg_cron hourly create_due_allowance_entries(), idempotent, household time zone; age computed on read, no job; pgTAP for catch-up after a missed run and for the no-app child"), TC-7.6-1 to TC-7.6-4; migrations 20261212064000 (`allowance_schedules`, `allowance_entries` unique (schedule_id, due_date), `is_minor`, limit and request triggers), 20261212070500 (`parent_can_edit_child`, `can_edit_budget`, allowance policies: entries are read-only, "written by S7.2's and S7.6's functions"); S2.5 access suite (BD-1 to BD-4, NA-2, NA-3); Supabase dev project: pg_cron 1.6.4 already installed in `pg_catalog`; Execution Manifest §5.3 |

## What already exists
- **The 18th birthday is already computed on read (DD-06), so it needs no job.** `private.is_minor` compares the birthday with today in the household's time zone. `parent_can_edit_child` lets parents edit a child's budget while the child is under 18 or has never signed in. The daily-limit trigger and the purchase-request check stop applying once `is_minor` is false. S2.5 already pins the birthday in two far-apart time zones (BD-1 to BD-4) and the no-app child before and after first sign-in (NA-2, NA-3). AC2 and AC3 are therefore already true; this story adds S7.6's own tests for them (TC-7.6-2, TC-7.6-3) and changes nothing in those rules.
- `allowance_schedules` (amount, frequency, ISO weekday or day of month, start date, destination account, active) and `allowance_entries` (unique schedule and due date, `expected` or `received`) exist. Nothing creates entries yet. Parents can't create schedules from the phone until S7.2.
- pg_cron 1.6.4 is already installed on the dev database.

## Blocking Questions / Decisions Required

No question for the owner. Two for the reviewer.

### B-1. Allowance after a child turns 18 (reviewer)
Once a child who has signed in turns 18, parents can only view that budget, so they can't change or stop the allowance schedule. Neither can the child (schedules are parent-only). A job that keeps going would add an expected entry every week with nobody able to stop it. The ACs don't say.
- **(a) Recommended:** the job creates an entry only for a due date on which a parent could still manage the allowance: the child is under 18 on that day, or has never signed in. Entries already created stay as they are and can still be marked received. This follows the same rule as `parent_can_edit_child`, so a no-app child's allowance goes on after 18 until their first sign-in (AC3).
- (b) Keep creating entries while the schedule is active, whatever the age. Matches the ACs' words, but leaves an allowance that nobody can stop.

### B-2. How far back the first run goes (reviewer)
ATD I9 says the job creates every due entry "up to today". Nothing stops a schedule's start date from being months back.
- **(a) Recommended:** due dates run from the later of the start date and the day the schedule was saved (household time zone) up to today. A missed run is still caught up (every due day since saving), and saving a schedule never creates a pile of past entries.
- (b) From the start date, however far back.

## Decisions (no question needed)

### D-1. One job function (new migration `20261214180000_allowance_job.sql`)
`private.create_due_allowance_entries(p_now timestamptz default now()) returns integer`, `language plpgsql security definer set search_path = ''`, revoked from `public, anon, authenticated`. It inserts the missing expected entries for every due date and returns how many it created. `p_now` exists only so tests can set the clock; the job passes nothing.
- "Today" is `(p_now at time zone households.time_zone)::date`, per household (TR-9).
- Inserts use `on conflict (schedule_id, due_date) do nothing`, so two runs, or two at once, never create anything twice (AC1, AC4). An entry already marked received is never touched.
- Skipped: inactive schedules; budgets that are archived or deleted; a child who is not active or is deleted. The destination account's state doesn't matter here: an expected entry is not a transaction (S7.2 handles marking received).
- No table, column, policy, grant or trigger changes.

### D-2. Due dates
- **Weekly:** every date on or after the first day (B-2) whose ISO weekday is `day`.
- **Every two weeks:** the first date on or after the schedule's start date whose ISO weekday is `day`, then every 14 days. Anchored on the start date, so B-2's later first day doesn't shift the fortnight.
- **Monthly:** day `day` of each month; in a shorter month, its last day (day 31 is due Feb 28 or 29, Apr 30, and so on).

### D-3. The hourly run
Same migration: `create extension if not exists pg_cron with schema pg_catalog` (already there on dev, so a no-op), then `cron.schedule('create-due-allowance-entries', '5 * * * *', 'select private.create_due_allowance_entries()')`. Hourly at five past, so a household in any time zone, including half-hour ones, gets its entries within the first hour of the day. `cron.schedule` with a name replaces a job of that name, so re-running is safe. No second job for the birthday (DD-06).
- Note for later, not changed here: the September-era reset scripts (`supabase/reset/`) unschedule every pg_cron job. If the dev reset is ever run again, this migration's job goes with it.

### D-4. Not built here
Purging old data (Day 2). The allowance screen and marking received (S7.2). Showing expected allowance to the child (S7.1). Any change to the 18-year rules.

## Acceptance checks
1. A due allowance has exactly one expected entry after the job runs, in the household's time zone (AC1, TC-7.6-1).
2. A child who turns 18 today and has signed in: parents can only view the budget; a daily limit and a purchase request are refused; a spending entry is not marked "not approved" (AC2, TC-7.6-2).
3. A child who turns 18 today with no first sign-in: parents can still edit; after the first sign-in they can't (AC3, TC-7.6-3).
4. Running the job twice on one day creates nothing new and returns 0 (AC4, TC-7.6-4).

## Tests (pgTAP `s7_6_allowance_job.test.sql`, invented households only)
- Grants: nobody but the database owner can run the job; it is scheduled hourly under its name.
- Weekly, every-two-weeks and monthly due dates, including day 31 in February and April.
- Time zones: just before and just after midnight in two far-apart household time zones, with one fixed `p_now`.
- Catch-up after missed runs: a run three weeks later creates the three missed weekly entries, none twice.
- Idempotent: a second run returns 0; two runs leave one entry per due date; a received entry stays received.
- Skips: inactive schedule, archived budget, removed child, a day before the first day (B-2).
- 18th birthday (B-1): a signed-in child's entries stop at the birthday; a no-app child's continue.
- AC2 and AC3 pins as in acceptance checks 2 and 3.

## Owner steps
None. The migration reaches dev with the batch PR, through `db-dev.yml`, after Joseph's approval.
