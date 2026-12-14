# DIP — S11.10 Face ID to reopen a session

| Field | Value |
|---|---|
| Story | S11.10, E11 Extras (OWNER_CHANGES.md OC-11; Jira STEW-126). Batch 3, tenth story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S11.10 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer (Dec 14): B-1 (a) lock instead of sign-out, B-2 (a) face or fingerprint only, B-3 (a) 14 days, B-4 (a) Settings row with small print, B-5 (a) everyone, with six build notes. Built; see As built. |
| Sources | BACKLOG.md S11.10 (AC1 to AC3; intent "Device check to reopen, never to replace the first sign-in"; screen Settings; needs a store build); DVP TC-11.10-1 to TC-11.10-3; PSDD §1.3 item 10; PIB O1, §settings ("Face ID (extra)"); OC-11 (S11.10 and S11.1 add native modules, land together at the end of batch 3); DIP-S3.3 (idle timeout), DIP-S3.6 (two-step); ATD DD-07, AA-2; Execution Manifest §5.3 (no custom auth or crypto) |

## What is already there
- **Idle timeout (S3.3, `lib/idle.ts`, `lib/session.tsx`):**
  - The phone keeps the last-use time in secure storage next to the session.
  - When the person's minutes pass (30 by default, 5 to 240), the app signs out on this device and revokes this device's refresh token (`signOut({ scope: 'local' })`). The next open is a full sign-in.
  - A record that can't be trusted signs out (fail closed).
- **Session storage:** the session is in secure storage, readable only while the phone is unlocked (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). It never leaves the device and isn't copied to a new phone or a backup.
- **Two-step (S3.6):** a sign-in that still owes its code is `needs-code` and sees only the code screen.
- **Settings:** the person's own idle minutes are set on the Settings page (`app/(app)/settings.tsx`, through ShellPage). That is the backlog's screen for this story.
- **No biometric module:** the phone can't ask for Face ID or a fingerprint today. `expo-local-authentication` is Expo's own module. Adding it is a native change: both fingerprints change, and the phones need new builds (D-5).

## Blocking Questions / Decisions Required

### B-1. What "reopen" keeps on the phone
The phone's face or fingerprint check only answers "the person holding the phone passed". It doesn't give a password or a key. So to reopen without a full sign-in, there must still be a session on the phone to reopen.
- **(a) Recommended:** with Face ID on, when the idle time passes, the app **locks** instead of signing out.
  - The session stays in secure storage. Token refresh stops, and nothing from the household shows: no screens, no reads.
  - A lock screen offers **Unlock with Face ID** (or "fingerprint" on phones that use one) and **Sign in with password**.
  - A pass reopens the session and starts the idle count again (AC1).
  - A fail, a cancel, or **Sign in with password** signs out exactly as today: the session is removed and this device's refresh token is revoked. The person then signs in in full (AC3).
  - With Face ID off, nothing changes from today.
- (b) Keep signing out, and keep the password in secure storage behind Face ID, then sign in again with it. Not offered: it stores a password on the phone and is the kind of custom authentication the Execution Manifest rules out.

### B-2. The phone's passcode as a way in
- **(a) Recommended:** face or fingerprint only. If the phone offers its passcode instead, it isn't accepted, and a cancel there means a full sign-in. A child, or anyone else who knows the phone's passcode, can't reopen a parent's Steward that way.
- (b) Accept the phone's passcode too. It's easier when Face ID fails in the dark, but anyone with the passcode gets in.

### B-3. How long a locked session can be reopened
A locked session's refresh token stays valid on the server until it is used or revoked.
- **(a) Recommended:** Face ID can reopen a session for up to **14 days** after the last full sign-in on this phone. After that, the lock screen asks for a full sign-in only. 14 days covers a two-week trip without anyone typing a password, and keeps a lost phone's session from lasting for months.
- (b) 30 days.
- (c) No limit beyond Supabase's own refresh-token rules.

### B-4. Where it's turned on, and what the switch says
- **(a) Recommended:** a **Face ID** row on the Settings page, under the idle timeout. It shows only when the phone has Face ID or a fingerprint set up.
  - Turning it on asks for one check first, and the switch turns on only if that passes.
  - The row's small print says: "Anyone whose face or fingerprint is set up on this phone can reopen Steward as you." The phone's check can't tell whose face it is, which matters on a shared family phone or tablet.
  - Turning it off, or signing out, removes it from this phone.
