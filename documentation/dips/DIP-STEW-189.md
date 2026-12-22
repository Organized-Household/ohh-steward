# DIP — STEW-189: Family currency, picked automatically from the region

| Field | Value |
|---|---|
| Story | STEW-189, filed Dec 22, 2026 at Joseph's request ("File the story"). His go: "let's go with STEW-189" (Dec 22, 5:04 PM). |
| DIP ID | DIP-STEW-189 |
| Author | BHong (build helper) |
| Date | 2026-12-22 |
| Readiness | **Approved** Dec 22 by the reviewer with B-1 (a) to B-4 (a), plus the condition in D-4 (a period alone is not money). Was: for the reviewer. **Data change** (one migration: a column, two triggers, two new functions, `register_household` re-made, one grant narrowed). Four choices (B-1 to B-4) with defaults. |
| Sources | migrations `20261212061500_households_and_people.sql` (`public.currency`, 172 ISO codes incl. PHP), `20261212062200_budgets_and_money.sql` (`budgets.currency default 'CAD'`, money FKs `(budget_id, currency) on update restrict`, `create_personal_budget`), `20261213220000_registration.sql` (`create_household_budget`), `20261215000000_age_attestation.sql` (`register_household`), `20261212070500_access_rules.sql` (`grant update (name, currency) on budgets`, `currency_read`); web `lib/register-form.ts`, `lib/register.ts`, `app/register/register-content.tsx`; mobile `components/FirstSetup.tsx`, `lib/money.ts`, `lib/approvals.ts:252,398`, `lib/notices.ts:146`; BHong's currency check (Dec 22, batch6-notes.md) |

## Today
- Every budget gets CAD from the column default. Nothing in the app or website lets anyone pick a currency; the household has no currency of its own.
- Amounts already format from the budget's currency through `Intl` (PHP shows ₱1,234.50, labels "Amount (PHP)"), and household totals already keep currencies apart. So once a budget holds PHP, the screens are right.
- Any budget editor could change one budget's currency through the `update (name, currency)` grant. No screen uses it; the money FKs block it once an account or transaction exists.

