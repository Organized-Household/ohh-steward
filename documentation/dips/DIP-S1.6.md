# DIP — S1.6 Colour-pair picker in Settings

| Field | Value |
|---|---|
| Story | S1.6, E1 Foundation and design system (OWNER_CHANGES.md OC-5; Jira STEW-132). Batch 2, after S7.5 (OC-7). |
| DIP ID | DIP-S1.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Draft for the reviewer. Two questions (B-1 who changes it and who sees it; B-2 what shows before it loads), each with a recommendation. |
| Sources | OC-5 acceptance criteria; DESIGN_DIRECTION.md ("four more colour pairs come later as a choice in Preferences"); owner Dec 12 ("I choose evergreen and the other color pairs"); mockup Preferences page (Design canvas, project/Prefs.dc.html); `packages/shared/src/tokens.ts` (COLOR_PAIR_NAMES, colorPairs, contrast test); `components.native.tsx` (ThemeProvider, useThemeColors); `apps/mobile/app/_layout.tsx`; DIP-UX2 (family nickname: column + parent-only security-definer function); `lib/secure-storage.ts` |

## What is already there
- The five pairs (Evergreen, Harbour, Plum, Lagoon, Midnight) are tokens in `packages/shared/src/tokens.ts`, each checked for WCAG AA by `contrast.test.ts`.
- Every phone screen and component takes its colours from `useThemeColors()`; no screen holds a hard-coded colour (checked: no `#rrggbb` outside tokens in `apps/mobile/app`, `components`, `lib`). So swapping the pair in the one `ThemeProvider` repaints everything, shell included.
- The `ThemeProvider` in `app/_layout.tsx` is fixed at `DEFAULT_COLOR_PAIR` (Evergreen). This story makes it follow the saved pair.
- The web app is marketing and registration only; it keeps Evergreen. Not changed.

## Blocking Questions / Decisions Required

### B-1. Who changes it, and who sees it (reviewer; owner may say otherwise)
- **(a) Recommended:** one pair for the household. Parents (the owner included) change it; everyone in the household sees it, on every device. Same rule as the family nickname (DIP-UX2, owner: "Parents can change it"), and the pair belongs with the family banner it paints.
- (b) Each person picks their own pair. More rows to store, and a child's phone could look unlike the parents' when they help each other.
- (c) The owner only.

### B-2. What shows before the saved pair loads (reviewer)
- **(a) Recommended:** the last pair this phone showed, kept on the phone; Evergreen the very first time. So a family on Plum doesn't see a green flash at every start, and the sign-in page wears the family's colours too.
- (b) Evergreen until the household row loads, then repaint. Simpler, but a visible flash on every start for any family not on Evergreen.

The rest of this DIP is written for (a) and (a).

### D-1. The column (migration `20261214233000_household_color_pair.sql`)
`alter table public.households add column color_pair text not null default 'evergreen' constraint households_color_pair_known check (color_pair in ('evergreen','harbour','plum','lagoon','midnight'))`. Existing households get Evergreen, which is what they see today. Comment names the function as the only way to change it.

### D-2. Who reads it
Every member of the household: the S2.4 table-level SELECT grant and the `households_read` policy (own household only) already cover a new column. No new grant. pgTAP checks a child reads the pair its parent set, and that a person in another household doesn't see it.

### D-3. Who changes it, and how
- `public.set_household_color_pair(p_pair text) returns text`, `security definer`, `set search_path = ''`, the same shape as `set_household_nickname`.
- The caller must have an active, not deleted person with role `parent` (from `private.current_person()`), else `not_allowed` (42501). That refuses a Child, an Other adult, an adult child (18+, read-only), a signed-out caller and anyone with no household.
- A name outside the five is `color_pair_unknown` (22023). The value is matched exactly (lower case, as in `COLOR_PAIR_NAMES`).
- Returns the stored name.
- `revoke all ... from public, anon, authenticated; grant execute ... to authenticated`.
- No column grant: the only client update grant on `households` stays `parent_visibility`, so a direct `update households set color_pair` is refused (AC4). pgTAP checks it.
- Not audited, like the nickname: it changes how the app looks, not money or access.

