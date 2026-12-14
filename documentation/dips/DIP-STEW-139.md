# DIP — STEW-139: pull down to refresh, and a friendly lost-connection message with Try again

| Field | Value |
|---|---|
| Story | STEW-139, filed Dec 14, 2026 from the owner's words: "enable "pull down to refresh". Also, if while on a screeen user lost connection, there should be a friendly message saying that and a button to "Try again". I will definitely not catch every scenario that can get the user stuck, but the idea is that we don't want the user having difficulty to get the app working again when their device's issue have been resolved." |
| DIP ID | DIP-STEW-139 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. The draft acceptance criteria in Jira are kept as written (AC1 to AC5). Three choices (B-1 to B-3), each with a default. |
| Sources | mobile `app/(app)/*.tsx` (every signed-in page), `components/BudgetHome.tsx`, `components/ShellPage.tsx`, `components/FamilyBanner.tsx`, `lib/*` loaders and their `loadFailed` / `tryAgain` texts, `lib/me.ts`, `lib/child-home.ts` (`homeKindFor`); shared `ui/components.native.tsx` / `components.web.tsx` (`Screen`); web `app/invite/*`, `app/reset-password/*`, `app/register/*`; `@supabase/auth-js` error helpers (`isAuthRetryableFetchError`, `isAuthApiError`, `isAuthSessionMissingError`) |

## What the app does today
- **Loaders.** Each page's loader turns any failure (no connection, a server error, a refused session) into one `{ status: 'error' }` or `null`. It cannot tell a dropped connection from anything else.
- **Pages that already show a message and Try again (16):** My budget (parent and child), Accounts, Account, Add spending, Allowances, a child's Allowance, Requests, Ask to buy, Categories, Delete account, Goals, Goal, Household, Import, People, Transactions, Two-step setup. Their text is "Couldn't load … Check your connection and try again." It is friendly, but it never says the connection is the problem when it is, and it can't say when it isn't.
- **Pages that get stuck or mislead when a load fails (5):**
  - Add an adult, Add a child: a failed "who am I" read is treated as "not a parent", so they show the not-allowed text.
  - New goal: shows the failure text with no Try again.
  - Preferences: sections that failed to load just don't show.
  - Menu: has Try again; not a page in the shell, unchanged except for the wording (D-2).
- **Empty states that can hide a refused session:** My budget shows "You don't have a budget yet." when the person can't be found (`my_person` returns no row, for example after being removed from the household while still signed in).
- **Pull down to refresh:** none. A page reloads only when it comes back into view, or on Try again where there is one.
- **Web app:** the invite page and the reset-password page read from the server when they open. A failure there shows a closing message and no way to try again, and the link's token has already been taken out of the address bar, so reloading the browser page doesn't help either.

## Scope
- Mobile: every signed-in page that shows server data, the Menu, and My budget's empty states.
- Web: the invite page and the reset-password page (the only web pages that read from the server when they open). The register page only sends on Submit and already shows a message; its offline wording joins D-2.
- Saving while offline (Save, Send, Approve and so on) keeps its existing error banners. It isn't a page load, and the person can tap the button again.
- **JavaScript only.** `RefreshControl` is part of React Native, and the connection check uses the Supabase client the app already has. No new native module (no NetInfo), so the **fingerprint is expected unchanged** (checked before the PR) and the merge ships as an update.
- No database change.

## Decisions
- **D-1. Pull down to refresh (AC1).** The shared `Screen` gets an optional `onRefresh` that adds a `RefreshControl` to its scroll view, showing the spinner while the reload runs. `ShellPage` passes it through. Every page in D-4's list passes its own reload function (the same one Try again calls), so a pull reloads exactly what Try again would. My budget also refreshes the menu badge and the banner (`useShell().refresh`). The spinner has to show below row 2, which floats over the top of the page:
  - Android: `progressViewOffset` set to row 2's height.
  - iPhone: the page's top space moves from padding to the scroll view's `contentInset` (with a matching starting offset), which is how iOS places the spinner below a floating bar. The page looks the same at rest.
  - The web `Screen` ignores `onRefresh` (browsers have their own reload).
- **D-2. One "couldn't load" panel (AC2, AC3).** New `components/LoadProblem.tsx` replaces each page's own Banner + Try again. It gets the page's existing "Couldn't load …" text as a fallback and a Try again handler. When it appears, it runs a quick connection check (D-3) and shows one of three messages:
  - **No connection:** "You're offline, or the connection dropped. When you're back online, tap Try again." Button: **Try again**.
  - **Session refused:** "Steward couldn't open your account just now. Try again, or sign out and sign in again." Buttons: **Try again** and **Sign out** (the same sign-out on this phone as the profile card).
  - **Anything else:** the page's own text, as today. Button: **Try again**.
  - While the check runs, it shows the page's own text, so nothing flickers on a slow line. No raw error text is ever shown.
