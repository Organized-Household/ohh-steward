# DIP — UX7 Every signed-in page inside the app shell

| Field | Value |
|---|---|
| Story | UX7 (owner change, outside the backlog), like UX1 to UX6 |
| DIP ID | DIP-UX7 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a): a Back arrow after the menu button on every page but My budget; the design sample page is included. |
| Base | dev at 29833a5 (batch 1 merged). Own PR to dev; Joseph approves on GitHub and gives his merge words. |
| Source | Joseph, Dec 13, 22:09 UTC, with two screenshots: "My budget page is in the app. See the second shot the account page took the whole screen, I don't see the header and footer anymore. We should have the pages all of them in the app, where you can always see the header banner and the footer" |

## What is there today
Only Home ("My budget") draws the shell: row 1 is the family banner (emblem, family name, "Powered by Steward", initials circle) with a hairline under it; row 2 is the slim floating row with the menu button at the left and the page title at the right (UX4, UX6). Every other signed-in page is its own full-screen page with a Back arrow and a large title (UX1 D-5, `TopRow` inside `SafeTop`), so the banner and menu row disappear. The environment footer ("Preview · dev database") is already drawn once for the whole app in `_layout.tsx` and shows on every page, including Joseph's second screenshot; what is missing is the banner and row 2.

## Pages that open outside the shell (dev 29833a5)
| Page | File | Opened from | Who |
|---|---|---|---|
| Accounts | `app/accounts.tsx` | Menu, Home set-up step 2 | Everyone |
| One account (view, edit, add) | `app/account.tsx` | Accounts | Everyone (edit by role) |
| Add spending and Edit entry | `app/add-spending.tsx` | "+" on Home, Menu, Transactions | Everyone |
| Transactions | `app/transactions.tsx` | Menu | Everyone |
| Savings goals | `app/goals.tsx` | Menu | Everyone |
| One goal | `app/goal.tsx` | Savings goals | Everyone |
| New goal | `app/new-goal.tsx` | Savings goals | Everyone |
| People and privacy | `app/people.tsx` | Menu | Parents |
| Add a child | `app/add-child.tsx` | People | Parents |
| Invite an adult | `app/invite-adult.tsx` | People | Parents |
| Categories | `app/categories.tsx` | Menu, Home set-up step 1 | Parents |
| Settings | `app/settings.tsx` | Menu | Everyone |
| Design sample (preview builds only) | `app/design.tsx` | Settings | Testing only |

Each of these also returns bare loading and error pages (`<Screen state="loading">`, "Couldn't load"), which today show without any top at all.

Stay outside the shell, on purpose: Sign in, Forgot password and the start page (`index.tsx`), because before sign-in there is no household to show; and the Menu itself, which is the side panel that opens below the banner's hairline.

## Blocking Questions / Decisions Required
No question for the owner. One question for the reviewer (B-1); the DIP is written to the recommended answer.

### B-1. How a page goes back (reviewer)
- **(a) Recommended:** row 2 holds the menu button, then a small Back arrow (44 by 44 touch area, same height as the menu button) on every page except My budget, then the title at the right. Back goes to the previous page, or to the page's current fallback when there is none (Accounts, People and the rest go to My budget; one account goes to Accounts), exactly as `TopRow` does today. iPhone's swipe-back and Android's back button keep working.
- (b) No Back arrow: the menu button only; going back is the swipe or Android's back button, or the Menu. Cleaner row, but there is no visible way back on an iPhone without knowing the swipe.

