# DIP — UX8 Only the page moves; the banner, menu row and footer stay still

| Field | Value |
|---|---|
| Story | UX8 (owner change, outside the backlog), like UX1 to UX7 |
| DIP ID | DIP-UX8 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer, Dec 13, with B-1 (a): the 150 ms title and Back fade |
| Base | dev at 9fd98f3 (UX7 merged). Own PR to dev; Joseph approves on GitHub and gives his merge words. |
| Source | Joseph, Dec 13, 22:49 UTC, after checking UX7 on his phone: "Yes I see the header and footer of the app now but the movement is off. I can see the footer and header moving and refreshing too, I just want to see the page move, can we do that? It doesn't give me the pro feeling" |

## Why it moves today
UX7 put the banner inside each page (`AppShell` in every screen file). The app has one Stack navigator, and when a page opens or closes the navigator slides the whole page, so the banner and the menu row slide with it and a second copy arrives with the new page. That copy also starts with a fresh row-1 measurement and title, which reads as a "refresh".

The environment footer is already drawn once below the navigator (`WithFooter` in `app/_layout.tsx`, UX3 D-3), outside anything that animates. I can't see a way for it to slide on a page change, and I can't watch the phone from here. UX8 leaves the footer where it is, and the phone check at the end has a step for it. If the footer still moves after UX8, I'll ask Joseph which page and what he did just before.

## Blocking Questions / Decisions Required
No question for the owner. One for the reviewer (B-1); the DIP is written to the recommended answer.

### B-1. How the title changes when the page changes (reviewer)
- **(a) Recommended:** the title in the menu row fades from the old one to the new one (150 ms, React Native's own `Animated`), and the Back arrow fades in or out with it, while the page slides underneath. This is how iPhone apps change a fixed title, and it reads as smooth.
- (b) The title and Back switch at once as the new page starts to slide.

## Decisions

### D-1. The shell is drawn once, above the page navigator
The signed-in pages move into a route group, `app/(app)/`. A group in brackets doesn't change any address, so `/home`, `/accounts` and every link stay as they are. The group's own `_layout.tsx` draws, once:
1. the status-bar space,
2. row 1 (emblem, family name, "Powered by Steward", initials circle) and its hairline,
3. a `Stack` navigator for the pages, filling the space between the hairline and the footer,
4. row 2 (menu button, Back, page title), floating over the top of that space as in UX6, with the page getting row 2's height as top space.

Only the `Stack` area animates when a page opens or closes; rows 1 and 2 never unmount, so they don't move, blink or re-measure. Pages keep the slide the phone uses today (from the right on iPhone, Android's own on Android). Sign in, Forgot password, the start page and the Menu stay in the root navigator outside the group, as UX7 left them.

### D-2. The title and Back come from the page that is showing
Each page tells the shell its title and where Back goes with one hook, `useShellPage({ title, back })`, called when the page comes into view (the same values UX7's `AppShell` took: "Accounts", the account's name, "Add spending" or "Edit entry", and so on; My budget gives no Back). The group layout keeps them in a small context and row 2 shows them, fading per B-1 (a). Back uses UX7's `goBack`: the previous page in the group's navigator, else the page's fallback. Each page renders its body in `ShellPage`, which is UX7's shared `Screen` with row 2's height as top space; it draws no banner.

### D-3. No blank banner and no flash
`ShellProvider` (UX7 D-2) stays and moves into the group layout. It still reads the family name and the person again when a page comes into view, so a new nickname from Settings shows on the next page, but:
- while a read is in flight, the banner keeps showing what it showed; it never goes blank or shows a loading state;
- a read that fails keeps the last good name and initials instead of falling back to "OHh Steward" for a moment;
- the only blank banner is the very first moment after sign-in, before the first read answers (as today on My budget), and signing out still clears it.