- (b) Also offer it once right after a full sign-in ("Use Face ID to reopen Steward?").

### B-5. Who can use it
- **(a) Recommended:** everyone, children included, as the story says ("As anyone"). The setting is per person and per phone. A child on their own phone saves typing their PIN. A parent decides for their own sign-in on their own phone.
- (b) Adults only.

## Decisions

### D-1. No database change
- The idle minutes and everything else on the server stay as they are. What's stored on the phone, in secure storage (the same `WHEN_UNLOCKED_THIS_DEVICE_ONLY` setting, never loosened), is:
  - the Face ID choice, by person;
  - the time of the last full sign-in, by person.
- A new phone, a new install without the old keychain, or another person signing in has no record, so it needs a full sign-in (AC2).
- No migration, no new function, no grant change.

### D-2. `apps/mobile/lib/face-unlock.ts`
Plain TypeScript, tested without a phone:
- whether the lock applies (Face ID on for this person, within the B-3 days, the record is this person's);
- what happens on pass, fail and cancel;
- turning on (needs one pass) and off.

It calls `expo-local-authentication` through one small interface, so tests pass a stand-in. That interface uses `disableDeviceFallback: true` (B-2).

### D-3. The idle guard and the session
- `lib/idle.ts`: when the time passes, the guard asks `face-unlock` whether to lock. If not, it signs out exactly as today.
- `lib/session.tsx` gains a `locked` state:
  - The (app) group shows only the lock screen while locked.
  - Token refresh is stopped while locked.
  - A record that can't be trusted still signs out (fail closed).
- Two-step is unchanged: a session that still owed its code still owes it after an unlock.

### D-4. The lock screen and the Settings row
- The lock screen uses the sign-in screens' look (the household banner isn't shown, since nothing is read). It offers the two buttons from B-1.
- The Settings row follows B-4, through ShellPage like the rest of that page.

### D-5. Phone builds
- `expo-local-authentication` is added to `apps/mobile` at the version Expo SDK 58 lists, with its config plugin in `app.json` and the Face ID reason "Steward uses Face ID to reopen the app after it locks."
- Both fingerprints change. This lands in the holding branch with S11.1 (`expo-notifications`) at the end of batch 3, and Joseph triggers the new phone builds once the batch is in dev.
- Until those builds are on the phones, nothing in this story is reachable by an over-the-air update.

## Out of scope
- Face ID for the first sign-in, or for any action inside the app, such as approving a request.
- Noticing that a new face or finger was added to the phone. The phone's module doesn't tell the app, which is why B-4 has the small print.
- The web app.
- Changes to the idle minutes, two-step or sign-in itself.

## Tests
- Vitest `lib/face-unlock.test.ts`, with idle and session tests:
  - TC-11.10-1: with Face ID on and the idle time passed, the guard locks instead of signing out. A pass reopens the session and the idle count starts again. While locked, nothing reads and refresh is stopped.
  - TC-11.10-2: no record (new phone, new install, another person) means the idle time passing signs out as today, and the next open is a full sign-in. An untrustworthy record signs out.
  - TC-11.10-3: a fail, a cancel, the passcode offered by the phone, Sign in with password, or a session past the B-3 days each signs out with the refresh token revoked.
  - Turning on needs a pass. Turning off and sign-out remove the record. The Settings row is hidden on a phone without Face ID or a fingerprint.
- The existing idle tests stay green unchanged, because Face ID is off by default.
- Repo checks: the Settings change renders through ShellPage. The lock screen is outside the (app) shell because nothing household-specific shows, the same as the sign-in screens. Colour and client-read checks stay green.

## Phone taps for Joseph (invented data)
These need the new phone builds from the end of batch 3 (D-5).
1. Sign in as a parent. Menu → **Settings**: set the idle timeout to **5** minutes and tap **Save**. Under it, tap **Turn on Face ID** (on Android, **Turn on fingerprint unlock**) and pass the check. The line says "On for this phone."
2. Leave the app alone for 6 minutes, then open it: "Steward is locked" shows, with no family name or banner. Tap **Unlock with Face ID**, pass: Home opens without your password, and its numbers load fresh.
3. Swipe up to the app switcher with Steward open: its picture is a plain screen, not your Home.
4. Wait 6 minutes again. Tap **Unlock with Face ID**, then cancel the phone's check: the sign-in screen shows, and you need your password. Settings now shows Face ID off (signing out turns it off).
5. Sign in again, turn Face ID back on, wait 6 minutes, and tap **Sign in with password**: the sign-in screen shows.
6. Sign in again, turn Face ID on, then **Turn off Face ID**. Wait 6 minutes: the sign-in screen shows, as before this story.
7. On a phone with no face or fingerprint set up, Settings has no Face ID section.
8. Set the idle timeout back to what you had.

