# DIP — S1.7 Font picker in Settings

| Field | Value |
|---|---|
| Story | S1.7, E1 Foundation and design system (OWNER_CHANGES.md OC-8; Jira STEW-134). Batch 3, after S3.7. |
| DIP ID | DIP-S1.7 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14: B-1 (a), B-2 (a), B-3 (a), with three build notes (keep my_person's grants and S3.7 session rule, with a pgTAP check that a temporary-password session gets no row; confirm both fingerprints and give the added update size; the preview line is fixed text). Built; see As built below. |
| Sources | OC-8 (owner, Dec 14: "Batch 3 Fonts only. I am assuming that currently we're using 1 font across the whole app."); DESIGN_DIRECTION.md (Fraunces display, Inter body); `packages/shared/src/tokens.ts` (`fonts`, `nativeFontFamilies`, `typeScale`); `packages/shared/src/ui/style-native.ts` (`nativeText`, `font_weight_not_bundled`); `components.native.tsx` (`ThemeProvider`); `apps/mobile/app/_layout.tsx` (`useFonts`); DIP-S1.6 (colour pair: provider, phone copy, Settings section); `lib/me.ts` (`my_person`) |

## What is already there
- Two families are bundled, so today it is not one font: Inter (400, 500, 600) for body text, buttons, inputs, menu rows, the banner name and the footer; Fraunces (500, 600) for the hero, page titles, section titles and the app bar. Both load in `app/_layout.tsx` before anything shows.
- `nativeText()` maps each type variant to a family name through `nativeFontFamilies` and throws `font_weight_not_bundled` if a weight is missing. All shared components (`Text`, `Button`, `Input`, `MenuButton`, `ScreenState`, ...) go through it.
- Six places set `fontFamily` straight from `nativeFontFamilies.body[...]` or `.display[...]`: `app/menu.tsx` (2), `InitialsAvatar`, `MenuRow` (2), `EnvironmentFooter`, `FamilyBanner` (3). This story moves them onto the same hook as the components, so nothing is left on a fixed font.
- The web app (marketing and registration) keeps Inter. Not changed.

## The six fonts (OC-8)
Inter (default, as today), Roboto, Open Sans, Lato, Nunito, Atkinson Hyperlegible. All SIL Open Font License, from `@expo-google-fonts/*` (the same source as Inter and Fraunces today; packages are static .ttf files plus a JS map, no native code). Weights in each package:

| Font | Package | 400 | 500 | 600 |
|---|---|---|---|---|
| Inter | inter 0.4.3 (already in) | yes | yes | yes |
| Roboto | roboto 0.4.3 | yes | yes | yes |
| Open Sans | open-sans 0.4.2 | yes | yes | yes |
| Nunito | nunito 0.4.2 | yes | yes | yes |
| Lato | lato 0.4.1 | yes | no (400, 700 only) | no |
| Atkinson Hyperlegible | atkinson-hyperlegible 0.4.1 | yes | no (400, 700 only) | no |
| Atkinson Hyperlegible Next | atkinson-hyperlegible-next 0.4.1 | yes | yes | yes |

## Blocking Questions / Decisions Required

### B-1. Whose font is it (reviewer; owner may say otherwise)
- **(a) Recommended:** each person picks their own, and it follows them to every phone and tablet they sign in on. Anyone signed in can change their own, children included; nobody changes anyone else's. A font is about reading comfort (Atkinson is made for low vision), so it belongs to the reader, not the family. A child signing in on a parent's tablet sees their own font, not the parent's.
- (b) One font for the household, parents change it, like the colours (DIP-S1.6 B-1). Matches "one font across the whole app", but a parent who needs Atkinson forces it on everyone.
- (c) Each phone keeps its own, nothing in the database. Smallest change, but a shared tablet shows whoever chose last, and a new phone starts on Inter again.

### B-2. Headings (reviewer)
- **(a) Recommended:** headings stay in Fraunces; the picker changes everything that is Inter today (body, buttons, inputs, labels, menu, banner name, footer). Fraunces is the brand's display face (DESIGN_DIRECTION), and OC-8 leaves heading choice out of scope.
- (b) The chosen font replaces Fraunces too. One face across the whole app, which is what the owner pictured, but it drops the serif titles from the approved look ("This should be the last change in the looks", UX6).

### B-3. Lato and Atkinson have no 500 or 600 (reviewer)
The app asks for 400, 500 and 600 in body text; AC4 says every weight must be bundled for every choice.
- **(a) Recommended:** use Atkinson Hyperlegible Next (the Braille Institute's 2025 update of the same face, with 400, 500 and 600) under the name "Atkinson Hyperlegible", and for Lato bundle 400 and 700 and map 500 to Lato Regular and 600 to Lato Bold, the nearest weights. The map is written out per font, so the guard still proves every weight the app asks for resolves to a bundled file.
- (b) Original Atkinson Hyperlegible with the same nearest-weight map as Lato. Smaller (about 85 KB less), but menu titles and labels lose their in-between weight in two fonts.
- (c) Swap Lato for a face with all three weights (for example Source Sans 3). Changes the owner's list.

The rest of this DIP is written for (a), (a), (a).

## Design

### D-1. Font names (shared, `packages/shared/src/tokens.ts`)
- `BODY_FONT_NAMES = ['inter', 'roboto', 'open_sans', 'lato', 'nunito', 'atkinson'] as const`, `DEFAULT_BODY_FONT = 'inter'`.
- `bodyFontFamilies: Record<BodyFontName, Record<400 | 500 | 600, string>>`: the Expo family name per weight, Lato's 500 → `Lato_400Regular`, 600 → `Lato_700Bold` (B-3 (a)).
- `nativeFontFamiliesFor(body: BodyFontName)` returns `{ display: <Fraunces as today>, body: bodyFontFamilies[body] }`. `nativeFontFamilies` stays as the Inter default, so the web and existing callers are unchanged.
- `nativeText(spec, colors, body = DEFAULT_BODY_FONT)` uses it; `font_weight_not_bundled` still throws for any gap.

### D-2. The column and who changes it (migration `20261215030000_person_body_font.sql`)
- `alter table public.people add column body_font text not null default 'inter' constraint people_body_font_known check (body_font in ('inter','roboto','open_sans','lato','nunito','atkinson'))`. Every existing person gets Inter, which is what they see today.
- `public.set_my_body_font(p_font text) returns text`, `security definer`, `set search_path = ''`: updates the caller's own row only, from `private.current_person_id()` (so it also obeys S3.7's session rules); no person → `not_allowed` (42501); a name outside the six → `body_font_unknown` (22023); returns the stored name. `revoke all ... from public, anon, authenticated; grant execute ... to authenticated`.
- No column grant: a direct `update people set body_font` stays refused. Not audited, like the colour pair and nickname: it changes how the app reads, not money or access.
- Reading it: `my_person()` returns `body_font` as one more column (dropped and recreated with the same rules; the phone already calls it on sign-in and when the app comes back to the front). No new table read on the phone, so `b2_client_reads` needs no new row. Other members can't read each other's font through `my_person`; the column itself is covered by the existing people read rules, the same as `display_name`.

### D-3. One place on the phone holds the font (`lib/body-font.tsx`, new)
- A `BodyFontProvider` sits next to `ColourPairProvider` in `app/_layout.tsx` (inside `AuthProvider`, outside `WithFooter` and the navigator), so the banner, menu, footer and every page sit under it. `ThemeProvider` gets a `bodyFont` prop and a `useFontFamily(role, weight)` hook; `nativeText` callers in `components.native.tsx` pass it. The six direct `nativeFontFamilies` uses (see above) move to `useFontFamily`.
- Start: the font this phone showed last (kept with the existing `expo-secure-store` wrapper, key `ohh.body_font`; Inter the first time). So the app opens in the person's font with no flash. On sign-out the phone keeps it, so the sign-in page reads the same; it is one of six names, nothing private.
- When signed in, and whenever the app comes back to the front: the `body_font` from `my_person`. A known name is applied and kept on the phone; anything else keeps what is showing. A different person signing in on the same phone gets their own font as soon as `my_person` answers.
- Only a known name is ever written to the phone or used.

### D-4. Loading the files (AC2, AC3)
- At start, `useFonts` loads Fraunces, Inter (always, as the fallback) and the kept font if it is another one. Nothing shows until those load, as today; if loading fails the phone's own font is used rather than blocking the app.
- The Settings section loads the other five when it opens (`Font.loadAsync` with the static map from D-1), so each row can show its own face. While a row's face loads, it shows in the current font.
- If a chosen font fails to load, the app stays on the current one and the section shows an error; nothing is saved.

### D-5. Choosing (AC2)
`choose(font)`: load it if needed, apply it at once (the whole app, shell included), keep it on the phone, call `set_my_body_font`. If the call fails, go back to the font before, keep that on the phone, and show the error under the section. Two quick taps: the last tap wins; an older answer never re-applies over a newer tap (same guard as DIP-S1.6 D-5).

### D-6. The Settings section (AC1)
In `app/(app)/settings.tsx`, through `ShellPage` as today, a "Font" section under Colours:
- A one-line sample in the current font: "Left to spend this month: $642 of $2,400" (fixed sample text, marked as a preview).
- Six rows as a radio group, each name drawn in its own face (Inter, Roboto, Open Sans, Lato, Nunito, Atkinson Hyperlegible), with a short line under it ("Today's font", "Clean and familiar", "Open and friendly", "Warm and steady", "Soft and rounded", "Made for easy reading"), and a check mark on the current one. Each row is at least 44 high, `accessibilityRole="radio"`, `accessibilityState={{ checked }}`.
- Everyone signed in can tap (B-1 (a)); the page and shell change under their finger.
- Words live in `lib/body-font.tsx` (`FONT_TEXT`, `BODY_FONT_WORDS`).

### D-7. Types
`packages/shared/src/database.types.ts`: `people` Row `body_font: string`, Insert and Update `body_font?: string`; `my_person` Returns gains `body_font: string`; Functions gain `set_my_body_font: { Args: { p_font: string }; Returns: string }`, in name order (CI diffs this file against `supabase gen types`).

### D-8. Tests
- pgTAP `s1_7_body_font.test.sql`: column exists, not null, Inter for an existing person; check refuses an unknown name; owner, second parent, other adult and child each set their own and it is stored; each one's change leaves everyone else's unchanged; unknown name refused (22023); no person refused (42501); direct update refused; anon cannot execute; `my_person` returns the caller's own font; a temporary-password session (S3.7) is refused.
- Shared Vitest: every name in `BODY_FONT_NAMES` resolves 400, 500 and 600 to a family name; every family name in the map is in the font-loading map (AC4, so nothing asks for an unbundled file); `nativeText` with each font; the migration's check list equals `BODY_FONT_NAMES` (reads the migration file).
- Phone Vitest `lib/body-font.test.ts`: reading `my_person`'s font (good, unknown, missing → keep); the phone copy (known names only); `choose` applies, saves, reverts on failure, ignores a stale answer; every name has words; static check that no file under `app`, `components` or `lib` uses `nativeFontFamilies` directly (so nothing stays on a fixed font).
- `shell.test.ts` already pins Settings to ShellPage. `contrast.test.ts` untouched.

### D-9. Ships by OTA; size
- No native module: the five new packages hold .ttf files and a JS map; `expo-font` is already in. Both fingerprints must stay Android 522c6149... and iOS cbb8d83b...; checked before the PR.
- Added to the update: about 1.6 MB of .ttf for the 400/500/600 files (Roboto ~480 KB, Open Sans ~390 KB, Nunito ~400 KB, Atkinson Next ~140 KB, Lato 400+700 ~150 KB). Phones download it once with the update.
- Dependencies are pinned to the versions above (published Sept 2025 to Feb 2026, well past the release-age rule).

### D-10. Not in this story
Text size, a heading-font choice, dark mode (Day-2), the web site's fonts, a household-wide font.

## Phone taps (for the PR; invented household)
1. Sign in as the owner (Dana, "Test Rivera"). Menu → Settings. A Font section shows six rows, each name in its own face, Inter checked.
2. Tap Atkinson Hyperlegible. The sample, the page, the menu rows, the banner name and the footer change at once; headings stay in the serif face; the check moves.
3. Close the app fully and open it again. It opens in Atkinson, with no flash of Inter.
4. Sign out; sign in on the same phone as the child (Kai). Kai's screens show Inter; Settings → Font has Inter checked.
5. As Kai, tap Nunito. Kai's screens change. Sign out and back in as Dana: still Atkinson.
6. On a second phone or tablet, sign in as Dana: Atkinson there too.

## As built (deviations and notes)
- `set_my_body_font` finds the caller through `private.current_person()` (there is no no-argument `current_person_id()`); same rules.
- `people.body_font` gets no client column grant: the phone reads it only through `my_person()`, which is narrower than D-2's "same as display_name". pgTAP checks a direct read and update are both refused.
- `my_person()` keeps its grants and its body; `body_font` is added last. The two older shape checks (`b2_client_reads`, `s6_1_my_person`) now expect the new column.
- The shared `ThemeProvider` is unchanged; a separate shared `BodyFontProvider` with `useBodyFont`, `useFontFamilies` and `useFontFamily` carries the font, and the phone's `BodyFontProvider` (in `components/`) sits inside `ColourPairProvider`.
- Fonts are imported from each package's per-weight entry (`@expo-google-fonts/<font>/<weight>`), not the package root. This also applies to Inter and Fraunces in `app/_layout.tsx`, which used to pull every weight and italic of both. Net effect on the update: the five new fonts add about 1.56 MB; dropping the unused Inter and Fraunces files removes about 6.5 MB; so the update is about 4.9 MB smaller than before.
- Fingerprints checked after the build: Android 522c6149f8a766247772e4ffc9853066cbb80e74, iOS cbb8d83bd38c0792724ee9b7ab133e73880ec83b (unchanged).
