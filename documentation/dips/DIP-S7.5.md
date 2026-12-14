# DIP — S7.5 Approve or decline requests, with the badge

| Field | Value |
|---|---|
| Story | S7.5 (Epic E7 Teaching children), Backlog Rev 2 |
| DIP ID | DIP-S7.5 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Awaiting the reviewer. Story 20 of family-testing batch 2 (added by Joseph, Dec 13 21:52 Toronto). Execution Safety "Safe, Idempotent: Yes (approve is checked to run once)". One migration (local and CI only; the AI never applies SQL to a hosted database). No Stripe, no new native module, no new environment variable, no push (extra 1). |
| Sources | BACKLOG.md S7.5 (ACs 1 to 5; Intent "Parent decisions that create exactly one tagged expense"; Screens: Approvals, Main request card; Do NOT: push); PSDD FC-23, FC-24, J9, J10, §8 assumption 7 (main spending account default); ATD §3.2, §3.6 (request decisions written to History); DVP row 35 ("Approvals list and Main request card", "approve_purchase_request() with category/account change; decline", "Badge adds pending requests"); Approvals mockup (request card with child, "Asked 4 minutes ago", amount, item and category, quoted reason, "Daily limit" and "Spending money left", Decline and Approve, the done line "Approved. The $24 is now in Leo's spending, marked "approved by Dad"." / "Declined. Leo will see your answer.", and "Earlier"); Main mockup (Home card "Leo is asking to buy / Lego set, $24"); migrations 20261212064000 (purchase_requests, transactions `source = 'request'`, `purchase_request_id`, one expense per request, `set_transaction_approval` sets `approved` only for an approved request), 20261212073000 (History `request_decided` on pending → approved or declined; transactions audit), 20261214220000 (cancel); DIP-S5.6 D-3 (`badgeCount({ notices, requests })` was left ready for this story); DIP-S7.4 (child side); Execution Manifest §5.3 |

## What already exists
- **Table and link (S2.3):** `purchase_requests` (status `pending`, `approved`, `declined`, `cancelled`; `decided_by`, `decided_at`; the account defaults to the child's main spending account). `transactions` has `source` (`request` exactly when `purchase_request_id` is set), a unique index so a request has at most one expense, and `set_transaction_approval` refuses a `request` expense unless its request is `approved`, then marks it `approval_status = 'approved'`. `created_by` is set by trigger from the signed-in person.
- **History (S2.6):** the `purchase_requests_audit` trigger writes `request_decided` (old and new status, `decided_by`, `decided_at`) on pending → approved or declined; `transactions_audit` writes the new expense.
- **Access (S2.4):** whoever can view the budget reads its requests; no client role may update a request. Parents of a child under 18 can edit the child's budget (`can_edit_budget`); at 18, once the child has signed in, they can only view it (S2.5, S7.6).
- **Badge (S5.6):** Home reads unread notices and hands `badgeCount({ notices })` to the shell; `requests` was left for this story.
- **Child side (S7.4):** a child under 18 sends and cancels requests; the page says "you'll see their answer on your home screen".
- **Menu:** "Requests to approve" (parents only) with no link.
- **Not built:** the answer functions, Approvals, the Home card, the badge count of requests, and where the child sees the answer.

## Blocking Questions / Decisions Required

Two for the reviewer.

### B-1. Where the child sees the answer (AC3 "the child sees declined")
S7.4's page promises the answer on the child's home screen, and the mockups draw no child-side answer.
- **(a) Recommended:** Child home gets a small "Answers" card above "Lately" listing the child's requests answered in the last 7 days (newest first, at most 3): "Mom said yes to Comic book, $6.50." or "Mom said no to Comic book, $6.50." (a cancelled one isn't listed; with no readable name, "A parent said …"). Nothing to dismiss and no new column: the card simply stops showing an answer after 7 days. An approved one also shows in "Lately" as the expense.
- (b) Show answers only on the Ask to buy page ("Earlier" list). Smaller, but the child has to go looking, and S7.4's words point to the home screen.