### D-4. The Menu panel
The Menu stays a see-through screen of the root navigator over the group, so opening it doesn't move the banner. Its band still runs from the banner's hairline to the footer (UX4 D-2). The banner now measures the hairline once, and again only when row 1's height changes, which is UX4's original rule; UX7's re-measure on every focus goes, since there is only one banner. The Menu's My budget row still returns to the My budget already open (UX7 D-5); I check on the phone build that `dismissTo` reaches the page inside the group, and if it doesn't, the Menu closes and then returns the group's navigator to My budget.

### D-5. Forms and the keyboard
Forms stay in the page area under the fixed top. The page scrolls the field being typed in above the keyboard on iPhone (UX7 D-4, unchanged), and a tap on Save works while the keyboard is up. On Android the system shrinks the window for the keyboard as it does today; the banner stays at the top and the footer sits just above the keyboard, as since UX3. No change to Save, Cancel or Back.

### D-6. Tests
- Vitest: the title context gives row 2 the showing page's title and Back, and My budget has none; a failed re-read keeps the last banner data; signing out clears it; `goBack` and `openFromMenu` keep their UX7 tests.
- The UX7 static check, rewritten for the new structure: every signed-in page file is inside `app/(app)/`; only the group's `_layout.tsx` draws `FamilyBanner`; no page inside the group draws `AppShell`, `FamilyBanner`, `SafeTop`, `TopRow` or its own `Screen`; every page calls `useShellPage` with a title, and every page but My budget gives Back; nothing outside the group but the listed pages (start, Sign in, Forgot password, Menu, root layout).
- Repo design checks (UX4, UX6) pointed at the group layout where the banner now lives, checking the same things.
- Break checks: draw `FamilyBanner` inside a page, drop Back from a page, give My budget a Back, blank the banner on a failed read; each must fail a test.
- `pnpm run ci`, mobile tsc, eslint and vitest; all pgTAP files; both runtime fingerprints unchanged (no new package or native module, so phones get it by update).

### D-7. Screenshots
I still can't take phone screenshots from this workspace (no browser here, and installing one was blocked on Dec 13). Instead, after the merge Joseph checks it on his phone with the steps below; a screen recording of steps 1 to 4 is the best record if he wants to send one.

## Phone check after the dev merge (about two minutes)
1. Open the app on My budget. Open the Menu and pick Accounts: only the page slides in; the family banner, the menu row and the "Preview · dev database" footer stay still, and the title changes to "Accounts".
2. Press Back: only the page slides out, and the Back arrow fades away on My budget.
3. From the Menu open People, then Add a child: each page slides; the banner and footer never move or blink.
4. Press "+" on My budget, tap the amount and type: the field stays above the keyboard and the banner stays at the top.
5. In Settings change the family nickname, then go back: the new name shows on the banner without a blank moment.

## Reviewer's note at approval
With the title set on focus, an iPhone swipe-back must not leave the old title showing until the swipe ends and then jump. Built so: row 2 follows the page navigator's events, showing a page when it starts to come in (`transitionStart` with `closing` false, which iOS sends to the page underneath as a swipe-back starts), on focus, and back to the page that stayed when a swipe is given up (`gestureCancel`). So the title fades in step with the swipe.

## Found while building
- `useShellPage` is called inside `ShellPage`, so a page gives its title and Back by rendering `<ShellPage title back>`; the static check holds every page to that.
- A Menu row now always uses `dismissTo`. From the Menu, which sits over the shell in the root navigator, `replace` would put a second shell in place of the Menu (a new banner sliding in). `dismissTo` closes the Menu and, inside the shell already open, goes back to the page if it is open further back (My budget, always) or slides it in over the page behind the Menu. Expo Router 58 resolves it that way (POP_TO the shell, then NAVIGATE with pop inside it, which pushes when the page is not open).

## Not built here
Any change to the banner's look (UX6 was "the last change in the looks"); new pages; tab bars or other navigation; anything in batch 2. Batch 2's holding branch will take dev and fit S5.6's menu badge onto the group layout's menu button when it resumes.