## Decisions
### D-1. One shell for every signed-in page
A new `AppShell` component (`components/AppShell.tsx`) draws the status-bar space, row 1 and row 2 (today's `FamilyBanner`, unchanged in look), and the page under row 2 with row 2's height as top space (UX6), so nothing starts hidden. Each page in the table above becomes `<AppShell title=… back=…>` with its content inside, and stops using `SafeTop` and `TopRow`. Its loading, error and empty states render inside the shell too, so the banner never blinks away. Home moves to the same component, so all pages are built one way. A static test lists `app/*.tsx` and fails if a signed-in page draws its own top instead of `AppShell` (D-6), so a later story can't add a page outside the shell by accident.

### D-2. The banner's data is read once, not per page
Today Home reads the family name (`loadHouseholdAlias`) and the person (`loadMe`) each time it comes into view. A small `ShellProvider` in `_layout.tsx`, inside `AuthProvider`, holds those two results for the signed-in person and reads them again whenever any shell page comes into view, so a nickname changed in Settings shows on the next page. Same two reads Home makes today, through the same access rules; no new query, table, function or permission. Signing out clears it. If a read fails, the banner shows the household fallback it shows today.

### D-3. Row 2 on each page
Menu button at the left; Back arrow after it (B-1 a) on every page but My budget; the page title at the right, in row 2's font (UX6), replacing today's large title line. Titles are the ones the pages use now ("Accounts", the account's name, "Add spending" or "Edit entry", "Transactions", "Savings goals", the goal's name, "New goal", "People", "Add a child", "Invite an adult", "Categories", "Settings"). A long title wraps, as no text in the app is cut (S1.4 AC4). The menu button opens the same Menu panel from any page, below the banner's hairline (UX4 D-2 already measures that line from the banner).

### D-4. Forms (Add spending, Edit entry, New goal, Add a child, Invite an adult, account add and edit, child PIN reset)
They sit in the shell like every other page, not full screen: banner and row 2 stay, the form scrolls under row 2. Because the banner now takes about 100 points at the top, the shared `Screen` scroll view gets React Native's own keyboard handling (`automaticallyAdjustKeyboardInsets` on iPhone, `keyboardShouldPersistTaps="handled"`; Android already resizes the page for the keyboard), so the field being typed in scrolls into view above the keyboard and a tap on Save works while the keyboard is up. Save and Cancel do what they do today (Save goes back to the page it came from). Back or a Menu row while typing leaves without saving, which is what Back does today; I add no "discard changes?" question, since that would be new behaviour. The "+" button stays on My budget only.

### D-5. Menu rows from a page that isn't My budget
The Menu opens pages with `router.replace` today. From a page deep in the stack, choosing "My budget" would stack a second Home; it goes back to the existing My budget instead (expo-router's `dismissTo`; I confirm the installed version has it when building, and otherwise go back down the stack to Home). Other rows keep today's behaviour.

### D-6. Tests
- Vitest: Back shown on every page but My budget and its fallback; the Menu's My budget row returns to the existing Home; `ShellProvider` reads once and again on focus, and clears on sign-out; the static page check (every signed-in `app/*.tsx` uses `AppShell`, none uses `SafeTop` or `TopRow`; sign-in, forgot password, index and menu are the listed exceptions).
- Break checks: put one page back on `SafeTop` + `TopRow` (static check fails); show Back on My budget (test fails); drop the sign-out clear (test fails).
- `pnpm run ci`, mobile tsc, eslint and vitest; all pgTAP files (no database change, so they should be unchanged).

### D-7. No new build
No new package, no native module, no app.json change: the phone takes it by EAS Update after the dev merge. I check both runtime fingerprints stay as they are before the PR.

### D-8. Batch 2
Batch 2 is on hold (Joseph, Dec 13). Its holding branch already has S5.6, which also touches `FamilyBanner` and `home.tsx` (the menu badge and the notice cards). When batch 2 resumes I merge dev into the holding branch and fit S5.6 onto `AppShell` in that merge commit, which goes through the usual review; the badge then shows on every page's menu button.

## Not built here
New pages for Menu rows marked "Coming soon"; any change to the banner's look (UX6 was "the last change in the looks"); a discard-changes question on forms; tablets in landscape; anything in batch 2.

## Owner check on the phone after the dev merge
Open each Menu row and Settings: the family banner, the menu row with the page title and the footer show on every page; Back returns to where you were; on Add spending, the keyboard doesn't cover the field you're typing in.

## Found while building
- The Menu panel opens just below the banner's hairline, which the banner measured once and cleared when it left the screen (UX4 D-2). With a banner on every page, going back from a page cleared the line while My budget's banner was still showing, so the next Menu would have opened over the banner. The banner now measures the line each time its page comes into view and no longer clears it; the line is in the same place on every page.
