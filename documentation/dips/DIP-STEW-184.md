# DIP-STEW-184: Face ID / fingerprint stays on after sign-out, with Sign in with Face ID

Joseph, Dec 20 ("Build it with that note"): keep Face ID / fingerprint on after sign-out, add "Sign in with Face ID / fingerprint" on Sign in, and the first time it is turned on show: "Anyone whose face or fingerprint is saved on this phone can open your Steward."

## Today (S11.10, DIP-S11.10; STEW-141)
- Face ID is a lock, not a sign-in: with it on, the idle time locks instead of signing out. The session (tokens) stays in the phone's secure storage (WHEN_UNLOCKED_THIS_DEVICE_ONLY), refresh is held, and only a strong biometric reopens it. Passcode never offered. 5 failures, cancel, phone error, biometrics removed, or 14 days from the last full sign-in on this phone each end in a full sign-out.
- B-4 (a): every sign-out removes Face ID for that person (`forgetFace` in session.tsx on SIGNED_OUT), and a fresh password sign-in starts with it off (`beginFreshSignIn`).
- Sign out = `auth.signOut({ scope: 'local' })`, which also ends that session on the server.

## Key fact
There is no way to "sign in with Face ID" after a real sign-out without keeping something that can sign in. We never keep the password. So the only safe way is: with Face ID on, **Sign out keeps the session, locked**, exactly like today's idle lock, and the Sign in screen offers to reopen it.

## Plan
D-1 Sign out with Face ID on (this person, this phone): the app goes to the Sign in screen, but the session is not ended on the server; it stays in secure storage as a locked session for that person (same storage, same held refresh). Nothing from the household is drawn. With Face ID off, Sign out is unchanged (full sign-out).
D-2 Sign in screen: when a locked session for this phone exists, it shows "Sign in with Face ID" (or face / fingerprint by phone) above the email fields, with the person's first name ("Sign in as Joseph with Face ID"). It runs the same `tryUnlock`: strong biometric only, passcode never, 5 failures in a row → full sign-out, biometrics removed → full sign-out. Cancel just stays on Sign in (no sign-out), so a tap by mistake costs nothing.
D-3 What ends the kept session for real (server sign-out + Face ID removed): (1) a password or username sign-in by anyone on this phone (STEW-141: one person's lock never survives another's sign-in; same person signing in with a password also starts fresh), (2) Turn off Face ID in Settings, (3) Delete account, (4) "Sign out completely" link on the Sign in screen under the Face ID button, (5) 14 days from the last full sign-in (B-1 below), (6) 5 failed tries, biometrics removed from the phone.
D-4 Idle timer: unchanged. Idle with Face ID on locks; STEW-183's 0 = never means no idle lock.
D-5 The explanation lives on the Settings screen, in the Face ID / fingerprint section where it is turned on (Joseph, Dec 21: "please put those explanation into the app preferences where they turn on bio metric login"), shown whether it is on or off:
- "Reopen Steward with your face or fingerprint when it locks after the minutes above, or after you sign out, instead of typing your password."
- "Anyone whose face or fingerprint is saved on this phone can open your Steward."
- "Signing out keeps a locked sign-in on this phone for 14 days from your last password sign-in. To end it, tap Sign out completely on the Sign in screen, or turn this off."
Turn on then runs the biometric check as today (no extra pop-up, since the text is always on the screen).
D-6 Remember me (STEW-182) is separate: it only fills the email/username.
D-7 Tests: vitest for the sign-out decision (face on → keep locked; off → full), Sign in button shown only with a kept session for a readable record, cancel keeps it, 5 failures end it, a fresh password sign-in ends the other person's kept session, turn-off and delete end it. Docs: DIP-S11.10 B-4 (a) superseded by this DIP.

## Reviewer additions (coordinator, Dec 21; approved with these)
D-8 On a Face ID reopen, if the held refresh fails (token revoked or expired, for example after a password change elsewhere), do a clean full sign-out with a plain message ("Your sign-in ended. Sign in with your password.") and drop the Face ID record.
D-9 The 14 days run from the last password or username sign-in only. A Face ID reopen never extends them (the `signedInMs` in the idle record is set only by a fresh sign-in).
D-10 "Sign out completely" and every D-3 ending call the server sign-out (scope local) and clear the stored session, the same as today's full sign-out. A test checks the kept session is gone from secure storage afterwards.

## Decided (Joseph, Dec 21, cmsg_01MKgWrrutmab6xbhGmsCEMnCHjR8yRAw7WYiPDRGYLYP2, answering the coordinator's suggestions)
B-1 14 days from the last full sign-in on this phone, the same as today's lock.
B-2 Sign out keeps the locked sign-in without asking each time; "Sign out completely" on the Sign in screen ends it.

Risk: high (sign-in security). What changes for safety: Sign out no longer ends the server session while Face ID is on; anyone with a face/fingerprint enrolled on the phone can reopen it within the B-1 window (the note says so). No database change.