## As built
- **Package:** `expo-local-authentication` 58.0.3 (the SDK 58 version), with its config plugin and the Face ID reason "Steward uses Face ID to reopen the app after it locks." Both fingerprints change again with S11.1's module: Android `30398cf99f8791635e3f4e3e5a75d9eab6dbf168`, iOS `9b43223559d4e45cadbf0de05e598f8850d76709`.
- **Only a strong biometric (build note 1):** `lib/biometrics.ts` offers Face ID only when the phone reports a strong biometric set up (`getEnrolledLevelAsync` is `BIOMETRIC_STRONG`, with hardware and enrolment). The check uses `disableDeviceFallback: true` and `biometricsSecurityLevel: 'strong'`, so the phone's passcode is never offered. A phone with only a weak face unlock sees no Face ID section. The label follows the phone: "Face ID" on an iPhone with Face ID, "fingerprint unlock" on Touch ID and on Android phones with a fingerprint, "face unlock" on an Android phone whose strong biometric is a face.
- **Biometrics removed (build note 2):** each lock and each unlock asks the phone again. If nothing strong is set up any more, the lock becomes a full sign-out and the Face ID record is removed.
- **The lock (D-3, build note 3):** `lib/idle.ts` takes a `lock` step; for a record it can trust, `face-unlock` says lock or sign out. A record from before this story (no last full sign-in time), another person's, an unreadable one or a clock that went back signs out as before. The session state `locked` carries no session. The root layout keeps the screens mounted but not drawn (and hidden from screen readers) and shows the lock screen, which uses the sign-in look with no banner, names or reads. Token refresh is held while locked (`holdTokenRefresh`), even when the app comes back to the front. Closing and reopening the app while locked locks again.
- **App switcher (build note 3):** with Face ID on, a plain cover in the theme's background colour is drawn over the screens whenever the app leaves the front, and removed when it returns. On iPhone this is in place before the phone takes its picture. On Android it depends on timing; a native setting that blocks the picture would need another native change and is not in this story.
- **Unlock (build note 4):** a pass first asks the server for a fresh session (`refreshSession`). A failure, or a session for another person, signs out (S3.7 cutoff, removed two-step, revoked token). Only then does the idle count start again, and the screens start again (a new key on the navigator), so nothing read before the lock shows before fresh reads. A session that still owed its two-step code still owes it.
- **14 days (build note 5):** counted on this phone from the last full sign-in, kept in the idle record (`signedInMs`, set when a fresh record starts). It's a convenience, not a server rule; the server-side limit is follow-up item 12 in batch-3-store-release-follow-ups.md. A lock on day 13 can't be reopened on day 15.
- **Failures (build note 6):** a non-match says "That didn't match. Try again." Five non-matches in a row, counted in secure storage so closing the app doesn't reset them, sign out. A cancel, the phone's lockout or any other phone error signs out at once. A count that can't be saved signs out.
- **Sign-out removes it:** every sign-out, including "Sign in with password", a failed unlock and the 14 days running out, removes Face ID for that person on this phone (B-4 (a)), so they turn it on again after the next full sign-in.
- **Phone storage:** the Face ID record is under `ohh.face.<user id>` with the same `WHEN_UNLOCKED_THIS_DEVICE_ONLY` setting as the session. It holds only the user id and the failure count.
- **Screens:** four (app) pages that read the session token treat `locked` like `loading`, since they aren't drawn while locked. The Face ID section is on Settings under the idle timeout, inside its ShellPage, for everyone (B-5 (a)); its button is "Turn on Face ID" / "Turn off Face ID" with "On/Off for this phone".
- **Tests:** `lib/face-unlock.test.ts` (TC-11.10-1 to 3, turning on and off, the five-try count, the 14 days, biometrics removed, the source checks for the passcode setting, held refresh, refresh before showing, and the hidden screens) and `lib/biometrics.test.ts` (which biometric counts, and how each phone answer is read). The existing idle tests are unchanged and pass: without a `lock` step the guard behaves exactly as before.
