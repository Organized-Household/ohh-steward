# DIP — S4.1 Marketing site with pricing and store links

| Field | Value |
|---|---|
| Story | S4.1 (Epic E4 Web site, registration and payment), Backlog Rev 2 |
| DIP ID | DIP-S4.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a), B-4 (a) and one wording change, folded into B-1 (a) and D-7: the Family card's badge reads "Pay yearly, get 1 month free" ("1 month free" alone reads like a free trial, and there is none), and a test checks that no text on the page says "free trial" or "try free". Story 7 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Applies OWNER_CHANGES OC-3 (new USD prices, family and individual). |
| Sources | BACKLOG S4.1 (AC1–AC4); PSDD FC-25 and screen WebHome; ATD C2 and DD-11; DVP TC-4.1-1 to TC-4.1-4 and plan row 36; RELEASE_MANIFEST C2 row (store page links); DESIGN_DIRECTION.md (Evergreen); mockup `project/WebHome.dc.html` in the design canvas; OWNER_CHANGES OC-1 to OC-3 |

## What already exists
- `apps/web` (Next.js 16 App Router on Vercel): `app/layout.tsx` sets the Evergreen colour variables and the bundled Fraunces and Inter fonts; `app/page.tsx` is a placeholder (`<h1>OHh Steward</h1>`); `app/design` (S1.4 sample, not indexed); `app/reset-password`; API routes `health`, `auth/reset-pin`, `auth/kid-sign-in`.
- `@ohh/shared`: colour tokens and `cssColors` (every mockup colour is an Evergreen token: `#173F33` dark, `#2E6B57` mid, `#DCE9E3` tint, `#F6F2E9` bg, `#FFFDF8` card, `#E4DCCB` hair, `#1C2621` ink, `#55605A` muted, `#CFE0D8` soft, `#D9B65C` accent, `#F3E7C8` accentTint, `#7A5A12` accentInk, `#2F5D4E` track); `fonts`; `@ohh/shared/ui` web components (Text, Button, Card, Badge).
- Repo checks: no hex colours in `apps/**` source or in `apps/web/app/**/*.css`; no font-scaling blocks.
- No registration page yet (S4.2 is story 8 of this batch). No App Store or Play listing, and no TestFlight or Play testing link yet (the owner's store setup is pending).

## Blocking Questions / Decisions Required

### B-1. Prices and plans on the page (reviewer; applies OC-3)
The mockup shows one household plan at $2.99/$29.99 CAD. OC-3 replaces it with two plans in USD.
- **(a) Recommended:** the pricing section heading becomes "Pick the plan that fits" with the line "Prices in US dollars, plus tax." Two cards side by side (stacked on a phone), each with a Monthly / Yearly switch-free layout: the monthly price large, the yearly price under it.
  - **Family** (accent border, as the mockup's highlighted card): "$4.99 a month" · "or $54.89 a year, one month free" · "Up to 5 people. A budget for each person plus one shared household budget." · button "Choose Family".
  - **Individual:** "$1.99 a month" · "or $21.89 a year, one month free" · "Just you, with one budget." · button "Choose Individual".
  - The hero's small line under the buttons becomes "From $4.99 a month for the whole household, or $1.99 for one person."
  - The mockup's "Save about 16%" badge becomes "Pay yearly, get 1 month free" on the Family card (yearly is 11 times the monthly price, OC-3).
  - Prices live in one place, `packages/shared/src/plans.ts` (`PLANS`: id, name, monthly and yearly amounts in cents, people and budget limits), so S4.2 and S8.1 read the same numbers. Amounts only; no Stripe ids (Stripe is paused).
- (b) Keep the mockup's Monthly / Yearly cards for Family only and put Individual in one line under them. Fewer changes to the mockup, but Individual is easy to miss.

### B-2. Store links during family testing (owner or reviewer)
AC3 says the store buttons open "the testing invites during family testing". Family testing is private: a TestFlight public link lets anyone with it join, and a Play closed-test opt-in link only works for listed testers. A public web page is the wrong place for a TestFlight public link.
- **(a) Recommended:** the two store buttons ("Get it on Google Play", "Download on the App Store") read their addresses from `packages/shared/src/store-links.ts`, which starts empty. While a link is empty the button shows "Coming soon" and isn't a link; testers get their invites by email from Apple and Google, as the owner sets up. When the listings exist, a one-line PR fills the addresses. No Vercel setting changes.
- (b) Read the addresses from `NEXT_PUBLIC_IOS_STORE_URL` and `NEXT_PUBLIC_ANDROID_STORE_URL` (RELEASE_MANIFEST names "store page links" as a Vercel variable). The owner sets them in Vercel. Same "Coming soon" when unset.
- (c) Put the TestFlight public link and the Play opt-in link on the page now, once the owner has them. Matches AC3 word for word, but anyone who finds the site can join the TestFlight test.

### B-3. Privacy, Terms and Help in the footer (reviewer)
The mockup's footer shows "Privacy", "Terms" and "Help" as plain words. The privacy policy and terms wait for the lawyer review in January (PSDD E10, R3), and there is no help page.
- **(a) Recommended:** leave the three words out of the footer until those pages exist. The footer shows "Steward" and "by Organized Household". The page's privacy section ("Your budget stays yours", with the who-sees-what list) stays, because it describes the product and is in the mockup.
- (b) Show the three words as plain text, as the mockup does. They look like links that don't work.

### B-4. Where the sign-up buttons go (reviewer)
"Sign up your household", "Choose Family" and "Choose Individual" lead to registration, which S4.2 builds next in this batch.
- **(a) Recommended:** they link to `/register`, with `?plan=family` or `?plan=individual` from the pricing cards, so S4.2 can preselect the plan (OC-2). Until S4.2 merges into the holding branch, `/register` is a 404 there; nothing reaches dev or the phones before the batch PR.
- (b) Hide the sign-up buttons until S4.2. The page would then not match the mockup in this PR.

## Decisions

### D-1. One page, with sections (FC-25)
`/` is a single page with the mockup's sections in order: top bar, hero, How it works (`#how`), For kids (`#kids`), privacy, Pricing (`#pricing`) with the store buttons, footer. The top bar links jump to the sections. No other routes.

### D-2. Content (AC1)
The mockup's words, with these changes only: the prices (B-1), "Prices in US dollars" (OC-3), and step 1 of How it works reads "Create your account on the web and choose Family or Individual." (OC-2). The two phone pictures in the hero are drawn in HTML from tokens with the mockup's invented content (Leo, the Lego set, the bike goal); they are decorative (`aria-hidden`), not screenshots and not real data. The brand mark stays the mockup's "S" square until the owner sends the logo.

### D-3. Look (AC1)
Colours only through the theme variables (`var(--ohh-…)`, from `cssVariables`), so a later colour pair changes the site too. Fraunces for headings, Inter for text, as `layout.tsx` loads them. Styles in `app/home.module.css` (the repo check scans it for hex). Buttons and links at least 44 px tall.

### D-4. Phone and computer (AC2)
Below 760 px wide: one column everywhere (hero, steps, kids, privacy, pricing cards); the top bar keeps the brand and the sign-up button and hides the three section links; the second hero phone picture is hidden; text sizes step down (hero heading 40 px). Text uses `rem`, so the browser's text size setting applies. No horizontal scrolling at 360 px.

### D-5. No daily use (AC4)
The page has no sign-in, no budget data, no forms and no calls to Supabase. Its only links go to its own sections, `/register`, and the store addresses when they exist.

### D-6. Search and page details
Title "Steward · A family budget app", a one-line description, `lang="en"`. The page is indexed (unlike `/design`).

### D-7. Tests
- Vitest, `app/page.test.ts` (replaces the placeholder test), rendering the page to HTML:
  - AC1: the hero heading, the three steps, the kids points, the privacy list, both plans with "$4.99", "$54.89", "$1.99", "$21.89" and "US dollars, plus tax"; no "$2.99" or "$29.99"; one `h1`; no hex colours in the HTML; the Family badge reads "Pay yearly, get 1 month free"; no text says "free trial" or "try free" (any case).
  - AC2: the section grids carry the CSS-module classes that switch to one column; every link and button has a minimum height of 44 px (checked in the CSS module text).
  - AC3: with empty store links, both store buttons say "Coming soon" and are not links; with addresses set (test input), they are links to those addresses opened in a new tab with `rel="noopener"`.
  - AC4: the HTML has no `form`, no `input`, and no link other than `#…`, `/register…` and the store addresses.
- `packages/shared`: `plans.test.ts` (yearly is 11 × monthly for both plans; limits Family 5 people / 6 budgets, Individual 1 / 1).
- On the Vercel preview of the PR, the reviewer can open the page at phone and computer widths (TC-4.1-2).

### D-8. No new build
Web and shared TypeScript only. The phone app does not import the new files, so the fingerprint stays Android 522c6149… and iOS cbb8d83b….

### D-9. Not built here
Registration (S4.2), checkout and the success page (S4.3, Stripe paused), owner sign-in on the web (S4.5/FC-29), privacy policy, terms and help pages (January, lawyer review), the owner's logo, other colour pairs on the site, analytics or cookies (none are added).

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | `page.test.ts` content and price checks; `plans.test.ts`; the Vercel preview beside the WebHome mockup |
| 2 | `page.test.ts` layout and touch-size checks; the preview at 360 px and 1440 px wide |
| 3 | `page.test.ts` store-button checks for empty and filled links |
| 4 | `page.test.ts` no-form, no-input, allowed-links check |
