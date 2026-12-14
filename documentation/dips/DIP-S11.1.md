# DIP — S11.1 Local notifications for parents

| Field | Value |
|---|---|
| Story | S11.1, E11 Extras (OWNER_CHANGES.md OC-11; Jira STEW-117). Batch 3, ninth story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S11.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved in full by the reviewer (Dec 14): B-1 (a), checks only while the app is open, like FlockPulse, with no background task; B-2 (a) to B-5 (a), and B-2 also keeps budget names, account names and counts off the lock screen. Built; see As built. |
| Sources | OWNER_CHANGES.md OC-11 (the S11.1 change and its draft ACs; Joseph's words, Dec 14 04:27 UTC: "For notifications I want the local notification, not push. I like the notifications that fires locally based on data gathered from the backend. it's what i have with flockpulse."); BACKLOG.md S11.1 (story, AC3, dependencies S5.6 and S7.5); DVP TC-11.1-1 to TC-11.1-3; PIB A12, §settings ("notifications (extra)"); PSDD §1.3 item 1; ATD tech list ("expo-notifications ... only when their extras are picked"); DIP-S5.6 (notices and the badge), DIP-S7.5 (purchase requests and Approvals) |

## What is already there
- **Requests:** a child's purchase request is a row a parent who can answer it reads through `loadRequestSummary` (`apps/mobile/lib/approvals.ts`). The database decides who can see and answer it (`private.can_view_budget`, `private.can_edit_budget`).
- **Notices:** visibility notices are rows for one person, read through `loadNotices` (`apps/mobile/lib/notices.ts`). Only the person a notice is for can read it.
- **Badge:** Home already reads both, works out `badgeCount` (unread notices plus pending requests) and shows it on the menu button. It reads them again each time the app comes back to the front (`AppState` "active").
- **No notifications module:** the phone can't show a notification today. `expo-notifications` is Expo's own module. Adding it is a native change: both fingerprints change, and the phones need new builds (D-5).
- **How FlockPulse does it (read only, owgc-tech/flockpulse-mobile, `src/features/notifications/`):**
  - It uses `expo-notifications` with no push service and no background task.
  - When the app opens or a list refreshes, it asks the backend what is pending. If something is, it shows a notification right away (`trigger: null`) and sets the app icon's badge number.
  - Reminders for known future times (an event start) are scheduled ahead on the phone.
  - A tap on a notification is held until the signed-in part of the app is ready, then opens the right screen.
  - Nothing runs while the app is closed.

## Blocking Questions / Decisions Required

### B-1. What happens while the app is closed (owner)
A local notification can only be made by the app's own code running on the phone. No server sends anything. So when a child asks to buy, the parent's phone learns of it only when the parent's app next runs.
- (a) **Exactly like FlockPulse. Recommended, given the limits below.** The app checks when it opens or comes back to the front. It shows a notification for each new request or notice, and sets the number on the app icon. While the app is closed, nothing new arrives. The icon number keeps the count from the last check, so a request made while the parent's app is closed shows up only when they open it. That moment is also when the in-app badge would show it. No other native module.
- (b) **(a) plus background checks.** It adds `expo-background-task`, Expo's own module: a second native change in the same phone builds. The phone's system runs the same check now and then while the app is closed, and shows the notification then. On Android the system allows a run about every 15 minutes or more, when the phone isn't saving battery. On iPhone the system decides when, from how often the app is used: often a few times a day for an app opened daily, and possibly not at all for one opened rarely. It is still not instant, and Apple gives no promise of a time. This is the only way a local notification can tell a parent about a request before they open the app, which is what the story is for ("so that I can answer in time").
  - **Two rules already in the app limit (b) a lot, and this DIP keeps both as they are:**
    1. **The phone must be unlocked.** The session is kept in secure storage readable only while the phone is unlocked (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`, `lib/supabase.ts`). A background run while the phone is locked can't read it, and on iPhone most background runs happen while the phone is locked (overnight, charging, in a pocket). This setting is not loosened for this story.
    2. **The idle timeout still ends the session.** It is 30 minutes unless the person changed it (5 to 240). Once it has passed, the app signs the person out at the next open (S3.3). A background run must not keep using a session the idle rule has ended, so it skips once the idle time has passed. (With S11.10, the app locks instead of signing out, but the idle time has still passed, so the run still skips.)
  - In either case the run skips quietly. It shows no notification, no error, and doesn't sign anyone out or change the stored session or idle record. The next run, or the next time the app opens, tries again.
  - **What's left:** (b) can only help while the phone is unlocked and within the idle time (30 minutes by default) of the parent last using Steward. On Android that is sometimes. On iPhone it is rare, because the system seldom runs a background task in that window. So (b) adds a second native module, a background task and more to test, for little gain over (a). That is why (a) is now the recommendation. If Joseph later wants notifications that reach a closed app reliably, only a push service (c) does that.
- (c) Push from a server (the backlog's original S11.1). Joseph said no to this on Dec 14; listed only so the trade-off is complete.

### B-2. What the notification says (lock screen)
A notification shows on the lock screen, where anyone holding the phone can read it.
- **(a) Recommended:** general words only, with no names, amounts or budgets: "Steward: a purchase request is waiting" and "Steward: a budget's visibility changed". When there are 3 or more at once, one notification says "Steward: some things are waiting for you". No person's, budget's or account's name, no amount and no count is ever in a notification. Opening the app shows the detail behind the usual sign-in, idle lock and Face ID (S11.10).
- (b) Names and amounts ("Mia asks to buy Lego, $25.00"). More useful at a glance, but it shows a child's name and money on the lock screen.

### B-3. Who gets them, and how they turn them on
- **(a) Recommended:** parents only (the story is "for parents"). A **Notifications** row on the Account page, with a switch that is off until the parent turns it on. Turning it on asks the phone's permission. If the phone says no, the row says so and how to allow it in the phone's Settings, and only the in-app badge shows (AC2). Turning it off stops notifications and clears the icon number. Nothing asks at first launch.
- (b) Ask every parent once on Home after sign-in ("Get a notification when your child asks to buy?" Turn on / Not now), plus the Account row.

### B-4. The number on the app icon
- **(a) Recommended:** when notifications are on, the app icon shows the same number as the in-app badge (pending requests plus unread notices), set at each check. It goes to zero on sign-out and when notifications are turned off.
- (b) No icon number, notifications only.

### B-5. Which items, and only once
- **(a) Recommended:** a notification for each pending request the parent can answer, and each unread notice for them, that is newer than the last check on this phone for this person. The last check's time is kept on the phone in secure storage, by person, so a second person signing in on the same phone isn't shown the first person's items. At the very first check after turning notifications on, nothing is shown for older items; the badge already counts them.
- (b) Notify for everything still pending at each check. This repeats the same request every time the app opens.

## Decisions

### D-1. No database change
- The check uses the reads Home already makes (`loadRequestSummary`, `loadNotices`). The database's access rules decide what the phone receives, so a request in a budget a parent can't see, or a notice about a hidden budget, never reaches the phone and so never makes a notification (AC3).
- The check needs each item's id and time. Both reads already return `id` and `created_at`, so the client-reads list is unchanged. No migration, no new function, no grant change.

### D-2. `apps/mobile/lib/local-notifications.ts`
Plain TypeScript, tested without a phone:
- `newItems(requests, notices, lastChecked)`: the items to tell about (B-5).
- `notificationsFor(items)`: the words for each (B-2), with data holding only the kind and the id (never an amount or name).
- `routeFor(data)`: a request opens Approvals; a notice opens Home, where the notice card is.
- the stored last-check time, by person (in `expo-secure-store`, already in the app).

It calls `expo-notifications` through one small interface, so tests pass a stand-in.

### D-3. Where the check runs
- Home's existing load and its "back to the front" reload call the check after the reads succeed, for a parent with notifications on.
- With B-1 (b), the background task also runs it. It uses the stored session the same way the app does, makes the two reads, shows any notifications and stops. It sends nothing to the server and changes nothing there. It skips quietly, without a notice or a sign-out, when the phone is locked (the session can't be read), when the idle time has passed, when the session has run out, or when the person signed out.
- A tap on a notification waits until the signed-in part of the app is ready, then opens the screen (the FlockPulse pattern). A tap after sign-out opens sign-in and nothing else.

### D-4. The Account row
The B-3 row on the Account page, through ShellPage like the rest of that page; parents only.

### D-5. Phone builds
- `expo-notifications` is added to `apps/mobile` at the version Expo SDK 58 lists, with its config plugin in `app.json`. With B-1 (b), `expo-background-task` is added too.
- Both fingerprints change. This lands in the holding branch together with S11.10 (Face ID, also native) at the end of batch 3, and Joseph triggers the new phone builds once the batch is in dev.
- Until those builds are on the phones, nothing in this story is reachable by an over-the-air update, because an update is only offered to builds with the matching fingerprint.
- On iPhone, the first build with `expo-notifications` may ask Joseph, during the EAS build, to turn on the Push Notifications ability for the app's Apple ID. This is a setting on his Apple developer account, so it is his to accept. Local notifications don't use a push server.

## Out of scope
- A push server, push tokens or a database webhook (Joseph's Dec 14 change).
- Notifications to children (for example, "your request was approved").
- Scheduled reminders, such as "log your spending" or a period ending.
- Notification sounds or settings beyond on and off.
- Notifications on the web.

## Tests
- Vitest `lib/local-notifications.test.ts`:
  - TC-11.1-1: a new pending request and a new unread notice each make one notification, with the B-2 words, that opens Approvals or Home. Three or more make one combined notification. Items older than the last check make none. The first check makes none. The last check is kept per person.
  - TC-11.1-2: with notifications off, or the phone's permission refused, no notification is made and the icon number isn't set. The in-app badge count is unchanged.
  - TC-11.1-3: the check only uses what the reads return, so an item the database didn't return can't make a notification. No amount, name or budget is in any notification's words or data.
  - Tap routing waits for the signed-in app and does nothing after sign-out. Sign-out and turning the switch off clear the icon number.
- The existing pgTAP access tests for requests and notices are what make AC3 true; they are unchanged.
- Repo checks: the Account page change renders through ShellPage. Colour and client-read checks stay green.

## Phone taps for Joseph (invented data)
These need the new phone builds from the end of batch 3 (D-5). Use two phones: a parent's and a child's.
1. On the parent's phone, menu → **Settings** → **Turn on notifications**. Allow when the phone asks. The line says notifications are on.
2. Close the app on the parent's phone (swipe it away).
3. On the child's phone, sign in as the child and ask to buy "Lego set", $25.00.
4. Nothing comes on the parent's phone while Steward is closed. That's expected: like FlockPulse, Steward checks when it's opened.
5. Open Steward on the parent's phone. A notification "A purchase request is waiting" shows, with no name or amount. The app icon shows 1.
6. Tap the notification: Approvals opens with the Lego request. Approve it, then go back to Home: the icon number goes to 0.
7. Menu → **Settings** → **Turn off notifications**. Have the child ask again, then open Steward on the parent's phone: no notification, and the in-app badge on Home shows 1.
8. Sign in as the child: Settings has no Notifications section.

## As built
- **Package:** `expo-notifications` 58.1.11 (the SDK 58 version), with its config plugin in `app.json`. It brings `expo-application` 58.1.2 and three small JavaScript packages; the lockfile passes the supply-chain policy. No `expo-background-task` (B-1 (a)). Both fingerprints change: Android `fbf8926f7ae99daad49bbc69ce367a030f0febe7`, iOS `f404ba26801fcbb6e9f680f0dc9013a043f747b4` (from `522c6149…` and `cbb8d83b…`). These land with S11.10, and Joseph triggers the new phone builds once batch 3 is in dev.
- **Where the switch is:** the **Settings** page (`app/(app)/settings.tsx`), under Two-step sign-in, not the Account page. `app/(app)/account.tsx` is a money account's page; the person's own settings are on Settings. Parents only. It's a button ("Turn on notifications" / "Turn off notifications") with a line saying whether they're on, rendered inside the Settings page's ShellPage.
- **Which notices:** only `visibility_changed` notices make a notification, as the ACs say ("a visibility notice"). Other notices still show on Home as before.
- **When the record starts (B-5):** turning on stores the phone's time then as the last check, so what was already waiting isn't shown (the badge counts it), but a request made before the parent's next visit to Home is. After each check the last-check time is the newest item's time from the server. The phone's clock only matters for an item made within its error of the moment notifications were turned on. A record with `started` false (none are written now) only takes note at its next check.
- **What a notification holds:** the title "Steward" and one of three fixed lines; its data is only the kind, the item's id and the person's user id. A tap opens a screen only if that user id is the person signed in on the phone, and only for the kinds the app writes.
- **Icon number:** set to Home's in-app badge at each check; set to 0 when notifications are turned off and at sign-out. Sign-out also removes Steward’s notifications from the phone’s list, so they don’t stay on a shared phone or tablet (reviewer, Dec 14). The person's choice stays for their next sign-in.
- **Phone storage:** the record is in secure storage under `ohh.notify.<user id>`, with the same `WHEN_UNLOCKED_THIS_DEVICE_ONLY` setting as the session.
- **Checks in turn:** checks run one at a time, so two reads finishing together can't show the same item twice.
- **Files:** `lib/local-notifications.ts` (logic, no server reads), `lib/notifier.ts` (the only file that calls `expo-notifications`; Android channel "Requests and notices", banner with no sound), `components/NotificationsSection.tsx`, plus small changes in `home.tsx`, `settings.tsx`, `_layout.tsx` (tap routing), `session.tsx` (icon number at sign-out), `supabase.ts` (`notifyStorage`) and `approvals.ts` (the summary keeps each pending request's id and time; the columns read are unchanged).
- **Tests:** `lib/local-notifications.test.ts` covers TC-11.1-1 to 3, routing, turning on and off, sign-out, people kept apart on one phone, the words and data holding no names, amounts or counts, and no push token or server read in this code.
