# DIP — S5.7 Children's birth month and year only

| Field | Value |
|---|---|
| Story | S5.7, E5 People and household administration (OWNER_CHANGES.md OC-10; Jira STEW-136). Batch 3, second story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S5.7 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14: B-1 (a), B-2 (a), B-3 (a), B-4 (a), with three build notes: find every reference (functions, grants, the client-reads list); drop the old date signatures and prove the new ones keep the same grants; test `is_minor` and the allowance stop in the household time zone, the day before `adult_from` and on it, in Kiritimati and Pago Pago. Build note: `private.minor_on(birth_month, day)` holds the under-18 rule so the day before and the day itself can be tested directly; `is_minor` calls it with the household's today. |
| Sources | OC-10 (owner's words, Dec 14: "you don't think month/year could pose some difficulties later? The idea is not to have any PII at all... but if month/year is not considered a critical PII, then let's go with that."); owner Dec 14: "I noticed that when you add a child, it still asks for full birthdate"; DIP-S2.3 D-4 (`private.is_minor`, household time zone); DIP-S5.2 B-4, B-5 (birth date rule and the three number fields); DIP-S5.1 (child invites carry a birth date); DIP-S7.6 B-1 (allowance stops at the 18th birthday); batch-2 fix `20261214215000_people_minor_reads.sql` (the phone gets `is_minor`, never the date) |

## What is already there
- `public.people.birth_date date`, required for children and forbidden for adults (`people_birth_date_only_for_children`). Signed-in callers can't select it (column grant in `20261212070500_access_rules.sql`); the phone only ever gets `is_minor` from `my_person()` and `household_people()`.
- `private.invites.birth_date date`, same rule, copied into `people` when a child accepts an email invite (S5.1).
- Every 18+ rule reads the date in two places only:
  - `private.is_minor(person)`: child, and today in the household's time zone is before `birth_date + 18 years`. Parent access to a child's budget (access rules), parent goal moves, "Delete for good" and the adult-child rules in remove and hand-off, the daily limit and the phone's `is_minor` all go through it.
  - `private.create_due_allowance_entries`: for a child who has signed in, stops expected allowance at `birth_date + 18 years` (S7.6, S7.2).
- Checks on the date: the `people_child_birth_date` trigger and `private.check_new_child` / `private.check_new_invite` refuse a date after today or more than 25 years ago (`birth_date_out_of_range`).
- Add a child (phone) asks Year, Month and Day as three number boxes and sends `birthDate: 'YYYY-MM-DD'` to `POST /api/people/add-child` (username and PIN, no access) or to `create_invite` (email child). `packages/shared` checks it (`birthDateFromParts`, `checkAddChild`, `checkInvite`).
- The web has no child form; registration asks no birth date (S4.6).
- Only dev holds children today (invented test data); prod is paused with no users.

## Blocking Questions / Decisions Required

### B-1. How the month and year are stored
- **(a) Recommended:** one column `birth_month date` that is always the 1st of the month (`check (extract(day from birth_month) = 1)`), on `people` and on `private.invites`, replacing `birth_date`. A full day can't be stored (the check refuses it), the date maths for the 18+ switch stays one line, and the column grant stays as it is (the new column isn't granted to anyone, like `birth_date` today).
- (b) Two small number columns, `birth_year` and `birth_month` (1 to 12). Reads more literally, but every rule has to rebuild a date from the two, and the "both or neither" and range rules need more checks.

### B-2. The day the 18+ switch happens
With no day stored, the app can't know the exact 18th birthday, only the month.
- **(a) Recommended:** the 1st of the month after the 18th birthday month. A child born in March 2009 is treated as under 18 until April 1, 2027. Nobody under 18 is ever treated as an adult; the cost is that a new adult keeps the child rules (parent access and edits, the daily limit, expected allowance) for up to one extra month.
- (b) The 1st of the birth month itself (March 1, 2027 in the example). A child can be treated as 18 for up to a month before they are.
- (c) The last day of the birth month. Same trade-off as (a), up to one day sooner.
All in the household's time zone, as today.

### B-3. Rows that already exist
- **(a) Recommended:** the migration keeps year and month and drops the day (`date_trunc('month', birth_date)`) for every child in `people` and every child invite, then drops `birth_date`. After it runs, no full birth date is stored anywhere. Dev only, invented data.
- (b) Clear existing children's dates and ask parents to enter month and year again. Needs a new prompt for data that exists only on dev.