### D-4. One place on the phone holds the pair (`lib/colour-pair.tsx`, new)
A `ColourPairProvider` replaces the fixed `ThemeProvider` in `app/_layout.tsx`. It sits inside `AuthProvider` (it needs the client) and outside `WithFooter` and the navigator, so the banner, menu, footer and every page sit under it. It renders `ThemeProvider pair={pair}` and offers `useColourPair()` → `{ pair, canChange, choose(pair) }`.
- Start: read the phone's last pair (B-2 (a)); until that read answers, Evergreen. The read is short (Keychain/Keystore), and the root layout already waits for fonts.
- When signed in, and again whenever the app comes back to the front: read `households.color_pair` (one row, own household). A usable name repaints and is kept on the phone. Anything else (error, no row, unknown name) keeps what is showing. So a change made by the other parent shows the next time this phone opens or returns to the app (AC3); there is no live push.
- On sign-out the phone keeps the last pair, so the sign-in page stays in the family's colours. Nothing private is in it: it is one of five colour names.
- Kept on the phone with the existing `expo-secure-store` wrapper (`createSecureStorage`), key `ohh.colour_pair`. Already a dependency, so no new native module and both fingerprints stay unchanged. Only a known pair name is ever written or used.

### D-5. Choosing (AC2)
`choose(pair)` for a parent: repaint at once (the whole app, shell included), keep it on the phone, call `set_household_color_pair`. If the call fails, go back to the pair before, keep that on the phone, and show the error under the section. Two quick taps: the last tap wins on screen; each call's answer is checked against the pair still chosen, so an older answer never repaints over a newer tap.

### D-6. The Settings section (AC1, AC4)
In `app/(app)/settings.tsx`, through `ShellPage` as today, a "Colours" section under the family nickname, laid out like the mockup's Preferences page:
- A preview card in the current pair: the dark block with "Left to spend", a sample "$642 of $2,400" and the progress bar, plus an accent initial. The figures are fixed sample text, marked as a preview, never the family's money.
- Five rows, one per pair, as a radio group: the two-circle swatch (dark and accent), the name and its words (Evergreen "Forest green and gold", Harbour "Navy and coral", Plum "Plum and peach", Lagoon "Teal and amber", Midnight "Charcoal and mint"), and a check mark on the current one. Each row is a button at least 44 high, with `accessibilityRole="radio"` and `accessibilityState={{ checked }}`.
- Parents: tapping a row chooses it (D-5); the page and shell repaint under their finger, which is the live preview.
- Everyone else sees the same section with the current pair marked, rows disabled, and the line "Parents choose the family's colours." The database refuses them anyway (D-3).
- While the role loads, rows are disabled.
- Words live in `lib/colour-pair.tsx` (`COLOUR_TEXT`, `COLOUR_PAIR_WORDS`).

### D-7. Types and the reads list
- `packages/shared/src/database.types.ts`: `households` Row gets `color_pair: string`, Insert and Update `color_pair?: string`; Functions get `set_household_color_pair: { Args: { p_pair: string }; Returns: string }`, in name order (CI diffs this file against `supabase gen types`).
- `b2_client_reads.test.sql` (the list of columns the phone reads) gets `households.color_pair`.

### D-8. Tests
- pgTAP `s1_6_colour_pair.test.sql`: column exists, not null, default Evergreen for an existing household; check refuses an unknown name; owner and second parent set it and it is stored; Child, Other adult and adult child refused (42501) with nothing changed; unknown name refused (22023); direct update refused; anon cannot execute; another household unchanged and cannot read it; a child reads the parent's pair.
- Vitest `lib/colour-pair.test.ts`: reading the row (good, unknown, error, several rows → keep); the phone value (known names only); `choose` repaints, saves, reverts on failure, ignores a stale answer; canChange from the role; every name in `COLOR_PAIR_NAMES` has words; the migration's check list equals `COLOR_PAIR_NAMES` (reads the migration file).
- `shell.test.ts` already scans `app/(app)`, so Settings stays pinned to ShellPage.
- `contrast.test.ts` unchanged and green (AC5). No pair, value or token changes.

### D-9. Not in this story
Avatar colours per person, dark mode (Day-2), new pairs, the web site's colours, live push of a change to an open phone.

## Phone taps (for the PR; invented household)
1. Sign in as the owner (Dana, of the invented "Test Rivera" household). Menu → Settings. Colours shows five rows with Evergreen checked and the green preview.
2. Tap Plum. The banner, footer, preview and page turn plum at once; the check moves to Plum.
3. Close the app fully and open it again. It opens in Plum, with no green flash.
4. Sign out. The sign-in page is plum.
5. Sign in on the tablet as the child (Kai). The app is plum. Settings → Colours shows Plum checked, rows greyed, "Parents choose the family's colours." Tapping a row changes nothing.
6. Back on the phone as Dana, pick Evergreen. On the tablet, send the app to the background and open it again: it turns Evergreen.

## Size and release
OTA only: one migration, TypeScript, no new package, no native change. Fingerprints stay Android 522c6149… and iOS cbb8d83b…; the PR shows both.
