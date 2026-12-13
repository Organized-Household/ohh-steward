# DIP — S5.6 In-app badge and notices

| Field | Value |
|---|---|
| Story | S5.6 (Epic E5 People and household administration), Backlog Rev 2 |
| DIP ID | DIP-S5.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a) and one wording note, folded into D-4 ("Joseph turned on parent visibility on Dec 13"). Story 11 of family-testing batch 2 (owner, Dec 13: "continue on with stories 11 to 20, the same strategy with holding Branch"). Needs no Stripe. |
| Sources | BACKLOG.md S5.6 (and S5.3, S7.5, S11.1); PIB §6.2 ("Each change sends the other parent a notice"), §7 Notifications, A12; PSDD FC-24, FC-11, J7, screen table ("Visibility notice — pattern: Main request card"); ATD §2 ("notices" read and marked read through PostgREST and RLS), table `notices` ("Recipient reads and marks read"), §3.4 ("notices (recipient only)"), §3.5 visibility switch; DVP row 25 ("Badge count = unread notices (+ pending requests from S7.5); visibility notice view and mark read; badge on menu button and Home"), TC-5.6-1 to TC-5.6-3, VC-1–VC-9; Execution Manifest §5.3; migrations 20261212064000 (`notices`, `notice_kind`, payload check `{changed_by, old, new}`, trigger `households_visibility_notice` → `private.notify_visibility_change`), 20261212070500 (`notices` select grant, `update (read_at)` grant, policies `notices_recipient_read`, `notices_recipient_update`); s2_4 tests (recipient-only read, mark read, payload refused); DIP-S6.2 D-5 (request card slot); DIP-UX4, UX6 (title row, compact menu button) |

## What already exists
The `notices` table, its payload check, the trigger that writes one `visibility_changed` notice to every other active parent when the household's `parent_visibility` changes, and the access rules: the recipient alone reads their notices and may change only `read_at`; nobody inserts or deletes through the API. S2.4's tests already cover recipient-only reading and marking read. What is missing for the ACs: the count, the badge on the menu button, the notice on Home and the way to mark it read. No database change is needed.

## Blocking Questions / Decisions Required

No question for the owner. One question for the reviewer (B-1); the DIP is written to the recommended answer.

### B-1. What "open the notice" means (AC2; reviewer)
- **(a) Recommended:** each unread notice shows on Home as a card with a "Got it" button. Pressing it marks that notice read, the card goes and the count goes down. Nothing is marked read just by scrolling past it, so a parent who opens the app in a hurry still sees it next time.
- (b) Every notice is marked read as soon as Home shows it.

### D-1. The count (AC1; `lib/notices.ts`)
`loadNotices(client)` reads the caller's unread notices (`read_at is null`, newest first, `id, kind, payload, created_at`) through PostgREST; RLS returns only the caller's own (AC3). The badge count is the number of unread notices. `badgeCount({ notices, requests })` adds a second number that is 0 until S7.5 adds pending purchase requests (DVP row 25; Backlog scope boundary). Nothing is cached between sign-ins: the count lives in Home's state, which starts empty for each signed-in person.

### D-2. When it is read (AC1)
Home reads the notices each time it comes into view (as it already does for the banner and the person) and again when the app comes back to the front (React Native `AppState` turning `active`), since "open the app" is often a return from the background. A failed read shows no badge and no card, and is tried again on the next focus; the money part of Home is unaffected.

### D-3. The badge on the menu button (AC1)
`MenuButton` in `packages/shared/ui` gets an optional `count`. When it is above 0, a small round count sits on the button's top-right corner: "1" to "9", then "9+". Its colours come from the design tokens and the pair is added to the existing contrast test (FC-31), so it passes in every colour pair. The button's accessibility label becomes "Menu, 1 new" or "Menu, 3 new". Both the phone and web `MenuButton` take the prop (web shows it the same way; only the design page uses it there). Home passes the count to the banner's menu button.

### D-4. The notice on Home (AC1, AC2; pattern: Main request card)
A new `NoticeCards` component at the top of Home's page body, above the budget, so it shows in every Home state (set-up, not set up, no budget, error). When there are unread notices: a small heading "New for you" with the count beside it, then one card per notice, newest first, in the Main request card's look (accent tint card). A visibility notice reads:
- Title: "Parent visibility turned off" or "Parent visibility turned on".
- Body: "Joseph turned off parent visibility on Dec 13. Parents no longer see each other's personal budgets." or "Joseph turned on parent visibility on Dec 13. Parents can see each other's personal budgets again." (reviewer wording)
- "Joseph" is the display name of the person in `payload.changed_by`, read from `people` (members already read display names in their household). If that person can't be read, it says "The account owner". The date is the notice's `created_at` in the household's time zone.
- One button, "Got it" (B-1 a). It updates that notice's `read_at`; on success the card leaves and the count drops by one, then the list is read again. On failure the card stays with "Couldn't save. Check your connection and try again."
A notice of a kind the phone does not know (a later story's) is counted but shown as "You have a new notice." with "Got it", so the count never includes something the person can't clear.

### D-5. Who sees what (AC3)
No change to grants or policies. The read is the caller's own rows only by RLS; the phone never filters by another person's id. A child, an other adult and a parent who changed the setting themselves have no notices (the trigger writes none to them), so they see no badge.

### D-6. No new build
A new component, a lib file and a prop on a shared component. No app.json change and no new package, so the phone takes it by EAS Update; I check the runtime fingerprint before the PR.

### D-7. Not built here
Pending purchase requests on the badge (S7.5); the visibility switch screen (S5.3, next); push notifications (S11.1); a notice history screen; a "child deleted their account" notice (S3.4 adds its kind if it needs one).

## Acceptance checks
- AC1: with an unread notice, Home shows the "New for you" count and the card, and the menu button shows the count, when the app opens or comes back to the front.
- AC2: pressing "Got it" marks the notice read; the card goes and the count goes down by one.
- AC3: signed in as anyone else (the owner who made the change, a child, an other adult, a parent in another household), there is no card and no badge, and the database returns none of the notices.

## Tests
- pgTAP `s5_6_notices.test.sql` (on top of S2.4's): after the owner turns visibility off, the unread count read as the second parent is 1, and as the owner, a child, an other adult and a parent of another household it is 0; the second parent reads the actor's display name; marking their notice read takes their unread count to 0 and leaves another parent's notice unread; no insert or delete through the API (42501); `read_at` is the only column they can change.
- Vitest `lib/notices.test.ts`: badge count (0, 1, many, with the request number), "9+" above 9, accessibility label, notice wording for off and on, actor fallback, date in the household time zone, unknown kind wording, newest first, mark-read failure message.
- Shared specs test: the count's colour pair is in the contrast list and passes in every pair.
- Break checks: count read notices too; drop the RLS filter by reading with another person's id; mark read without the id filter; leave the card after "Got it"; each must fail a test.
- `pnpm run ci` and all pgTAP files locally.

## Owner steps
None to merge beyond the usual approval. On the phone: the badge appears only once S5.3's switch exists (or after the owner changes visibility another way); then the other parent sees the badge, opens Home, presses "Got it", and the badge goes.
