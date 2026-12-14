# DIP — S11.10 Face ID to reopen a session

| Field | Value |
|---|---|
| Story | S11.10, E11 Extras (OWNER_CHANGES.md OC-11; Jira STEW-126). Batch 3, tenth story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S11.10 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Waiting for the reviewer: B-1 to B-5. |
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
1. Sign in as a parent. Menu → **Settings**: set the idle timeout to **5** minutes. Turn on **Face ID**, and pass the check when the phone asks.
2. Leave the app alone for 6 minutes, then open it: the lock screen shows. Tap **Unlock with Face ID**, pass: Home opens without your password.
3. Wait 6 minutes again. Tap **Unlock with Face ID**, then cancel the phone's check: the sign-in screen shows, and you need your password.
4. Sign in again, wait 6 minutes, and tap **Sign in with password**: the sign-in screen shows.
5. Settings → turn **Face ID** off. Wait 6 minutes: the sign-in screen shows, as before this story.
6. Sign in on a second phone (or after deleting and reinstalling the app on Android): no lock screen, and a full sign-in is needed.
7. Set the idle timeout back to what you had.
