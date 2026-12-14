# DIP — STEW-118 (S11.2): History viewer

| Field | Value |
|---|---|
| Story | STEW-118 / S11.2 History viewer (E11). Batch 4. |
| DIP ID | DIP-STEW-118 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. **No data change**: read-only screen over the existing `audit_events` table (S2.6). Two choices (B-1, B-2) with defaults. |
| Sources | Backlog S11.2; DVP row 47, TC-11.2-1, TC-11.2-2; migrations `20261212073000_audit_history.sql` (table, append-only guard, read policy), `20261212100000_child_sign_in.sql`, `20261215020000_member_sign_in_kinds.sql`, `20261215035900_two_step_kinds.sql` (later kinds), `20261214200000_allowance_received.sql`, `20261215050000_transaction_splits.sql` (later tables); pgTAP `s2_6_audit_history.test.sql`; mobile `lib/menu.ts`, `lib/approvals.ts` (page pattern) |

## Today
- `audit_events` already holds the history rows: who (`actor_person_id`), what (`kind`, `table_name`, `row_id`), when (`created_at`), old and new values (`before`, `after`).
- Reading is already limited by the database (S2.6 AC3): only the household's **parents** read rows, and a row about a budget only when the parent can view that budget (S2.4). Children and other adults read **no rows**; `s2_6_audit_history.test.sql` (tests on `kid`, `kid9`, `uncle`) already proves this. Nobody can update or delete a row (append-only trigger), from any screen.
- The Menu already lists **History** for parents only, as "Coming soon" (no screen).

## Decisions
- **D-1. Screen and route (AC1).** New page `/history`, title "History", inside the shell (`ShellPage`, back to My budget, pull to refresh). The Menu row "History" gets its href; it stays parents-only.
- **D-2. Who may open it (AC2).** The page reads `my_person()` first. A child or other adult who reaches `/history` directly sees "Only parents can see history." and no rows are read. The database stays the real gate (D-Today); the page adds no rule.
- **D-3. Rows, newest first (AC1).** `audit_events` ordered by `created_at` descending, then `id`. Each row is a card with:
  - **what**, in plain words (D-4);
  - **who**: the actor's name from `people`; "You" when it is the reader; "No one signed in" when `actor_person_id` is null; "Someone no longer in the household" when the person can't be found;
  - **when**: date and time in the household's time zone, e.g. "Dec 14, 3:05 PM".
  - Raw `before`/`after` JSON is never shown; only the words in D-4.
- **D-4. Plain words for each kind.** `{name}` is the person the row is about (`row_id` on `people`), or the budget's name for budget rows.
  - visibility_changed: "Changed what parents can see"
  - owner_changed: "Changed the account owner to {new owner}"
  - role_changed: "Changed {name}'s role from {old} to {new}" (Parent, Member of the family, Child)
  - person_status_changed: "Removed {name}" when `after.deleted_at` is set; otherwise "Changed {name}'s status"
  - child_budget_edit: "{Added|Changed|Removed} {thing} in {budget name}", thing from `table_name`: an entry (transactions), a split (transaction_splits), an account (balance_records), a budget line (budget_lines), the allowance (allowance_schedules)
  - request_decided: "Approved a request to buy" / "Declined a request to buy" (from `after.status`)
  - pin_reset: "Reset {name}'s PIN"
  - password_set: "{name} set their password"
  - password_reset: "Reset {name}'s password"
  - two_step_removed: "Turned off two-step sign-in for {name}"
  - any kind added later: "Made a change" (so a new kind never breaks the page).
- **D-5. Read-only (AC3).** Cards have no buttons, swipe or long-press actions. The page calls no insert, update, delete or RPC that writes. A unit test checks the screen file has no write call.
- **D-6. How many.** 50 rows at a time; "Show older" loads the next 50 (B-1). Empty: "Nothing has been recorded yet."
- **D-7. Reads (client-reads check).** `audit_events`: id, kind, table_name, row_id, budget_id, actor_person_id, before, after, created_at. `people`: id, display_name (already listed). Budgets via the existing `loadBudgets`. The new `audit_events` columns are added to `b2_client_reads.test.sql`, which checks them against the grants.

## Scope
- Mobile only: `lib/history.ts` (+ tests), `app/(app)/history.tsx`, `lib/menu.ts` href. No migration, no web change, no native module. **Fingerprint unchanged**; ships over the air.

## Tests (DVP TC-11.2-1, TC-11.2-2)
- Unit: newest first; every kind's words; who (you, named, nobody signed in, unknown); time zone; not-parent state reads no rows; Show older; unknown kind; screen has no write calls.
- Integration: AC2 at the database is already covered by `s2_6_audit_history.test.sql` (child, child of 9, other adult read 0 rows); `b2_client_reads` covers the new columns.
- Phone tap (owner): open Menu → History as a parent; change a child's role or approve a request, pull to refresh, see the new row on top; sign in as a child and see no History row in the Menu.

## Choices for the reviewer
- **B-1. Paging.** (a) 50 at a time with "Show older" (D-6). (b) The newest 200 only. **Default: (a).**
- **B-2. Old and new values.** (a) Words only, with the values in D-4 (roles, new owner, approved or declined). (b) Also show amounts and names from `before`/`after` for budget edits. **Default: (a)**, as budget-edit values can hold a child's entry details the reader may already see elsewhere, and (b) needs more wording per table.