### B-4. What the phone sends
- **(a) Recommended:** the phone and the API send `birthYear` and `birthMonth` as numbers; there is no day field in any request. The server and database build the 1st of the month themselves. The old `birthDate` field is refused, so an older app (none is installed outside the family's test phones, which update by OTA) can't send a full date that gets stored.
- (b) Keep sending `birthDate: 'YYYY-MM-01'`. Fewer changes, but the request shape still looks like a full date.

## Decisions (assuming (a) for B-1 to B-4)

### D-1. The database (one migration)
1. `people`: add `birth_month date`, fill it from `date_trunc('month', birth_date)`, drop the old check and trigger, drop `birth_date`, add `people_birth_month_only_for_children` (child ⇔ not null) and `people_birth_month_first_day` (day = 1). Same on `private.invites`.
2. One helper, `private.adult_from(p_birth_month date) returns date` = `p_birth_month + interval '18 years 1 month'` (B-2 (a)), immutable, no grants. `private.is_minor` becomes: child, and today in the household's time zone is before `private.adult_from(birth_month)`. `create_due_allowance_entries` stops at `private.adult_from(birth_month)`. Both keep their signatures, so nothing that calls them changes.
3. Range rule (trigger and both check functions): the month may not be after the current month and not more than 25 years before it, in the household's time zone. Error code stays `birth_date_out_of_range`, so the phone's message mapping keeps working.
4. `prepare_add_child`, `create_child`, `check_new_child`, `check_new_invite` and `create_invite` take `p_birth_year integer, p_birth_month integer` in place of `p_birth_date date` (drop and re-create; grants re-applied exactly as before: `prepare_add_child` and `create_invite` for `authenticated`, `create_child` for `service_role`, the private checks to no one). A month outside 1 to 12 or a year that isn't four digits is refused `birth_date_out_of_range`. `accept_invite` copies `birth_month`.
5. Comments on the changed functions and columns say month and year only (owner, OC-10).

### D-2. Shared and server code
- `packages/shared`: `birthMonthFromParts(year, month)` replaces `birthDateFromParts` (returns `{ year, month }` or null); `checkAddChild` and `checkInvite` take `birthYear` and `birthMonth` and refuse a body that has `birthDate`. The error field is renamed `birthMonth`, so the phone's message sits under the new fields. Message: "Enter their birth month and year." and, for the range, "Enter a birth month that isn't in the future and is less than 25 years ago."
- `apps/web/lib/add-child.ts`: passes `p_birth_year` and `p_birth_month`.
- `database.types.ts`: the five functions' Args updated (alphabetical); `people` Row loses `birth_date`, gains `birth_month`.

### D-3. Add a child on the phone
The Birth date row becomes **Birth month and year**: a Month box and a Year box (numbers, same style as today), no Day box. Same for the email-invite path on the same screen. Everything else on the screen stays as it is. The screen still renders through the app shell's `ShellPage`.

### D-4. Tests
OC-10 asks that every existing 18+ test still passes on the new fields. No test is removed or skipped; the changes are:
- Every pgTAP file that inserts a child moves from `birth_date` to `birth_month` (the 1st of a month), with the same expectations.
- The day-precise birthday tests (S2.5 BD-1 to BD-4 in Kiritimati and Pago Pago, S2.3's "after the 18th birthday", S7.6's "entries stop at the 18th birthday") keep the same cases at the new switch day: under 18 the day before `adult_from`, 18 on `adult_from`, in both time zones; S7.6's dates move to the matching month boundary.
- New pgTAP `s5_7_birth_month.test.sql`: no `birth_date` column left on `people` or `private.invites`; a day other than the 1st is refused; existing rows keep their year and month after the migration; `adult_from` for B-2; the range rule at month level (this month allowed, next month refused, 25 years ago allowed, one month more refused); the re-created functions' grants and `security definer`, `search_path = ''`; a full date sent the old way can't reach the table (old signatures gone).
- Vitest: shared `birthMonthFromParts` and the two checks (good month and year, month 0 and 13, two-digit year, a body with `birthDate` refused); phone `people.test.ts` and `invites.test.ts` send `birthYear`/`birthMonth`; web `add-child.test.ts` passes them to the RPC; the add-child screen source has no Day field.

### D-5. Ships by OTA
TypeScript and one migration; no new native module. Fingerprints stay Android 522c6149… and iOS cbb8d83b…. The migration reaches dev with the batch.

### D-6. Not built here
Adults' ages (they have none stored; the owner's 18+ statement is S4.6); showing a child's age anywhere; owner-made logins (S3.7).

## Acceptance checks
| Goal (OC-10) | How it's shown |
|---|---|
| No full date stored anywhere | pgTAP: no `birth_date` column; day must be 1; migrated rows keep year and month |
| 18+ switches move to the new fields | pgTAP: is_minor, parent access, daily limit, goal moves, remove and hand-off, and allowance-stop tests all pass on `birth_month` |
| Add a child asks month and year only | Vitest: no Day field; request has `birthYear` and `birthMonth` only |

## Phone taps (for the PR)
1. Menu, **People and privacy**, **Add a child**: the form shows Month and Year, no Day.
2. Add "Test Kid", month 3, year 2015, Username and PIN: added as before.
3. Try month 13, or next month of this year: a message under the fields, nothing added.
