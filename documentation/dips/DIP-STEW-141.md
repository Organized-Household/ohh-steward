# DIP — STEW-141: Switching accounts on one phone no longer signs the new person out

| Field | Value |
|---|---|
| Story | STEW-141, filed by the coordinator on Dec 14, 2026 from the owner's testing: after switching to another account on the same phone, the first sign-in was signed out at once and a second sign-in was needed. |
| DIP ID | DIP-STEW-141 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. Batch 4, story 1 of 6 (holding branch `stories/batch-4`). One choice (B-1) with a default. |
| Sources | mobile `lib/idle.ts`, `lib/session.tsx`, `lib/face-unlock.ts`, `lib/body-font.ts`, `lib/colour-pair.ts`, `components/BodyFontProvider.tsx`, `components/ColourPairProvider.tsx`, `app/sign-in.tsx`, `app/two-step.tsx`; supabase-js auth `_recoverAndRefresh` and `_signOut` (2.120.0); DIP-S3.3, DIP-S11.10, DIP-S1.6, DIP-S1.7 |

## What goes wrong
- The idle guard keeps one record on the phone (`ohh.idle`) with the user id, the minutes and the last-use time. When a session is checked and the record belongs to **another person**, the guard signs out (fail closed, DIP-S3.3 D-4).
- The record is removed on sign-out, but only by a deferred call (`setTimeout(idle.signedOut)` in the sign-out handler). Writes that were already under way are not stopped:
  - `resumed()` (app back to the front, or a check after sign-in) reads the record, then writes it again with the new time;
  - `touched()` writes the record at most every 15 seconds, and the tap on Sign out is itself a touch;
  - `backgrounded()` writes it when the app leaves the front.
- If one of those writes finishes after the removal, the old person's record is back on the phone. The next person's sign-in then meets "another person's record" and is signed out once; the second sign-in works because that sign-out removed the record. This matches what the owner saw. It is the likely cause from code reading; the phone logs do not show the write order, so the fix also covers the case directly (D-2).

## Scope
- JavaScript only, mobile app. No database, server, web or native-module change. **Fingerprint expected unchanged**; ships as an over-the-air update.

## Decisions
- **D-1. Stale writes are dropped.** The guard keeps a generation number. `signedOut()` and `startFresh()` (D-2) move it on; every write that began under an older generation is skipped, so a write still under way when someone signs out can no longer put the old record back. The in-memory record is cleared at the same moment, before any wait.
- **D-2. A new sign-in starts its own record.** When a session arrives while the app was showing Sign in (the state was `signed-out` and the event is a sign-in, not `INITIAL_SESSION`), the app calls `idle.startFresh(userId)` before the check. It replaces whatever record is stored with a new one for this person (counting from now, with this sign-in as the last full sign-in for Face ID), so the check that follows finds this person's record and opens Home on the first try.
  - Why not just trust every `SIGNED_IN` event: supabase-js also sends `SIGNED_IN` when it restores a stored session (`_recoverAndRefresh`), so that event alone does not prove someone just typed a password. Only a session that appears while Sign in is showing counts as a new sign-in.
  - Unchanged and still fail closed: at app open, or back to the front, with a stored session, a record that is unreadable, another person's, or has a clock that went backwards still signs out (DIP-S3.3 D-4). A new sign-in is the only case where another person's record is replaced rather than treated as a warning.
- **D-3. Face ID never carries over.** On a new sign-in (D-2) the app also removes any Face ID setting stored for the person signing in. Every sign-out already removes Face ID (DIP-S11.10 B-4 (a)), so a new sign-in should always start with Face ID off; this also clears a setting left behind if a sign-out happened while the app had not yet learned who was signed in. Face ID settings are kept per person and checked against the person's id, so one person's setting was never applied to another; this closes the leftover case.
- **D-4. The kept font and colour pair go back to the defaults on sign-out.** The phone keeps the last font and colour pair it showed, so the app opens in the person's look without a flash (DIP-S1.6 B-2 (a), DIP-S1.7 D-3). Both are per person, so after a sign-out they would show the previous person's look on Sign in and on the next person's first screens until that person's own settings load. On sign-out the app now removes both kept values and switches to the default font and colour pair. A person who stays signed in keeps their look at every app open, as now.
- **D-5. What stays on the phone across people.** The household code remembered after a child signs in (DIP-S3.2 D-8) stays: it belongs to the household, not to one person, and saves the next child typing it. Notification choices are already kept per person and checked against the person's id (DIP-S11.1 B-5); the app icon's number already goes to zero on sign-out.

## Choice for the reviewer
- **B-1. The font and colour pair on sign-out (D-4).** (a) Back to the defaults on sign-out, as above. (b) Keep the last look on Sign in and only replace it when the next person's settings load (today's behaviour). **Default: (a).** The story asks that the previous person's records are never applied to the new person, and (a) is the only way to meet that for the look.

## Tests
- `lib/idle.test.ts`:
  - a `resumed()` write that finishes after `signedOut()` leaves no record (the stale write is skipped);
  - the same for `touched()` and `backgrounded()`;
  - `startFresh(B)` over A's record, then `resumed(B)`, is `active` and the stored record is B's, with `signedInMs` set;
  - without `startFresh`, `resumed(B)` over A's record still signs out (fail closed unchanged);
  - after `startFresh`, a late write from before it is skipped.
- `lib/session` wiring (source check, as for other session rules): `startFresh` and the Face ID removal run only for a session that arrives while the state is `signed-out` and the event is not `INITIAL_SESSION`, and run before the check.
- `lib/body-font.test.ts` and `lib/colour-pair.test.ts`: a new `forgetLast…` removes the kept value; a failing store never throws.
- Provider wiring (source check): the font and colour providers call the forget functions and apply the defaults when the state becomes `signed-out` after having been signed in.

## Phone taps (for the batch-4 list)
1. Sign in as one adult, open My budget, then sign out from the profile card and sign in as another adult. Home opens on the first try.
2. Same with a child username sign-in, then back to an adult.
3. After signing out, Sign in shows the default font and colours; after signing in, the person's own font and colours appear.
4. With Face ID on for one person, sign out and sign in as another person: no Face ID lock for the new person; signing back in as the first person starts with Face ID off.
5. Leave the app idle past the set minutes while signed in: it still signs out (or locks with Face ID), as before.
