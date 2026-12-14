# DIP — S7.4 Ask to buy and cancel

| Field | Value |
|---|---|
| Story | S7.4 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 19 of family-testing batch 2. Execution Safety "Safe, Idempotent: Yes, test data only". One small migration (local and CI only; the AI never applies SQL to a hosted database). No Stripe, no new native module, no new environment variable. |
| Sources | BACKLOG.md S7.4 (ACs 1 to 4; Intent "Request before buying, as designed"; Screen: AskParent); PSDD FC-23, J9, §8 assumption 7 (main spending account; the mockup gains an optional category field); ATD §3.2 (purchase requests created and cancelled through supabase-js and RLS), §3.6 audit (request decisions only); DVP row 34 ("Child cancels own pending via cancel_purchase_request()"; "Refused at 18 and over"), TC-7.4-1 to TC-7.4-4; AskParent mockup (form, "Your money now / If they say yes", "Send to Mom and Dad", then "Waiting for a parent" with "Back home" and "Cancel my request"); migrations 20261212064000 (purchase_requests, `check_purchase_request`), 20261212070500 (insert grant and policies), 20261212073000 (audit only for approved or declined); DIP-S7.1 (Child home, "Ask to buy" dimmed with "Coming soon"); Execution Manifest §5.3 |

## What already exists
- **Table (S2.3):** `purchase_requests` with household, budget, child, amount (greater than 0, at most 1,000,000.00), description (1 to 200 characters), optional category, the account (`balance_record_id`), optional reason (1 to 200), status (`pending`, `approved`, `declined`, `cancelled`, default pending), `decided_by`, `decided_at`. A check keeps `decided_at` empty exactly while pending.
- **Rules (S2.3):** the trigger `purchase_requests_rules` refuses a budget that isn't that child's own personal budget (`child_budget_required`), refuses an insert for anyone not under 18 (`minor_required`), and fills the account with the child's live main spending account (`account_required` when there is none).
- **Access (S2.4):** the child may insert a request for themself in a budget they can edit; whoever sees the budget reads it. Clients can't insert `status`, `decided_by` or `decided_at`, and no client role may update or delete a request (tested in s2_4: the kid's insert works, another household's parent is refused, setting status on insert is refused, the owner's direct status update is refused).
- **History (S2.6):** only `pending` → `approved` or `declined` writes History.
- **Child home (S7.1):** "Ask to buy" button dimmed with "Coming soon"; menu row "Ask to buy" (children only) with no link.
- **Not built:** cancelling (no function yet), the screen, and the parents' side (Approvals, badge count of pending requests, approve and decline) which is S7.5.

So S7.4 adds: the Ask to buy screen (AC1, AC3), `cancel_purchase_request()` (AC2), and tests that pin all four ACs.

## Blocking Questions / Decisions Required

One for the coordinator (it touches what Joseph can test in batch 2) and two for the reviewer.

### B-1. Parents can't see or answer a request until S7.5, which isn't in batch 2 (coordinator)
After S7.4, a child can send and cancel requests, but nothing on the parent side shows them: Approvals, the badge count and approve or decline are S7.5.
- **(a) Recommended:** build S7.4 live (the button and menu row work) so Joseph can check the child side on the phone, and say plainly in the PR and the batch PR's phone taps that a request just waits until S7.5. S7.5 is the next story after batch 2.
- (b) Build S7.4 but keep the entry points dimmed ("Coming soon") until S7.5 lands. Nothing half-working reaches the family, but Joseph can't check this story's screen on the phone in this batch.
- (c) Add S7.5 to batch 2 (Joseph's call, as with S1.6).

### B-2. Where the child finds a pending request later to cancel it (reviewer)
The mockup shows "Cancel my request" only on the "Waiting for a parent" screen right after sending.
- **(a) Recommended:** the Ask to buy page lists the child's own pending requests at the top under "Waiting for a parent" (item, amount, sent date) with **Cancel** on each, above the form. Right after sending, the page shows the mockup's waiting screen for that request ("Back home", "Cancel my request"); coming back later shows the list. Child home stays as it is (answers there are S7.5).
- (b) Cancel only on the waiting screen right after sending. Smaller, but once the child leaves that screen a pending request can't be cancelled, which AC2 implies they can.

### B-3. Who `decided_by` records for a cancel (reviewer)
- **(a) Recommended:** leave `decided_by` empty and set `decided_at` to the cancel time. `decided_by` stays "the parent who answered", which is how S7.5 and History read it; a cancelled request is always the child's own act, so nothing is lost. No History row for a cancel (S2.6 records parents' decisions only).
- (b) Store the child in `decided_by`.

## Decisions (no question needed)

