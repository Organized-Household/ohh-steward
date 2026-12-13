# DIP — UX1 Sign-in, headers, eye icon and family banner in the FlockPulse layout

| Field | Value |
|---|---|
| Story | UX1, owner design feedback (not a Backlog Rev 2 story; added on the owner's word, Dec 13, 2026) |
| DIP ID | DIP-UX1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Draft for the reviewer. Two questions for the reviewer (B-1 eye icon library and builds, B-2 what "alias" means). One owner step after merge (install the new Android and iPhone builds). |
| Sources | Owner's message Dec 13, 2026 04:37 UTC with 4 screenshots (FlockPulse sign-in, Steward sign-in, FlockPulse home header, Steward home); flockpulse-mobile `app/(auth)/login.tsx`, `src/features/tenant/components/CommunityBanner.tsx`, `src/features/auth/components/PasswordInput.tsx` (read Dec 13); DESIGN_DIRECTION.md (Evergreen, light mode only, 44px targets, the password-eye rule from Dec 13); DIP-S1.3 (EnvironmentLabel), DIP-S1.4 (components, design sample), DIP-S3.1 (sign-in), DIP-S3.2 (username sign-in), DIP-S6.1 D-7 (which screens drew their own top rows); access rules migration 20261212070500 (`households_read` policy, table SELECT grant on `households` for `authenticated`) |

## Owner's words (Dec 13, 2026)

> I like the FlockPulse format of login screen. I'll give you the logo when it becomes available. I don't like the sign-in at the top, that should go away. I don't like the eye icon you used. Please use the one in FlockPulse. I like the size of the FlockPulse header. I want the family's Alias and their emblem to be the banner and under it is small fonts of powered by Steward

## Blocking Questions / Decisions Required

### B-1. The FlockPulse eye needs a native library, so new builds (reviewer)
FlockPulse's eye is Lucide's `Eye` / `EyeOff` (`lucide-react-native`, size 20, muted colour), which draws with `react-native-svg`. Steward has no SVG library on the phone, and `react-native-svg` is native code: adding it changes the runtime fingerprint on both platforms, so app updates stop reaching the current tablet and iPhone builds until each installs a new build.
- **(a) Recommended:** add `react-native-svg` 15.16.0 (the version Expo SDK 58 lists) and `lucide-react-native` 1.91.0 to the phone, and `lucide-react` 1.91.0 to the web, so the eye is exactly FlockPulse's on both. Afterwards: one Android build and one iPhone build. The SVG library is also what the real logo and family emblems will need later, so the builds are paid once, while there are only two test devices.
- (b) Ionicons `eye-outline` / `eye-off-outline` from `@expo/vector-icons` (uses `expo-font`, already in the build): no new build, but it is a different icon from FlockPulse's.

### B-2. "Alias" is the household name (reviewer; owner may say otherwise)
The household already has a name (`households.name`, 1 to 60 characters, entered at registration), and every member can read their own household's row today (`households_read` policy, table SELECT grant). **Recommended:** the banner shows `households.name` as the family's alias. No migration. If the owner means a separate nickname, that is a new column and a migration, in its own story.

### D-1. No default header on any screen (owner: "the sign-in at the top, that should go away")
The root `Stack` gets `screenOptions={{ headerShown: false }}`, so no screen shows expo-router's header ("sign-in", "home", "forgot-password", "design", "index"). Home and Menu already draw their own tops (DIP-S6.1 D-7). Screens that lose their system Back button get their own top row (D-5).

### D-2. Sign-in in the FlockPulse layout (owner: "I like the FlockPulse format of login screen")
Order, top to bottom, inside the safe area, on Evergreen colours (light mode; dark mode stays Day-2):
1. "Powered by:" in small muted text (13), top left of the logo block.
2. Logo block, centred: until the owner sends the logo, the wordmark "OHh Steward" in the display font (Fraunces), `dark` colour, large (hero size), no dark box. The logo later replaces it as one image file (`apps/mobile/assets/steward-logo.png`; a square PNG about 640 by 640, shown at up to 280 by 280).
3. Email, Password (with the eye, D-3).
4. Sign in, full width, primary.
5. "Forgot password?" centred, as a link in `mid`.
6. "Sign in with a username instead" stays (child sign-in, S3.2), as a secondary button under it. The username form keeps the same layout with its own three fields.
- The environment label ("Preview · dev database") stays above "Powered by:" on non-production builds only (S1.3 AC3).
- "Design sample" leaves the sign-in screen: it is a developer link. It moves to the bottom of Settings, still on development and preview builds only (`designSampleEnabled()`), so it never shows in production.
- The forgot-password screen gets the same "Powered by:" and wordmark block, so the two screens match.

### D-3. The eye is FlockPulse's (owner: "Please use the one in FlockPulse")
Following B-1 (a): the shared `Input` shows Lucide `Eye` while hidden and `EyeOff` while shown, size 20, in `muted` (FlockPulse uses its muted text colour; `muted` on `card` is 6.4 or better, above the 3:1 needed for an icon). Everything else from the Dec 13 rule stays: 44 by 44 target at the right side, its own label ("Show password" / "Hide password", "Show PIN" / "Hide PIN"), the field keeps its own label. The hand-drawn eye (views on phone, inline SVG on web) is removed. DESIGN_DIRECTION's password-eye line is updated to name the Lucide icons and `muted`.

### D-4. Home: the family banner (owner: "I like the size of the FlockPulse header... family's Alias and their emblem... powered by Steward")
The big dark "OHh Steward" block on Home is replaced by a banner the size of FlockPulse's:
- one row on `bg`, a hairline in `line` under it, padding 16 sides and 10 bottom, below the safe area;
- left to right: the menu button (stays top left, the owner's Dec 13 choice "Left is good"), the emblem (48 by 48, corner radius 10), then a column with the alias (body font, 19, semibold, `ink`, one line, cut with "…") and "Powered by Steward" under it (12, `muted`);
- under the banner, as today: "Signed in as …" (never a child's hidden address) and the environment label on non-production builds.
- **Emblem:** there is no emblem field. Until one exists, the emblem is a placeholder: the alias's first letter in the display font, `onDark`, on a `dark` rounded square. An uploaded emblem needs a column, a storage bucket, an owner upload screen and access rules: a later story, not in Backlog Rev 2, for the owner to add. No migration in this story.
- **Reading the alias:** new `lib/household.ts`, `loadHouseholdAlias(client)`: `select name from households` (the policy returns only the caller's own household). It counts only an answer of exactly one row whose name is a string of 1 to 60 characters that isn't blank. While loading, the alias line is empty (no flash of a wrong name). No row (an account with no household) or any error: the banner shows "OHh Steward" with no "Powered by" line and the placeholder emblem "O". Fetched once when Home opens, no caching (same as FlockPulse's banner).
- The Menu is unchanged.

### D-5. Screens that lose their system Back button
Settings, Add spending and Forgot password each get a top row inside the safe area: a 44 by 44 back button (Lucide `ChevronLeft`, label "Back") that goes back, or to Home (Sign in for Forgot password) when there is nothing to go back to; then the screen title in the display font ("Settings", "Add spending", "Reset your password" as now). The design sample screen gets the same row ("Design sample"). Add spending's current dark title block is replaced by this row, matching Settings.

### D-6. Web
The web has no sign-in or home screen (web is marketing, paywall, registration). Only the eye changes there: the shared web `Input` uses `lucide-react` `Eye` / `EyeOff` inside the existing client component.

### D-7. Builds and the iPhone (follows B-1 (a))
- After merge, the "Preview app update" run will say "Build needed: yes". The owner installs one new Android build and one new iPhone build; until then each device keeps its current code.
- Separate small PR first (CI-1, no DIP: build tooling only): the Android build workflow also builds iOS (`--platform all`) now that the iPhone's signing is stored on Expo, and the update workflow publishes iOS as well as Android and says "Build needed" per platform. Then the owner doesn't need his PC for later iPhone builds. A new iPhone or iPad still needs `eas device:create` on his PC.

## Acceptance checks (owner's words turned into checks)
1. No screen shows expo-router's header text ("sign-in", "home", or any file name).
2. Sign-in shows, in order: "Powered by:", the wordmark, Email, Password with the eye, Sign in (full width), "Forgot password?", "Sign in with a username instead". No "Design sample".
3. The eye on every password and PIN field is Lucide `Eye` (hidden) / `EyeOff` (shown), 20, muted, 44 by 44 target, with its own label.
4. Home shows the banner: menu button, emblem placeholder (first letter of the household name), the household name, "Powered by Steward" under it; no big "OHh Steward" block.
5. With no household or a read error, the banner shows "OHh Steward" and no "Powered by" line, and the app keeps working.
6. Settings, Add spending, Forgot password and Design sample each have a Back button that works when opened directly.
7. Design sample is reachable from Settings on development and preview builds only.

## Tests
- `lib/household.test.ts`: one valid row gives the name; zero rows, two rows, blank, 61 characters, a non-string, an error and a thrown error each give the fallback.
- `lib/banner.ts` + test: the emblem letter (first letter, upper case; "O" for the fallback; a name that starts with a space or emoji still gives one visible character).
- `lib/design-sample.test.ts`: unchanged rule; add that Settings shows the row only when it is on.
- Web render test (`apps/web/app/design/page.test.ts`): the password field's button first shows Lucide's eye (`lucide-eye`), not `lucide-eye-off`; text fields have no button.
- Repo check: the root layout sets `headerShown: false` in `screenOptions` (a source test, like the existing mobile-update checks).
- Break checks before the PR: accept a blank name (household test fails); remove `headerShown: false` (repo check fails).
- Not tested by code: the look on the phone (no native render tests in this repo). Checked by the owner on the tablet and iPhone after the new builds.

## Out of scope
Real logo (owner will send), emblem upload, a separate family nickname, dark mode, any change to Menu, Settings fields, or the database.

## Owner steps
1. Approve the PR on GitHub and say merge.
2. Install the new Android build and the new iPhone build when ready (links sent then).
3. Send the Steward logo when it's ready (square PNG, about 640 by 640).