- **D-3. The connection check.** New `lib/connection.ts`:
  - `classifyCheck(outcome)` is a pure function. A network failure, a fetch `TypeError` or a timeout gives `offline`. A missing session or an auth error with status 401 or 403 gives `refused`. Anything else gives `reached`.
  - `checkConnection(auth)` calls `auth.getUser()`, a real round-trip to Supabase that also says whether the session is still good. It gives up after 8 seconds and counts that as offline.
  - Nothing is stored and nothing is signed out by the check itself.
- **D-4. Where it applies.** The 16 pages above swap their Banner + Try again for `LoadProblem` and pass `onRefresh`. Add an adult and Add a child show `LoadProblem` when the "who am I" read fails, instead of the not-allowed text. New goal gains Try again. Preferences shows `LoadProblem` in place of a section that failed to load. The Menu keeps its own layout but takes D-2's wording. Design (a fixed sample page) gets neither.
- **D-5. My budget's empty states (AC3).** Before My budget shows "You don't have a budget yet.", or treats a person with no row as an ordinary budget view, it runs the same check. Only if the check reaches the server with a good session does the empty text show. Otherwise it shows `LoadProblem`. (B-2 covers the no-person case.)
- **D-6. Getting going again (AC4).** Try again and pull to refresh both re-run the page's own loader and, on My budget, the shell's banner read. Supabase's client refreshes an expired access token on its next call, so once the device is back online one tap is enough. No sign-out, reinstall or restart needed. A test drives a failing-then-working client through Try again to show the page recovers.
- **D-7. Web (AC5).**
  - Invite: the token stays in memory (it already does, `tokenRef`). A network failure during the lookup shows the D-2 offline line with a **Try again** button that repeats the lookup. Closed or expired invites keep their own message, with no Try again.
  - Reset password: the link's tokens stay in memory too. A network failure while opening the link shows the offline line with **Try again**. An expired or invalid link keeps its message.
  - Register: the existing failure text becomes the offline line when the send fails for lack of a connection.
  - `invite-flow.ts` and `reset-flow.ts` return an `offline` result kind, so the pages can tell it apart.

## Choices for the reviewer
- **B-1. Wording of the offline line.** (a) "You're offline, or the connection dropped. When you're back online, tap Try again." (b) "No connection. Check your Wi-Fi or data, then tap Try again." **Default: (a).**
- **B-2. A signed-in person with no person row.** This can happen after being removed from a household while still signed in. (a) Treat it as refused: the D-2 refused message with Try again and Sign out. (b) Keep today's budget view with "You don't have a budget yet." **Default: (a).** Today it leaves the person on an empty screen with no way forward but finding Sign out.
- **B-3. Reload when the app comes back to the front.** (a) No: pull or Try again only, as the story asks. (b) Also reload the showing page whenever the app returns to the front. **Default: (a).** (b) adds server reads each time the app is opened and isn't needed for AC4.

## Tests
- `lib/connection.test.ts`: `classifyCheck` for offline (retryable fetch error, `TypeError`, timeout), refused (missing session, 401, 403) and reached; `checkConnection` with fake auth clients, including the 8-second timeout.
- `LoadProblem` choice of message and buttons from the check's result (pure helper `loadProblemView`).
- Source checks: every page in D-4 passes `onRefresh` and renders `LoadProblem` in its failure branch, none still has its own failure Banner, and Design has neither. `Screen` adds a `RefreshControl` only with `onRefresh`.
- Recovery: a page loader fed a client that fails once and then works gives `error` and then `ok` through the same reload handler.
- Web: `lookupInvite` and `openRecoveryLink` return `offline` on a network failure and keep their closed and expired answers; the pages show Try again only for `offline`.
- My budget: the empty text shows only after a `reached` check; `none` with B-2 (a) shows the refused panel.

## Phone taps for the owner
1. On My budget, pull the page down. A spinner shows under the title row, and the page reloads.
2. Pull down on Accounts, Transactions and People: each reloads the same way.
3. Turn on Airplane mode, then open Accounts from the Menu. You see "You're offline, or the connection dropped…" and a **Try again** button, with no technical text.
4. Turn Airplane mode off and tap **Try again**: the accounts show. Do the same with a pull instead of Try again on another page.
5. With Airplane mode on, open Add a child. You see the offline message, not "only parents can add".
6. On the web, open an invite link with the laptop's Wi-Fi off: the page says you're offline with **Try again**. Turn Wi-Fi on and tap it: the invite shows.
