# DIP — S6.7 Accounts and savings

| Field | Value |
|---|---|
| Story | S6.7 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.7 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a) and two notes, folded in below (B-3: the trigger function is security definer so its lookup sees every row of the budget; two parents adding a child's first account at once). Picked now because it is next in the approved sequence (S6.1, S5.4, S6.7, S6.5, S6.2, S6.3) and needs no Stripe (owner, Dec 13: not ready for Stripe). |
| Sources | BACKLOG.md S6.7 (and S6.1 D-2 Menu rows, S6.3, S6.4, S6.8, S7.4, extra 8); PIB O1, §6.1 Account; PSDD FC-19, E6, J5; ATD §2 (ordinary writes through PostgREST and RLS), §3 archive and soft delete, table `balance_records`, view `balance_record_totals`; DVP row 17 (list and detail with opening and current balance; archive and restore; balance from `balance_record_totals`), TC-6.7-1 to TC-6.7-3, VC-1–VC-9; Execution Manifest §1.1, §1.2, §5.3; migrations 20261212062200 (`balance_records`, `balance_records_one_main_spending`, `balance_record_totals`), 20261212064000 (purchase requests use the child's main spending account, `account_required`), 20261212070500 (grants `insert (household_id, budget_id, kind, name, currency, opening_balance, target_amount, target_date, is_main_spending)`, `update (name, opening_balance, target_amount, target_date, is_main_spending, archived_at, deleted_at)`; policies `balance_records_read` = `private.can_view_budget`, insert and update = `private.can_edit_budget`), 20261212073000 (history trigger on `balance_records`), 20261212140000 (`my_person()` pattern); DIP-S6.1 D-2, D-6; DIP-UX1 D-5; mockups Main and Goal (pattern) |

## What already exists
The table, its checks (name 1–60, opening balance 0 to 1,000,000, the budget's currency, one live main spending account per budget), the view that works out the current balance, the read rule (view rights) and the write rules (edit rights), the column grants and the history trigger all came with S2.2 to S2.6. Archive is an update of `archived_at`; nothing is ever removed. What is missing for the ACs: the screens, a way for the phone to know where the person has edit rights, the rule that a child's first account becomes their main spending account, and a Menu row.

## Blocking Questions / Decisions Required

No question for the owner unless the reviewer wants B-1 put to him. Three questions for the reviewer.

### B-1. Where Accounts opens from (reviewer; owner if you prefer)
The Menu mockup (EverMenu) has no Accounts row, and My budget (S6.2) isn't built yet.
- **(a) Recommended:** a new Menu row "Accounts" in the Money group, right after "My budget", for everyone, at `/accounts`. It matches the menu's other rows and needs nothing from S6.2.
- (b) No Menu row; S6.2's My budget screen links to Accounts later. Accounts would be reachable only by address until then, so the owner couldn't check it on his phone.

### B-2. How the phone knows where the person may add or archive (reviewer)
The rules live in `private.can_view_budget` and `private.can_edit_budget`, which the app can't call. The phone can already read the budgets it may view, but not whether it may edit them (that depends on role, parent visibility, a child's age and whether the child has signed in).
- **(a) Recommended:** a new read-only function `public.my_budgets()`, built like `my_person()` (S6.1): `security definer`, `stable`, `search_path = ''`, executable by `authenticated` only. It returns, for the caller only, each live budget they may view: `id, kind, name, owner_display_name, owner_role, is_mine, currency, archived_at, can_edit`, with `can_edit = private.can_edit_budget(b.id)`. It filters with `private.can_view_budget(b.id)`, so it shows nothing the caller couldn't already read. No grant or policy changes. S6.2, S6.3 and S6.5 will reuse it.
- (b) Show "Add account" and "Archive" wherever the person can view, and show "You can't change this budget" when the database refuses. Simpler, but people would see buttons that always fail (a parent looking at the other parent's budget).

### B-3. "The child's first account is their main spending account" (reviewer)
Purchase requests (S7.4) already need the child's live main spending account and fail with `account_required` without one. Nothing sets it today.
- **(a) Recommended:** one trigger function `private.balance_records_main_spending()` on `balance_records`, `before insert or update of archived_at`:
  - On insert of kind `account` into a personal budget whose owner has role `child`, with no live main spending account in that budget: set `is_main_spending = true`.
  - When an account is archived (`archived_at` goes from empty to set): set `is_main_spending = false`, so the archived account doesn't hold the main spot.
  - When a child's account is restored (`archived_at` goes back to empty) and the budget has no live main spending account: it becomes main again. If another account took the spot meanwhile, it comes back as an ordinary account.
  - Adults' and household budgets are untouched. Existing rows aren't changed (dev has no child accounts today; checked before the PR).
  - Reviewer note 1: the function is `security definer`, `search_path = ''`, owned by the migration role, with execute revoked from `public`, `anon` and `authenticated`, so its "is there a live main account" lookup sees every row of that budget whatever the caller may view.
  - Reviewer note 2 (two parents adding a child's first account at once): before the lookup the trigger takes a transaction lock on the budget (`pg_advisory_xact_lock` keyed on the budget id). The second insert waits for the first to commit, then sees its main account and is saved as an ordinary account. No error reaches the phone.
- (b) The phone sets `is_main_spending` on the child's first account. Two parents adding at once could both try; the unique index would refuse one, and archiving would leave the flag on an archived row, blocking a later restore.

### D-1. Kinds shown here (AC1)
Accounts lists and adds kinds `account` (shown as "Account") and `savings` (shown as "Savings"). Goals (kind `goal`) belong to S6.8 and aren't listed or added here. Credit cards are extra 8 and aren't built.

### D-2. The Accounts screen (AC1, AC3; pattern: Main cards)
New `app/accounts.tsx`, Back and title "Accounts" on top (UX1 D-5).
- One section per budget from `my_budgets()`, the person's own budget first, then the household budget, then other people's by name. Section title: "My accounts", "Household", or "{name}'s accounts".
- Each live account is a card: name, type, and the current balance in the budget's currency, large. A child's main spending account has the line "Spending money". Pressing a card opens its detail.
- Under the cards, "Add account" where `can_edit` is true. With no accounts: "No accounts yet." plus the button where allowed, or "No accounts yet." alone.
- Archived accounts sit in a collapsed "Archived (n)" row at the end of each section; opening it shows them as cards, marked "Archived".
- Balances come from `balance_record_totals` for the listed records (one query). Opening balance comes from the record itself.
- A budget the person can't view is never returned by `my_budgets()`, and the read rule returns no records for it (AC3).

### D-3. Adding an account (AC1)
"Add account" opens a form on the same screen (not a new route): Name, Type (Account or Savings, two choices, Account selected), Opening balance (number pad, "0.00" placeholder, the budget's currency shown beside it), then "Add account" (primary) and "Cancel".
- Name trimmed, 1–60 characters a person sees (`Array.from`).
- Opening balance: empty counts as 0; 0 to 1,000,000; at most 2 decimals; a comma or a dot as the decimal mark.
- Insert sends `household_id, budget_id, kind, name, currency (the budget's), opening_balance`. Never `is_main_spending` (B-3 sets it).
- After saving, the new card shows with its current balance (equal to the opening balance until there are entries).

### D-4. The detail screen (AC1, AC2; pattern: Goal history)
New `app/account.tsx?id=…` (one record):
- Name, type, "Spending money" line where it applies, "Archived on {date}" when archived.
- Current balance large; "Opening balance {amount}" under it.
- "History": the latest 20 entries on this account that aren't deleted, newest first: description, date, and amount with + for money in and − for money out. "No entries yet." when empty. The full list and editing are S6.4.
- "Archive account" (secondary) or "Restore account" where `can_edit`. Archive asks in place: "Archive “Savings”? It won't show when you pick an account, and its history stays." with "Archive" and "Cancel". Restore needs no question.
- An unknown id, or one the person can't view, shows "This account isn't available." and Back (the read rule returns nothing).

### D-5. Hidden from pickers (AC2)
`pickableAccounts(records)` in `lib/accounts.ts` keeps only records with `archived_at` and `deleted_at` empty and kind `account` or `savings`. No picker exists yet; S6.3 (Add spending) and S6.4 will use this function. Archiving changes only `archived_at` (and the main flag, B-3); transactions keep their `balance_record_id`, so the history list and the current balance stay.

### D-6. Messages
- Empty name: "Enter a name." Too long: "Use 60 characters or fewer."
- Amount: "Enter an amount like 25 or 25.50." Out of range: "Use an amount from 0 to 1,000,000."
- Refused (42501, or an update that changed no row): "You can't change accounts in this budget."
- Anything else: "Couldn't save. Check your connection and try again." Load failure: "Couldn't load accounts. Check your connection and try again." with "Try again".
- Saved: "Account added.", "Account archived.", "Account restored."

### D-7. Phone logic
- `lib/money.ts` (new): `formatMoney(amount, currency)` with `Intl.NumberFormat` (2 decimals, the device's locale); `parseAmount(text)` returning the number or an error kind (empty counts as 0 where the caller allows it).
- `lib/accounts.ts` (new): `KIND_LABELS`, `accountNameError`, `sortSections(budgets)` (own budget first via `is_mine`, then household, then others by name), `pickableAccounts`, `splitArchived`, `loadAccounts(client)` (calls `my_budgets()`, then records and totals), `loadAccount(client, id)` (record, total, latest 20 entries), `addAccount`, `setArchived(client, id, archived)`, `messageFor(error)`. Every decision the screens make is in these, so they carry the unit tests (as DIP-S6.1 D-9).
- `lib/menu.ts`: the Accounts row (B-1).

### D-8. Database change (migration `20261213140000_accounts.sql`)
- `public.my_budgets()` as in B-2, with `revoke all … from public, anon, authenticated; grant execute … to authenticated`.
- `private.balance_records_main_spending()` and its trigger as in B-3.
- No change to tables, grants, policies or the history trigger.

### D-9. Tests
- pgTAP `s6_7_accounts.test.sql`: `my_budgets()` for a parent, the other parent with visibility on and off, a child, an other adult and someone from another household (rows and `can_edit` match the private functions; another household gets none); a child's first account becomes main; a second doesn't; an adult's first doesn't; the household budget's doesn't; archiving clears the flag; restoring with no main sets it; restoring after another took the spot doesn't; a parent without edit rights can't insert or archive (42501 or no row); a person without view rights reads no records and no totals (AC3); archiving keeps transactions and the current balance (AC2).
- Unit tests for `money.ts` and `accounts.ts`, the menu row, and a repo check that `accounts.tsx` never sends `is_main_spending`.
- Break checks: turn off each trigger branch and the `can_view_budget` filter in turn and see the tests fail.
- `pnpm run ci`; fingerprint check.

### D-10. No new build
Two screens, lib files and a migration. No app.json change and no new package, so the phone takes it by EAS Update; I check the runtime fingerprint before the PR.

### D-11. Not built here
Goals (S6.8); credit cards (extra 8); renaming an account, changing its opening balance or deleting it (no AC asks; the grants allow it later); choosing the main spending account by hand; transfers between accounts; adding entries (S6.3); the full transactions list (S6.4).

## Acceptance checks
- AC1: someone with edit rights adds an Account or Savings with a name and opening balance; its card shows the current balance; a child's first account becomes their spending money account.
- AC2: an archived account leaves the live list and `pickableAccounts`, shows under "Archived", and keeps its entries and current balance; it can be restored.
- AC3: someone without view rights on a budget gets no budget from `my_budgets()` and no records or totals for it.
