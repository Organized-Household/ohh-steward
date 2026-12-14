# DIP — STEW-144: each person picks their own colour pair

| Field | Value |
|---|---|
| Story | STEW-144, filed by the coordinator from the owner's message of Dec 14, 2026 17:30 UTC: "it should be per person." Coordinator's scope: colour pairs per person, like fonts; any signed-in person, children included, picks their own; each person starts with the household's current pair, so nothing changes until they pick; replaces the Dec 12 household-wide, parents-only rule (DIP-S1.6). |
| DIP ID | DIP-STEW-144 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. No open product question; one choice for the reviewer (B-1) with a default. |
| Sources | DIP-S1.6, DIP-S1.7; migrations `20261214233000_household_color_pair.sql`, `20261215030000_person_body_font.sql`; mobile `lib/colour-pair.ts`, `components/ColourPairProvider.tsx`, `components/ColourSection.tsx`, `app/(app)/settings.tsx`, `lib/body-font.ts`; pgTAP `s1_6_colour_pair`, `s1_7_body_font`, `s6_1_my_person` |

## Scope
- Each signed-in person, children included, picks their own colour pair in Settings. It follows them to every phone they sign in on, like the font (S1.7).
- A person who has not picked sees the household's current pair, so nothing changes for anyone on the day this ships.
- Parents no longer choose for everyone. No other change. Web is untouched (the web side is marketing and sign-up and has no picker).

## Decisions
- **D-1. Column.** `public.people.color_pair text` **nullable**, with the same five-name check as `households.color_pair`. Null means "hasn't picked: use the household's pair". No backfill is needed and a person added later (a child, an owner-made login) also starts on the household's pair with no trigger. No column grant: read only through `my_person()`, changed only through the function in D-2, exactly like `body_font`.
- **D-2. Function.** `public.set_my_color_pair(p_pair text) returns text`, security definer, `search_path = ''`. Caller from `private.current_person()` (active, not deleted, obeys S3.7's temporary-password and session-cutoff rules), so every signed-in person changes only their own row. `not_allowed` (42501) with no person, `color_pair_unknown` (22023) for a name outside the five. Granted to `authenticated` only.
- **D-3. Reading.** `my_person()` gains `color_pair` last: `coalesce(p.color_pair, h.color_pair)` joined on the person's household, so the phone always gets one known pair. Same body, rules and grants as the S1.7 version otherwise (drop and recreate because the result type changes, as S1.7 did).
- **D-4. Phone.** `ColourPairProvider` reads the pair from `my_person()` instead of the `households` row and saves with `set_my_color_pair`; it still opens in the pair this phone showed last and re-reads when the app comes to the front. The chooser logic (repaint at once, keep, go back on a failed save, ignore older taps) is unchanged.
- **D-5. Settings.** The Colours rows are pressable for everyone signed in. The line "Parents choose the family's colours." and the "Only parents…" message go. A hint under the title, like Font's: "Your own choice. It changes the colours on every phone you sign in on." `canChangePair` is removed.
- **D-6. Sign-in screen / shared phone.** Before sign-in the phone shows the last pair it showed (unchanged). After sign-in it switches to the person's own pair. Nothing else is kept per phone.

## For the reviewer
- **B-1. The old household function.** `households.color_pair` stays as the starting pair for people who haven't picked. Default: **keep `set_household_color_pair` in the database, unused by the app** (no destructive change, `s1_6` tests untouched, a phone that hasn't taken the update still saves without an error). Alternative: revoke it from `authenticated` now, so nobody can change the starting pair, and update `s1_6` to expect the refusal. Default unless you say otherwise.

## Tests
- New pgTAP `s_stew144_person_colour_pair.test.sql`: column type, nullable, check refuses unknown and wrong-case names; owner, second parent, child, adult child and other adult each set their own; a person's choice doesn't change anyone else's or the household's; removed person / no person refused (42501); unknown, wrong-case, null, empty refused (22023); direct update of the column refused; `my_person` gives the household pair to someone who hasn't picked and their own pair once they have, and follows a household change only for people who haven't picked; no row while a temporary password stands; grants (anon and public cannot run it).
- `s1_7_body_font` and `s6_1_my_person`: the `my_person()` result-shape assertions now include `color_pair` last (contract change, nothing removed).
- Mobile `lib/colour-pair.test.ts`: load from `my_person` (known pair, junk, error, empty → null); save through `set_my_color_pair`; the migration's five names match `COLOR_PAIR_NAMES`; chooser tests unchanged.
- Source checks: the provider calls `loadMyPair`/`saveMyPair`, not the household ones; Settings renders `ColourSection` with no parents-only gate.

## Fingerprint
JavaScript and SQL only; no package, plugin or native change. Expected unchanged, so an update over the air. I'll confirm with `@expo/fingerprint` before the PR.

## Phone taps (after the update reaches the phone)
- Signed in as a parent: Settings, Colours, pick Plum. The app turns Plum.
- Sign in as a child on the same or another phone: the child still sees the household's colours (not Plum), can pick Lagoon, and the app turns Lagoon.
- Sign back in as the parent: Plum again.
