# DIP — S4.2 Registration creates an unpaid household

| Field | Value |
|---|---|
| Story | S4.2 (Epic E4 Web site, registration and payment), Backlog Rev 2 |
| DIP ID | DIP-S4.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with (a) for B-1 to B-6 and five changes, folded in below as R-1 to R-5. Story 8 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Applies OWNER_CHANGES OC-1 (first and last name), OC-2 (family or individual) and OC-3 (prices). Stripe is paused (owner, Dec 13), so no payment step. |
| Sources | BACKLOG S4.2 (AC1–AC4); PSDD FC-26, J1, Key Assumption 2; ATD C2, C9, I4, AA-1, AA-7; DVP TC-4.2-1 to TC-4.2-4; mockup `project/WebRegister.dc.html`; DIP-S4.1 (prices in `packages/shared/src/plans.ts`, sign-up links to `/register?plan=…`); DIP-UX2 (nickname banner falls back to the household name); OWNER_CHANGES OC-1 to OC-3 |

## What already exists
- Tables: `households` (`name` 1–60, `owner_person_id` checked at commit, `time_zone` checked by trigger, `subscription_status` default `unpaid`, `login_code` set by the database, `nickname`); `people` (`display_name` 1–60, `role`, `sign_in_type`, `auth_user_id`). Clients may update only `households.parent_visibility` (column grant), so new household columns are not client-writable.
- Triggers: a new household gets its household budget; a new person gets a personal budget; at most 5 active people (`limit_reached`, detail `people`) and 6 live budgets.
- No way to create a household except the dev seed (`supabase/dev-seed/test-households.sql`, dev only).
- `apps/web`: server routes with the secret key read at request time (`lib/server-env.ts`, S3.2); `/reset-password` (S3.1) and the shared email and password rules and messages in `@ohh/shared` (`normalizeEmail`, `passwordTooLong`, `AUTH_MESSAGES`).
- S4.1's home page links to `/register` and `/register?plan=family|individual`; `PLANS` holds the prices.
- No subscription gate yet (S8.1). Today an `unpaid` household works fully in the app.

## Blocking Questions / Decisions Required

### B-1. How the owner's first and last name are kept (reviewer; OC-1)
- **(a) Recommended:** no new name columns. The form asks **First name** and **Last name**. The owner's `display_name` is the first name (how people show in the app, e.g. "added by Joseph"). The household's `name` is the last name, so the banner shows it until a parent sets a nickname (UX2). Both names also go in the Auth user's metadata (`first_name`, `last_name`) for later stories (a payment customer name). The separate "Household name" question goes away (OC-1: last name is the default).
- (b) Add `people.first_name` and `people.last_name` columns, and keep `display_name` as "First Last". More schema for no AC, and every person would need the columns filled.

### B-2. Family or individual, and the billing choice (reviewer; OC-2)
- **(a) Recommended:** one migration adds `households.plan` (`family` or `individual`, default `family`) and `households.billing_period` (`monthly` or `yearly`, default `monthly`). Clients can't change either (no column grant). For an **individual** account:
  - no household budget is created (the trigger skips it), so the one budget is the owner's personal budget;
  - the people limit is 1 (the same `limit_reached` refusal, hint "This plan is for one person").
  Existing households become `family` / `monthly`, so nothing changes for them. Switching plans later is not an AC (D-9).
- (b) Save the plan and period now but enforce the individual limits later (S8.1). An individual account could add people until then.

