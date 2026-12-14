# DIP — STEW-150 Evergreen brand everywhere

| Field | Value |
|---|---|
| Story | STEW-150. Its own PR to dev, ahead of batch 4 (Joseph, Dec 14: "Yes branding first"). |
| DIP ID | DIP-STEW-150 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Draft, for review. |
| Sources | Jira STEW-150 (Joseph, Dec 14: "Let's use Evergreen as default on everything."); brand files in the project folder `ohh-brand/evergreen/` (logo, mobile icon, Steward icon set); DIP-UX3 D-4 (the emblem slot `assets/steward-logo.png`; owner's words: "If the family emblem don't exist, default is the OHh-Steward logo.") |

## What is already there
- The phone app has **no app icon and no splash** set in `apps/mobile/app.json`, so the builds show Expo's default icon.
- Evergreen is already the default colour pair (`DEFAULT_COLOR_PAIR = 'evergreen'` in `packages/shared/src/tokens.ts`); people can pick another pair for themselves (STEW-144). That stays.
- The Home banner shows a placeholder emblem (`assets/steward-logo.png`, a 192 px square with "OHh" in it, DIP-UX3 D-4), 48x48.
- Sign in and Forgot password show "Powered by:" and the word "OHh Steward" in large type (`components/PoweredByBlock.tsx`).
- The web app has no favicon, Apple touch icon or web manifest.
- SDK 58 builds a splash screen only through Expo's own `expo-splash-screen` module; without it the phone shows a plain screen while the app starts.

## Blocking Questions / Decisions Required

### B-1. The splash screen
- **(a) Recommended:** add `expo-splash-screen` (Expo's own module, the SDK 58 version) with the Evergreen dark green `#173F33` background and the reversed (light) OHh logo in the middle. It is a new native module, so it needs Joseph's word (his rule so far allows only expo-notifications, expo-local-authentication and expo-document-picker). The app icon already needs new phone builds, so it adds no extra build.
- (b) No splash module: the app icon and logo change, and the start screen stays plain (Android 12 and later show the app icon on a plain background by themselves).

### B-2. The emblem in the Home banner
- **(a) Recommended:** the Steward icon (the house with the three gold bars, the same picture as the app icon), because the banner's emblem is a 48x48 square and the OHh wordmark is wide (about 2 to 1). The wide OHh logo goes on Sign in and Forgot password, in place of the large "OHh Steward" text under "Powered by:".
- (b) The wide OHh logo in the banner, 48 tall and about 100 wide, which leaves less room for the family's name.

## Decisions (assuming the recommended options)

### D-1. App icon
- `apps/mobile/assets/icon.png` = `evergreen/mobile/app-icon-1024.png` (1024 square, no transparency, as Apple requires); `app.json` `expo.icon`.
- Android adaptive icon: `apps/mobile/assets/adaptive-foreground.png` = `evergreen/mobile/android-adaptive-foreground.png`, background colour `#173F33` (`expo.android.adaptiveIcon`).

### D-2. Splash (B-1 (a))
`expo-splash-screen` in `plugins` with `backgroundColor: "#173F33"`, `image: ./assets/splash-logo.png` (the reversed OHh logo), `imageWidth: 200`, `resizeMode: "contain"`. The app hides it when the first screen is ready (the module's default), so nothing in the app code changes.

### D-3. In the app
- `assets/steward-logo.png` is replaced by the Steward icon at 192 px (the web `icon-192.png`), so the banner emblem changes with no code change (B-2 (a)). The banner keeps its 48x48 size and rounded corners.
- `components/PoweredByBlock.tsx` shows `assets/ohh-logo.png` (the normal logo, dark green on the light page), about 160 wide, in place of the large text, with "OHh Steward" as its accessible name.
- Evergreen stays the default colour pair; nothing about the colour picker changes.

### D-4. Web
`apps/web/public/`: `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `site.webmanifest` from `evergreen/steward-icon/web/`. The manifest gains `short_name: "Steward"`, `theme_color` and `background_color` `#173F33`, `display: "standalone"`. `app/layout.tsx` metadata names them (`icons`, `manifest`), so every page has them. The SVGs were checked: plain shapes and colours, no scripts or links.

### D-5. Builds
The icon, adaptive icon and splash change both fingerprints, so after the merge the phones need new builds (Joseph's standing rule: start them without asking). The update channel keeps working for the old builds until they are replaced.

### D-6. Logos in each person's colour pair (owner, Dec 14)

Owner, Dec 14: "evergreen "is default" everywhere", the logos "should change to that color combo as well" when the colour is changed, and "color picking is not a family pick it's an individual pick". So:

1. The OHh logo (Sign in, Forgot password, the lock screen) and the Steward emblem (Home banner) come in all five pairs, from the brand files: `assets/brand/<pair>-logo.png` (840 wide) and `assets/brand/<pair>-emblem.png` (192 by 192). `components/brand-images.ts` maps each pair to its two files; `lib/brand.ts` `brandImageFile()` names them, Evergreen for anything unknown.
2. They follow the pair on screen from `ColourPairProvider`, unchanged: the signed-in person's own pair (my_person), and before sign-in the last pair this phone showed (only the pair's name is kept on the phone), Evergreen when none. Sign-out keeps today's behaviour.
3. The app icon and the splash are fixed in the build and stay Evergreen (B-1, D-1, D-2).
4. Images bundled from JS ship by EAS Update, so D-6 adds no new phone build beyond D-5.

## Tests
- Vitest: `app.json` names the icon, adaptive icon (background `#173F33`) and the splash plugin with that colour; each file it names exists and is a PNG of the right size (1024 square for the icon and foreground); the banner emblem file is the Steward icon; PoweredByBlock shows the logo image with an accessible name; the web layout's metadata names the favicon, Apple touch icon and manifest, and each file exists in `public/`; the manifest parses and has the theme colour.
- Fingerprints change (checked before the PR).

## Phone taps (after the new builds)

- D-6: in Preferences pick Harbour: the Home emblem turns navy and coral. Sign out: Sign in shows the Harbour logo. Pick Evergreen again: both go back to green.

1. The home screen shows the Steward icon (dark green, white roof, gold bars); on Android a long press shows the same icon in a round or squircle shape.
2. Opening the app shows the dark green start screen with the light OHh logo.
3. Sign in shows "Powered by:" and the OHh logo.
4. Home: the banner emblem is the Steward icon.
5. On the web, the browser tab shows the Steward icon; adding the site to the iPhone home screen shows it too.
