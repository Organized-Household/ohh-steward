# DIP — S7.1 Child home

| Field | Value |
|---|---|
| Story | S7.1 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 16 of family-testing batch 2. Execution Safety "Safe, Idempotent: Yes, read-only screen". Needs no Stripe, no new native module, no new environment variable, no migration. |
| Sources | BACKLOG.md S7.1 (ACs 1 to 3; Intent "A plain, child-friendly home that only reads the child's own data"; Screen: KidHome); S7.2 AC2/AC3 and S7.3 AC1 (what they add to Child home); PSDD FC-14, FC-21, FC-22, A6 ("+" alongside menu on Main and KidHome), J8; DVP row 31 ("Child home: own budget only, left to spend today, expected allowance; Ask to buy entry point; plain words and states"), TC-7.1-1 to TC-7.1-3; KidHome mockup on the "OHh Steward mockups" canvas (Evergreen); DESIGN_DIRECTION.md; migrations 20261212064000 (`daily_limits`, `allowance_schedules`, `allowance_entries`, `is_minor`), 20261212070500 (read policies), 20261213200000 (daily-limit trigger's "used today" rule); app shell (DIP-UX7, UX8); Execution Manifest §5.3 |

## What already exists
- A child who signs in lands on Home, which today shows the parent-style budget page (S6.2: left to spend for the month and categories) for the child's own budget. The database already limits a child to their own budget: `can_view_budget` gives a child only their personal budget, and `daily_limits_read` only their own limit (S2.4, S2.5).
- Every number the KidHome mockup shows can already be read: accounts and their balances (`balance_record_totals`, S6.7), goals (S6.8), entries (S6.4), the daily limit row, allowance schedules, and the expected entries the hourly job now creates (S7.6).
- Add spending opens for a given budget (S6.3, `addSpendingHref`). Ask to buy has no screen yet (S7.4, story 20 of this batch). Marking an allowance received has no function yet (S7.2).

## Blocking Questions / Decisions Required

No question for the owner. Three for the reviewer.

### B-1. The allowance and today's-limit parts of the mockup (reviewer)
The KidHome mockup shows "Today you can spend $7 more without asking" with a bar, and an allowance row with an "I got it" button. S7.1's ACs only say "matches the KidHome mockup", while showing what's left today is S7.3 AC1, and the expected entry and marking it received are S7.2 AC2/AC3. DVP row 31 puts "left to spend today, expected allowance" in S7.1.
- **(a) Recommended:** S7.1 draws both parts, read-only, from what already exists: the limit line shows when the child has a limit and is under 18; the allowance row shows each active schedule with its latest due entry ("Expected today" or "Received Dec 12"). No "I got it" button until S7.2 adds the function that marks it received; S7.2 then adds the button and S7.3 the parents' limit screen. Nothing is drawn that can't work yet.
- (b) Leave both parts out of S7.1; S7.2 and S7.3 add them.

### B-2. "Ask to buy" before S7.4 (reviewer)
- **(a) Recommended:** the button is drawn as in the mockup but dimmed, labelled "Ask to buy" with "Coming soon" under it, not pressable, the same way the menu shows rows from later stories. S7.4 gives it its link.
- (b) Hide it until S7.4.

### B-3. Which money is "Your spending money" (reviewer)
A child's budget starts with one main spending account (`is_main_spending`) and can have more accounts and savings.
- **(a) Recommended:** the current balance of the child's live main spending account, the same account the Accounts screen already labels "Spending money" (S6.7). With no live main spending account the hero shows "No spending money account yet" in place of the amount.
- (b) The total of every live account and savings in the budget.

## Decisions (no question needed)

### D-1. Who gets Child home
Home reads `my_person()` (already used by the shell and menu). Role `child` gets Child home; parents and other adults keep today's budget page unchanged. A child of 18 or over is still a child in the household and gets Child home, without the limit line (D-5). The notices cards (S5.6) stay at the top for everyone. The page renders through the (app) group shell (`ShellPage`), title row "Hi {first name}".

### D-2. Only the child's own budget
Child home reads only the budget `my_budgets()` marks as the person's own (`is_mine`); no budget picker. Every read is a normal client read under the caller's rights, so the database rules decide (AC3). No new function, view, policy or grant.

### D-3. Layout (KidHome mockup, Evergreen tokens from packages/shared)
Top to bottom: the dark card with "Your spending money", the amount, and the limit line and bar (D-5); the allowance row(s) (D-6); the goal card (D-7); the two buttons "I spent money" and "Ask to buy"; "Lately" with recent entries (D-8). Sizes follow DESIGN_DIRECTION.md where it differs from the mockup (DIP-S1.4 D-5). The shell's "+" stays, as on every Home (PSDD A6), and opens Add spending for the child's budget.

### D-4. "I spent money" (AC2)
Opens Add spending with the child's budget already picked (`addSpendingHref(budgetId)`), the same screen "+" opens.

### D-5. Today's limit line (only with B-1 (a))
Shown when the child has a `daily_limits` row and is under 18 today in the household time zone (birth date read from the child's own `people` row; no birth date means not under 18, as `is_minor` says). Used today follows the daily-limit trigger's rule exactly: the budget's expenses that aren't deleted and aren't goal moves, dated today or later in the household time zone. Texts: "Today you can spend $X more without asking." and "$A of $B used today"; at or over the limit: "You've used today's $B. Ask before you spend more." This is display only; the trigger still decides "not approved".

### D-6. Allowance row (only with B-1 (a))
One row per active schedule on the child's budget: "Allowance, $10" (the schedule's amount; entries have no amount of their own) and its latest entry due today or earlier: "Expected today" / "Expected Dec 12" (amber), or "Received Dec 12. Added to your money." (green). A schedule with no due entry yet shows "Starts Dec 19" when its start date is in the future, else "Nothing due yet". Expected entries are never added to any amount on the page (S7.2 AC2).

### D-7. Goal card
The first live goal in the order the Savings goals screen uses (`sortGoals`), with its share and "$86 saved of $150"; tapping opens that goal. No goal: the card is not shown.

### D-8. "Lately"
The five newest live entries in the child's budget (newest date first), each with its description, date ("Today", or "Dec 8"), amount with + or −, and "added by Dad" when someone else added it (S6.4's `tagsFor`). No entries: "Nothing yet. Tap I spent money when you buy something."