### B-3. How the account is made, and email confirmation (reviewer; ATD AA-7, C9)
- **(a) Recommended:** a server route `POST /api/register` does it in this order:
  1. checks the fields (D-3);
  2. calls Supabase Auth `signUp` with the email and password (Auth sends its usual confirmation email; ATD AA-7: the owner doesn't need to confirm before the household exists, and the app asks for a confirmed email at sign-in, as it does today);
  3. if Auth says the email already has an account (a user with no identities when confirmation is on, or the `user_already_exists` error when it is off), stops and answers "already has an account" (AC2);
  4. calls a new database function `public.register_household(...)` with the secret key, which creates the household, the owner (Parent, email sign-in, owner) and, through the existing triggers, the household and personal budgets, all `unpaid`, in one transaction. The function is granted to `service_role` only, so no browser or app can call it. It refuses if that Auth user already has a person row (no second household, AC2);
  5. if step 4 fails, deletes the just-made Auth user, so a retry starts clean.
- (b) Make the Auth user with the admin API as already confirmed. No email is needed, but anyone could register someone else's address.
- Note: confirmation emails go through Supabase's own sender until the owner sets up the email sender (open item: domain plus Resend or a Gmail app password). That sender only delivers to the project team's addresses and has a low hourly limit, so for family testing only the owner can register a new household on dev until then. No code depends on it.

### B-4. Province and time zone (reviewer)
The mockup asks for a province for Canadian tax. Prices are now USD, and the payment page (S4.3, paused) collects the billing address for tax.
- **(a) Recommended:** drop the province field. The household's time zone comes from the browser (`Intl.DateTimeFormat().resolvedOptions().timeZone`), sent with the form; the database's existing time zone check refuses a bad one, and the route falls back to `America/Toronto` if the browser gives none. No new column.
- (b) Keep a province list (13 Canadian choices) and store it. Only Canadians could sign up, and nothing uses it until payments.

### B-5. What the page says about payment while payments are paused (reviewer)
- **(a) Recommended:** the right-hand summary keeps the mockup's layout: "Steward, Family, yearly" and the price, "Up to 5 people" or "Just you", "Tax: added at payment", "Before tax" and the price. Under it: "You won't be charged now. We'll ask you to pay later, before anything is charged." The button reads **"Create my household"** (not "Continue to payment"). After it, the success screen from the mockup: "Your household is ready", "Check your email to confirm your address, then get the app and sign in with that email.", and the two store buttons from S4.1 ("Coming soon" for now). S4.3 changes the button and adds the payment step later.
- (b) Keep "Continue to payment" and show a note that payment is coming. The button would say something that doesn't happen.

### B-6. AC3 (unpaid is view-only with the banner) (reviewer)
AC3 names S8.1, which builds the gate. With payments paused, every new household stays `unpaid`.
- **(a) Recommended:** AC3 is shown here only as "the household is saved `unpaid`" (pgTAP). The view-only gate and banner stay in S8.1. Note for S8.1's DIP and the owner: with Stripe paused, a gate on `unpaid` would lock every family-testing household, so S8.1 needs a decision (for example, gate only `lapsed` and `cancelled` until payments exist; PIB A10 says the owner's household is free during testing).
- (b) Build a minimal gate now. That is S8.1's work, and it would lock family testing.