### B-2. Where "approved by" shows (AC2 "tagged approved by them")
The tag is in the data either way: the expense is `source = 'request'`, `approval_status = 'approved'`, `created_by` = the approving parent, and the request's `decided_by` is that parent.
- **(a) Recommended:** the entry rows that already show "Not approved" (Transactions, Child home's Lately) show "Approved by {name}" under a request expense, using the names those pages already read. This is what the mockup's done line ("marked "approved by Dad"") points to.
- (b) Data only; no visible tag. Smaller, but the parent's done line would promise something nobody can see.

## Decisions (no question needed)

### D-1. `public.approve_purchase_request(p_request_id uuid, p_category_id uuid, p_balance_record_id uuid)` (AC2, AC4, AC5)
New migration `20261214230000_answer_purchase_request.sql`, `security definer`, `set search_path = ''`, executable by `authenticated` only (revoked from public and anon):
1. Reads the request; `request_not_found` (P0001) when it doesn't exist or its budget isn't one the caller can view (`private.can_view_budget`), so nothing is said about other households.
2. `not_allowed` (42501) unless the caller is a parent (`private.current_person()` role `parent`) who can edit the budget (`private.can_edit_budget`). A child (the asker included), an adult child, and a parent whose child is 18 and has signed in are refused (AC5).
3. Locks the row (`for update`) and raises `request_not_pending` (P0001) unless it is still `pending`, so the second of two parents, a cancelled request and a second approve are all refused (AC4). The unique index stays as the last guard against a second expense.
4. The budget must be live (`budget_unavailable`). The account must be a live `account` or `savings` record in the request's budget, not a goal (`account_unavailable`); the client sends the request's own account unless the parent picked another. The category may be null; otherwise a live category of the household (`category_unavailable`).
5. Updates the request: `status = 'approved'`, `decided_by` = caller, `decided_at = now()`, and `category_id`, `balance_record_id` to what was approved, so the request says what was spent. (History's trigger fires here.)
6. Inserts one expense: the request's household, budget, amount and description, the chosen account and category, `direction = 'expense'`, `source = 'request'`, `purchase_request_id`, `occurred_on` = today in the household's time zone. `created_by` (the trigger) is the approving parent and `set_transaction_approval` marks it `approved`; the daily limit doesn't apply to it (S2.3 D-8) but it counts in the child's spending for the rest of the day, as any expense does.
7. Returns `{id, status: 'approved', transaction_id}`.

### D-2. `public.decline_purchase_request(p_request_id uuid)` (AC3, AC4, AC5)
Same checks as D-1 steps 1 to 3, then `status = 'declined'`, `decided_by`, `decided_at`; no expense (AC3: nothing is spent). Returns `{id, status: 'declined'}`. History records it through the same trigger.

### D-3. Approvals screen (AC2, AC3)
New flat route `app/(app)/approvals.tsx` through `ShellPage` (title "Requests to approve", back to Home), logic and words in `lib/approvals.ts`:
- **Pending cards**, oldest first (the one waiting longest on top), one per request the parent can read: the child's initial and "{name} wants to buy", "Asked {when}" ("just now", "{n} minutes ago", "{n} hours ago", else "Dec 13"), the amount, "{item} · {category}" (or the item alone), the reason in quotes when there is one, and two facts from the child's budget: "Daily limit {amount}" (only when set) and "Spending money left {amount}" (the main spending account's balance, as on Child home).
- **Change before approving:** "Category" chips (household's live categories and "No category", starting at the request's) and "Paid from" chips (the child budget's live accounts and savings, starting at the request's account).
- **Decline** and **Approve** buttons. After an answer the card is replaced by the mockup's done line: "Approved. The {amount} is now in {name}'s spending, marked "approved by {me}"." or "Declined. {name} will see your answer." Refusals in plain words: `request_not_pending` → "This request was already answered or cancelled." (and the list reloads); `not_allowed` → "You can't answer requests for this budget."; `account_unavailable` → "Pick another account."; `category_unavailable` → "Pick another category."; anything else → "Couldn't save. Check your connection and try again."
- **Earlier:** the last 20 answered or cancelled requests the parent can read, newest first: "{item}, {amount}", "{name} · {date}", and "Approved", "Declined" or "Cancelled".
- **Heading line:** "Your children's requests to buy." The mockup's "When a child wants to spend over their daily limit." doesn't fit, because S7.4 lets a child ask for any amount.
- With none pending: "No requests right now."
- A child who opens the address sees "Only parents answer requests." (the menu row is parents only; the database refuses anyway).

### D-4. Badge and Home card (AC1)
- Home (parent body only) reads the pending requests the parent can read, with notices: when Home comes into view and when the app comes back to the front (the S5.6 moments). The badge becomes `badgeCount({ notices, requests })`. A child's badge stays notices only.
- A card at the top of the parent's Home body, under the notice cards, per the Main mockup: one pending request → "{name} is asking to buy" / "{item}, {amount}"; two or more → "{n} requests to answer" / "From {names}". Tapping it opens Approvals. The mockup's "· over his daily limit" is left off: it would need each child's limit and today's spending on Home, and Approvals shows both.
- Menu row "Requests to approve" (parents) links to `/approvals`.

### D-5. Child sees the answer and the tag (per B-1 and B-2)
Built as each question's recommended option unless the reviewer picks otherwise.

### D-6. Not built here
Push notifications (extra 1); a notice row for new or answered requests (the badge counts pending requests directly); editing a request; answering from the Home card itself (it opens Approvals); the "over the daily limit" line on the Home card.

## Acceptance checks
- AC1: badge count with requests (unit); Home card words for one and several (unit); the parent's Home reads pending requests and the child's doesn't (unit on the load); phone check.
- AC2: a parent approves with the request's own account and category: one expense in the child's budget, that account, `source = 'request'`, `approval_status = 'approved'`, `created_by` = the parent, request `approved` with `decided_by`; with another account and category: the expense and the request carry those; History has `request_decided` and the expense's row (pgTAP). Unit tests on the call and the done line.
- AC3: decline: `declined`, `decided_by` set, no expense, History row (pgTAP); the child's answers list shows it (unit).
- AC4: a second approve or decline by the other parent, approving a cancelled request, and approving twice by the same parent give `request_not_pending` and leave exactly one expense (pgTAP).
- AC5: the asking child, a sibling, an adult child and another household's parent are refused (`not_allowed` or `request_not_found`), and a parent of a child who is 18 and has signed in is refused; anon can't execute; both functions are `security definer` with an empty search_path (pgTAP).

## Tests
- pgTAP `s7_5_answer_requests.test.sql`, invented households only (DVP §4.2), the checks above. Existing files keep passing unchanged.
- `database.types.ts` gets both functions in the generator's exact format (CI's drift check).
- `b2_client_reads.test.sql`'s column list grows by what the new reads select; `client-reads.test.ts` keeps it exact.
- Unit (Vitest): `lib/approvals.ts` (load, "Asked" words, facts, chips' starting picks, approve and decline calls, refusal words, done lines, Earlier), notices badge with requests, the Home card words, the child's answers card (B-1), the "Approved by" tag (B-2); the static shell test covers the new route; menu test for the live row.
- No E2E in CI (Playwright blocked); the PR lists the phone taps with an invented household.

## Owner steps
None for this story. The migration reaches the dev database through the normal CI path when the batch merges to dev.