### D-1. `public.cancel_purchase_request(p_request_id uuid)` (AC2, AC4)
A new migration adds one function, `security definer`, `set search_path = ''`, executable by `authenticated` only (revoked from public and anon):
- It locks the row (`for update`) and raises `request_not_found` (P0001) unless the request exists and its child is the signed-in person (`private.current_person_id`). Another child, a parent or another household all get the same answer, so the function says nothing about requests that aren't yours.
- It raises `request_not_pending` (P0001) unless the status is `pending`, so a cancelled, approved or declined request can't be cancelled, and a cancelled one can't be cancelled twice.
- It sets `status = 'cancelled'`, `decided_at = now()` (and `decided_by` per B-3) and returns `{id, status}`.
- "Parents can no longer answer it" (AC2): no client role can update a request directly (s2_4 already pins the owner's refused update; S7.4's test repeats it on a cancelled row), and S7.5's answer function will require `pending`. S7.4's pgTAP pins that the row stays `cancelled` after a parent's direct update attempt.
- No grant or policy change.

### D-2. The Ask to buy screen (AC1, AC3)
A new flat route `app/(app)/ask-to-buy.tsx`, rendered through the (app) group shell's `ShellPage` (a static test pins it, as for every screen), with the mockup's back row to Home:
- **Heading** "Ask to buy" and one line: with a daily limit, "It's more than what's left of your {limit} daily limit, so a parent decides." when the amount is over what's left today, otherwise "A parent decides, and you'll see their answer on your home screen."; with no limit, the second line.
- **Fields:** "What do you want to buy?" (required, 1 to 200 characters after trimming), "How much is it?" (the same amount check the app uses elsewhere: greater than 0, two decimals; non-numeric refused), "Category (optional)" as chips of the household's live categories plus "No category", "Why do you want it? (optional)" (up to 200).
- **What would be left:** "Your money now" = the live main spending account's balance (the same rule as Child home's "Your spending money"), "If they say yes" = that minus the amount, shown as "{amount} left" or, below zero, "{amount} short" in the warn tone. Sending is still allowed when short; a parent decides.
- **Send:** "Send to {names}", with the household's active parents' display names ("Send to Mom and Dad"; one parent: "Send to Mom"; none readable: "Send to a parent"). It inserts `household_id, budget_id, child_person_id, amount, description, category_id, reason` (the account is left to the trigger, PSDD §8 assumption 7). After sending, the waiting screen per B-2.
- **Refusals** map to plain words: `minor_required` → "Asking to buy is for children under 18."; `account_required` → "Ask a parent to set up your spending money account first."; `child_budget_required` / 42501 → "You can only ask from your own budget."; a check violation (23514) → the field message; anything else → "Couldn't send your request. Check your connection and try again."
- **18 or over:** the page shows "Asking to buy is for children under 18." with no form (the same `isUnder18` test as Child home); the database refuses anyway (AC3, DVP "Refused at 18 and over").
- **No main spending account:** the summary box is hidden and the account line above shows instead of the form.
- Logic and words live in `lib/ask-to-buy.ts` (`ASK_TEXT`, load, check, send, cancel, error mapping), as other screens do.

### D-3. Entry points
Child home's "Ask to buy" button becomes live and opens `/ask-to-buy`; "Coming soon" goes. The menu row "Ask to buy" (children only) gets the same link. (Under B-1 (b) both stay dimmed.)

### D-4. Not built here
The parents' side (Approvals, badge count of pending requests, approve, decline, the expense made on approval) is S7.5; notices or push for new requests (push is Day-2, DD-12); editing a sent request (cancel and ask again); a limit on how many requests may be pending; picking an account other than the main spending one (the approving parent picks, S7.5).

## Acceptance checks
- AC1: a child under 18 inserts a request with item and amount only, and with category and reason; it is `pending`, the account is the main spending account, `decided_at` is empty (pgTAP). The screen's states, summary and button words (unit tests); phone check.
- AC2: the child cancels their pending request: `cancelled`, `decided_at` set; cancelling again gives `request_not_pending`; a parent's direct status update leaves it `cancelled` (pgTAP). Unit test on the cancel call and the list after cancelling.
- AC3: amount 0, negative and non-numeric are refused by the database (23514, 23514, 22P02) and by the screen's check before sending (pgTAP and unit).
- AC4: the child inserting into a sibling's budget, into a parent's budget and into another household's budget, and inserting as another child, are refused; another child, a parent and another household's person calling `cancel_purchase_request` on it get `request_not_found` and it stays pending; the function is not executable by anon, is `security definer` with an empty search_path (pgTAP).

## Tests
- pgTAP `s7_4_ask_to_buy.test.sql`, invented households only (DVP §4.2): the checks above. Existing files keep passing unchanged.
- `database.types.ts` gets the new function in the generator's exact format (CI's drift check).
- Unit (Vitest): `lib/ask-to-buy.ts` (load, amount and text checks, the summary, the button words, the limit line, send and cancel calls, error mapping, the 18-or-over state); the static shell test for the new route; Child home and menu tests updated for the live entry points.
- No E2E in CI (Playwright blocked); the PR lists the phone taps with an invented child.

## Owner steps
None for this story. The migration reaches the dev database through the normal CI path when the batch merges to dev.