### D-9. Loading and errors
Each part loads on its own; while loading it shows its frame with no numbers. If a read fails, that part shows "Couldn't load this. Check your connection and try again." with Try again; the rest of the page still works. Read again each time Home comes into view, like today's Home.

### D-10. Not built here
Marking an allowance received and its button (S7.2); setting a limit and "not approved" marks (S7.3); Ask to buy screen (S7.4); decisions (S7.5). No change to parents' Home.

## Acceptance checks
- AC1: a child sees Child home with only their own budget's money, limit, allowance, goal and entries (unit tests on every text and number the page decides; phone check).
- AC2: "I spent money" opens Add spending for the child's own budget (unit test on the link; phone check).
- AC3: pgTAP `s7_1_child_home.test.sql` signs in as a child and runs every read Child home makes (my_budgets, budgets, balance_record_totals, balance_records for goals, transactions, period_spending, daily_limits, allowance_schedules, allowance_entries, people) against a sibling's budget, a parent's budget and the household budget: nothing is returned. The same reads of the child's own budget return its rows, so the test can't pass by returning nothing at all.

## Tests
- Unit (Vitest): `lib/child-home.ts` pure functions: spending money pick (B-3), limit line and used-today sum (D-5), allowance status (D-6), goal pick (D-7), recent entries (D-8), first name for the title.
- pgTAP: AC3 as above, invented household only (DVP §4.2).
- No E2E in CI (Playwright blocked); the PR lists the phone taps with invented test data.

## Owner steps
None for this story. Joseph checks Child home on the phone with the batch.
