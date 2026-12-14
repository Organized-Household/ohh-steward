# DIP — STEW-146: the Face ID row stays when Face ID is turned off for Steward in the iPhone's Settings

| Field | Value |
|---|---|
| Story | STEW-146, filed by the coordinator on Dec 14, 2026 from the owner's report at 17:46 UTC: "I was on Leo's account, I tried the face id, then change my mind and cancelled... now i don't see the face id option in setting anymore." Confirmed at 17:49 UTC: "yup its back on" (after turning Face ID back on for Steward in the iPhone's Settings). |
| DIP ID | DIP-STEW-146 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. Built on the fix plan the coordinator accepted on Dec 14 (17:51 UTC), including keeping the lock's sign-out while Face ID is blocked. One wording choice (B-1) with a default. |
| Sources | mobile `lib/biometrics.ts`, `lib/face-unlock.ts`, `components/FaceUnlockSection.tsx`; expo-local-authentication's iOS module (`hasHardwareAsync`, `isEnrolledAsync`, `supportedAuthenticationTypesAsync`); DIP-S11.10 |

## Cause
- The Face ID section is drawn only when `phoneBiometrics.available()` finds a strong biometric; otherwise it draws nothing.
- The first time the app asks for Face ID, iOS asks "Do you want to allow Steward to use Face ID?". Tapping **Don't Allow** turns Face ID off for the whole app on that iPhone (every person who signs in there). From then on iOS answers the app's check with "biometry not available", so the module gives `hasHardware` false and `isEnrolled` false, and the section vanishes. The phone still reports its kind as Face ID (`supportedAuthenticationTypesAsync` includes facial recognition), which is how the app can tell this case apart from a phone with no Face ID.
- A plain Cancel stores nothing (`turnOnFace` returns not-passed and writes nothing).
- While Face ID is blocked, an idle lock finds no biometric, removes that person's Face ID setting and signs out as today. That stays (coordinator, Dec 14): after allowing Face ID again, the person turns it on again in Steward.

## Scope
- iPhone only. Android has no per-app Face ID permission, so nothing changes there. A phone with no Face ID or Touch ID, or none set up, still shows no section.
- JavaScript only. `Linking.openSettings()` is part of React Native; no new native module, so the fingerprint should stay the same (checked before the PR).

## Decisions
- **D-1. Telling "blocked" apart.** `lib/biometrics.ts` gets `blockedFrom(os, hasHardware, types)`: true only on iOS, with no usable biometric (`hasHardware` false) and facial recognition among the phone's types. `phoneBiometrics` gains `blocked()`, which reads the same module answers. `available()` is unchanged, so locking and unlocking keep treating a blocked phone as off (fail closed).
- **D-2. What the section shows when blocked.** The usual heading (Face ID) and the two small-print lines stay. In place of the On/Off line and the button: the line "Face ID is turned off for Steward. To use it, open the iPhone's Settings, tap Steward and turn on Face ID." and a secondary button **Open iPhone Settings**, which calls `Linking.openSettings()` (it opens Steward's own page in the iPhone's Settings). If that call fails, the line alone stays.
- **D-3. Checking again.** The section reads the phone's state again whenever the app comes back to the front (`AppState` becomes active), so the row updates as soon as the person returns from Settings. It also reads again after a turn-on try that didn't pass, so tapping Don't Allow shows the blocked line at once instead of the "didn't pass" message alone.
- **D-4. Turning on after allowing.** Once Face ID is allowed again, the section looks as it does today (Off for this phone, Turn on Face ID). Nothing is turned on by itself.

## For the reviewer
- **B-1. Wording.** Default as D-2. Alternative: shorter, "Face ID is off for Steward in the iPhone's Settings." with the same button.

## Tests
- `lib/biometrics.test.ts`: `blockedFrom` is true on iOS with Face ID among the types and no usable biometric; false on Android, on an iPhone with Touch ID only, on a phone with no biometric types, and when Face ID works.
- `lib/face-unlock.test.ts`: with a blocked phone (`available()` null), `shouldLock` still removes the record and signs out, and `tryUnlock` still signs out.
- Source checks on `FaceUnlockSection`: it draws the blocked line and the Open iPhone Settings button when blocked, calls `Linking.openSettings()`, listens to `AppState`, and reads again after a turn-on try that didn't pass; the text lives in `FACE_TEXT`.

## Phone taps (after the update reaches the phone)
- In the iPhone's Settings, tap Steward and turn Face ID off. Back in Steward, open Preferences: the Face ID section shows "Face ID is turned off for Steward…" and Open iPhone Settings.
- Tap Open iPhone Settings: Steward's page in the iPhone's Settings opens. Turn Face ID on and go back to Steward: the section shows "Off for this phone." and Turn on Face ID.
- Tap Turn on Face ID and pass the check: it says "On for this phone."