## Reviewer changes (approval, Dec 13)
- **R-1 Same answer for new and existing emails.** The form never says whether an email has an account. Whether the email is new or already has one, the page shows the same "Check your email" screen. That screen says "Already have an account? Sign in on the app with this email.", which is how AC2's "says to sign in instead" is met without telling anyone who has an account. Where Auth returns a user with no identities (or `user_already_exists`), the route makes no household and deletes nothing. This replaces the 409 `email_taken` answer in B-3 (a) step 3, D-3 and D-7: the route answers 200 `{ status: 'check_email' }` for a new email, an email that already has an account, and `already_registered`.
- **R-2 One household per sign-in.** `register_household` refuses `already_registered` when that Auth user already has a person row in any household. The route passes the user id from the `signUp` result on the server, never from the request body. The route deletes the Auth user after a failure only when this request made it (created in this request, no person row); an `already_registered` refusal also shows the same screen and deletes nothing.
- **R-3 Plan limits in the database.** No client can write `plan` or `billing_period` (no column grant). An Individual household is refused a second active person (`limit_reached`, detail `people`) and any live budget other than the owner's personal one (`limit_reached`, detail `budgets`), in the database. pgTAP checks and break checks for both. The phone has no screen yet that adds people or budgets; the screens that will (E5) show the database's `limit_reached` message.
- **R-4 Time zone.** The route checks the browser's zone against `pg_timezone_names` (through the existing `invalid_time_zone` check: the function falls back to `America/Toronto` when the zone isn't on the list), so a bad zone never blocks a sign-up.
- **R-5 Server route.** Names (trimmed, 1–60), plan (`isPlanId`) and period (`monthly|yearly`) are checked with the shared plans file before any call. The secret key is read only on the server. A simple per-IP limit (5 sign-ups per 10 minutes, kept in the server's memory) is added; it is per server instance, so a lasting limit shared by all instances is noted for later (before the site is public).

## Decisions

### D-1. Page and route (FC-26; mockup WebRegister)
`/register` is a page in `apps/web`; it is a client form that posts JSON to `/api/register` (Node runtime, `force-dynamic`, other methods 405). Top bar: the Steward mark linking to `/`, and "Already signed up? Use the app on your phone." Heading "Sign up your household" and "You'll be the account owner. You can add the rest of the family in the app."

### D-2. The form
1. **Choose a plan:** two pressable cards, Family and Individual (name, monthly price, "Up to 5 people…" or "Just you…"); then **Monthly** or **Yearly** as two pressable cards showing the chosen plan's price ("$4.99 /month", "$54.89 /year · 1 month free"). `?plan=family|individual` from the home page preselects the plan; the default is Family, Yearly (as the mockup). Cards are buttons with `aria-pressed`.
2. **About you:** First name, Last name, Email, Password (with the show/hide eye, owner rule Dec 13; `autocomplete="new-password"`). Shared `Input` component.
3. The summary and the button (B-5).
On a phone the summary moves under the form; one column; 44 px targets.

### D-3. Checks (on the page and again on the server)
- First and last name: trimmed, 1–60 characters, required.
- Email: `normalizeEmail`; required.
- Password: required, at most 72 characters (`passwordTooLong`); Auth's own strength rule decides the rest, and its "weak password" answer shows `AUTH_MESSAGES.passwordWeak`.
- Plan and period: `isPlanId` and `monthly|yearly`; anything else is refused.
- Time zone: as B-4.
Server answers: 200 `{ ok: true }`; 409 `{ error: 'email_taken' }` (AC2: "There's already an account for this email. Sign in on the app instead."); 400 for a field (with the field's message); 429 for Auth's rate limit (`AUTH_MESSAGES.tooManyTries`); 503 when the server key isn't set; 500 "Couldn't create your household. Try again." for the rest. No password, email or names in logs.

### D-4. The database function (B-2 (a), B-3 (a))
`public.register_household(p_auth_user_id uuid, p_first_name text, p_last_name text, p_plan, p_billing_period, p_time_zone text) returns uuid` (the household id), `security definer`, `search_path = ''`, execute revoked from `public`, `anon`, `authenticated`, granted to `service_role`. It refuses `already_registered` if a person row has that Auth user; inserts the household (`name` = last name, `plan`, `billing_period`, `time_zone`, status default `unpaid`) and the person (`display_name` = first name, `parent`, `email`) with the owner check deferred to commit. The existing triggers make the budgets.

### D-5. Plain text (AC4)
Names are saved exactly as typed (after trimming) and shown only through React text, which escapes them. No HTML rendering of user text anywhere on the page. SQL goes through parameters only (Supabase client and the function).

### D-6. `database.types.ts`
Gains `plan` and `billing_period` on `households`, the two enums, and the function.

### D-7. Tests
- pgTAP `s4_2_register.test.sql`:
  - AC1: the function makes one household (`unpaid`, `family`, `yearly`, the last name as name, the browser time zone), one owner (Parent, owner flag, email sign-in, first name), a household budget and a personal budget.
  - Individual: no household budget; adding a second person is refused with `limit_reached`; a family household still takes 5.
  - AC2: a second call for the same Auth user is refused `already_registered` and nothing new exists.
  - AC4: names with `<script>alert(1)</script>`, `'; drop table people; --` and `"&<>` are stored exactly.
  - Refusals: `anon` and `authenticated` can't execute it; a bad time zone, an empty or 61-character name, and a bad plan are refused; clients can't update `plan` or `billing_period`.
  - Existing households read `family` / `monthly`.
  - Break checks for the individual rules and the grant.
- Vitest (`apps/web/lib/register.test.ts`, with Auth and database test doubles, like S3.2's routes): field checks and messages; the order of calls; "email taken" (identities empty) answers 409 and never calls the function; `already_registered` answers 409; a function failure deletes the new Auth user; a rate limit answers 429; no key answers 503; logs hold no email, names or password.
- Vitest (`app/register/page.test.ts`): plan preselect from `?plan=`; prices from `PLANS`; the summary and button wording (B-5); no "free trial" or "try free"; names with HTML show as text.
- `register_household` is not called from the phone, so no phone change.

### D-8. No new build
Web, shared TypeScript and one migration. The phone app gets no new native code, so the fingerprint stays Android 522c6149… and iOS cbb8d83b…. The migration goes to dev through the normal pipeline when the batch reaches dev.

### D-9. Not built here
Payment, Checkout and the success page with paid status (S4.3, paused); the webhook (S4.4); the view-only gate and banner (S8.1, B-6); signing in on the web (S4.5); changing plan or period after registering; a CAPTCHA or other bot check (raise if the owner wants one before the site is public); the email sender setup (owner).

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | pgTAP AC1 and individual checks; `register.test.ts` call order; on the dev preview, a registration creates the household (checked by the owner) |
| 2 | `register.test.ts` email-taken and `already_registered` cases; pgTAP AC2 |
| 3 | pgTAP: the household is saved `unpaid`; the gate itself is S8.1 (B-6) |
| 4 | pgTAP AC4; `page.test.ts` HTML-as-text check |