## Decisions
- **D-1. The household has a currency.** `households.currency char(3) not null default 'CAD' references public.currency (code)`. Existing households keep CAD (the default fills them; every existing budget is CAD already). Members could read it through the existing table-level select on `households`, but the phone reads it through `my_household_currency()` (D-6); no client write grant. The b2 client-reads list gains `currency.code` and `currency.name` (the picker's list).
- **D-2. New budgets copy it.** `private.create_household_budget` and `private.create_personal_budget` insert `currency` from the household row, so a child or parent added later gets the family's currency. The `budgets.currency` column default stays `'CAD'` only as the last fallback.
- **D-3. Picked at sign-up from the browser.** `register_household` gains `p_currency text default null` (last argument, so a caller that leaves it out still works). An unknown or missing code becomes CAD, the same way an unknown time zone becomes Toronto (no sign-up is ever blocked by it). The website works the code out in the browser (D-5) and sends it with the form; the server only checks it looks like three capital letters before passing it on. Nothing about the person is stored beyond the household's currency (time zone is already kept today).
- **D-4. Changing it: one function, only before money.** `public.set_household_currency(p_currency text) returns text`:
  - `security definer`, empty `search_path`, execute for `authenticated` only.
  - The caller must be the household's **owner** (`households.owner_person_id = private.current_person().id`, active); anyone else gets `not_allowed` (42501).
  - Unknown code: `unknown_currency` (22023).
  - Refuses `money_entered` (P0001) when the household has any money yet: any `balance_records`, `transactions`, `transaction_splits`, `budget_lines` with a planned amount above 0 (a bare period is **not** money: Home's `ensure_period` may make one, reviewer's condition), `allowance_schedules`, `allowance_entries`, `purchase_requests`, `favourites`, `import_rows`, `leftover_moves` or `daily_limits` row in the household (`private.household_has_money`). A pgTAP check fails when any `public` table with an amount (numeric) column is missing from that function, so a new money table can't slip past the rule.
  - Locks the household row, then sets `households.currency` and the currency of **every** budget in the household (archived too), so the family is never split. Returns the new code. Same code twice is a no-op that still returns it.
  - The existing FKs (`on update restrict`) stay as the second guard, so the rule "a budget's currency can't change once money is entered" holds even if the check above were ever wrong.
- **D-5. Region to currency, one shared helper.** `packages/shared/src/region-currency.ts`, `pickCurrency({ timeZone, locale }): string`:
  - Country from the time zone first (`Asia/Manila` → PH), from the tz database's `zone.tab`; then the region in the locale (`en-PH`, `fil-PH`); then `'CAD'`.
  - Country to currency from CLDR's current tender (PH → PHP, US → USD, CA → CAD). Both tables are generated once at build time and checked in as plain data (about 15 KB; the generator script sits beside it so the tables can be refreshed). No new npm package, no native module.
  - A repo test checks every currency the table can return is in the `public.currency` seed; anything not there falls back to CAD.
  - Phone reads `Intl.DateTimeFormat().resolvedOptions()` (time zone and locale), which Hermes gives on both platforms. No location permission.
- **D-6. First setup shows it (phone).** A "Currency" card above step 1 of first setup, only for the **owner** and only while the currency can still change. A new `public.my_household_currency()` returns `(currency, can_change)` for the caller's household (`can_change` = owner and no money, same rule as D-4).
  - It shows "Currency: Philippine Peso (PHP)" (name from `public.currency`) with a "Change" button.
  - Change opens a short list: PHP, CAD, USD at the top, then a search box over all codes and names. Picking one calls `set_household_currency` and reloads the screen.
  - If the phone's own pick (D-5) differs from the household's, the card adds one line: "Your phone is set to the Philippines. Use Philippine Peso (PHP)?" with a "Use PHP" button (B-1).
  - Once any money is in, the card is gone. Messages: `money_entered` → "The currency can't change after money is added."; `not_allowed` → "Only the family owner can change the currency."; anything else → the usual "Couldn't save, try again."
- **D-7. The three CAD fallbacks.** `approvals.ts` (two places) and `notices.ts` fall back to the household's currency instead of `'CAD'` when a budget isn't in the loaded list. (Built: `familyCurrency()` in `lib/money.ts` takes any loaded budget's currency, since they all hold the family's. `notices.ts` keeps its `'en-CA'` number style for now; PHP still shows ₱ there, so it is left as it was.)
- **D-8. Close the side door.** `revoke update (currency) on public.budgets from authenticated` (name stays editable), so the only way to change a currency is D-4. No screen or server code writes `budgets.currency` today.

## Scope
- One migration `20261222200000_household_currency.sql` (sorts after the last applied one, `20261222100100`) with pgTAP tests; `database.types.ts` from CI.
- Web: register form sends `currency`; `register.ts` passes `p_currency`. The Stripe path uses the same register call, so it's covered.
- Shared: `region-currency.ts` + generator + tests.
- Phone: Currency card in first setup, the D-7 fixes. No native module, so the phone part ships as an OTA update.
- Order on dev: the migration and the website build run on the same push. For a minute a new website build could call `register_household` with `p_currency` before the migration lands, and that one sign-up would fail with the usual "try again" message. Dev only; prod gets it with REL-1 in January.
- Not in scope: converting amounts between currencies, changing currency after money is in (a family that already has money needs a fresh setup, as the story says), the USD subscription price.

## Choices for the reviewer
- **B-1. The phone's region on first setup.** (a) Offer it as a one-tap suggestion when it differs from the household's (D-6); nothing changes until the owner taps. (b) Silently switch the household to the phone's pick the first time the owner opens setup. (c) Ignore the phone; show the sign-up pick only. **Default: (a).** It follows Joseph's "picked from the phone's region" without a silent change that could fight the website's pick.
- **B-2. Which signal wins.** (a) Time zone first, then locale region (D-5). (b) Locale region only. **Default: (a).** Many phones and browsers in the Philippines run with "English (United States)", which would give USD; the time zone (`Asia/Manila`) is what the sign-up already trusts and gives PHP.
- **B-3. Who can change it.** (a) Owner only. (b) Any parent. **Default: (a)**, like the plan: it's a family-wide setting.
- **B-4. Existing dev households.** (a) Stay CAD (the column default backfills them). (b) A one-off script sets a household's currency on request. **Default: (a).** A test family that wants pesos sets up fresh.

## Tests
- pgTAP: column, default, FK; existing households read CAD; both triggers copy the household's currency (new person, new Family household); `register_household` with PHP, with an unknown code (CAD) and without the argument (CAD); `set_household_currency` as owner changes the household and all budgets incl. archived; as another parent, a child, anon: refused; unknown code refused; each money kind (account, transaction, period, allowance, purchase request, favourite, daily limit) blocks it with `money_entered`; another household untouched; `my_household_currency` returns `can_change` true/false correctly and nothing to anon; `authenticated` can no longer update `budgets.currency` but can still rename; the `budget_id` table list check; b2 client-reads list updated.
- Shared: `pickCurrency` for Asia/Manila + en-US (PHP), America/Toronto + en-US (CAD), America/New_York (USD), no time zone + fil-PH (PHP), garbage input (CAD); every table currency is in the seed.
- Web: the form sends the browser's pick; server rejects a malformed code to CAD; `register.ts` passes it.
- Phone: card shows only for the owner with `can_change`; suggestion line only when the phone's pick differs; messages for each error; D-7 fallbacks use the household currency.

## Phone taps (after the OTA)
1. Sign up a new test family on steward-preview from a browser set to Manila time. On the phone, first setup shows "Currency: Philippine Peso (PHP)". Add an account: amounts show ₱.
2. Another new family from a Toronto browser: the card shows CAD. On a phone set to the Philippines region, the card offers "Use PHP"; tap it, and the card shows PHP.
3. After adding an account, the Currency card is gone.
4. Sign in as a child or a second parent of a new family: no Currency card.
