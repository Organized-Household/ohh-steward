# DIP — UX6 Slim, see-through title row

| Field | Value |
|---|---|
| Story | UX6 (owner design change, no epic), follows DIP-UX4 and DIP-UX5 |
| DIP ID | DIP-UX6 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-13 |
| Readiness | Short DIP for the reviewer. JS only. |
| Source | Owner, Dec 13: "let's vertically shorten the row of the menu button and the name of the page to 65% of what it is now and that row be translucent so you can see the page behind it. Leave the menu burger on the left and make the name of the page right justified." |

## Change
- AC1: the row under the banner hairline (menu button + page title) is 29 tall, 65% of today's 44.
- AC2: the row is see-through: the page scrolls under it and shows through a page-coloured fill at 80% opacity.
- AC3: the menu button stays at the left; the page title is right-aligned.
- AC4: the menu button still has a 44-tall touch area.

## Decisions
- D-1. Height. Today the row is as tall as the menu button's 44 by 44 box. It becomes `minHeight` 29 (not a fixed height), so with very large text sizes the title can still grow and wrap (S1.4 AC4).
- D-2. Touch area. A new `compact` form of the shared MenuButton: 44 wide, 29 tall, with `hitSlop` 8 above and below, so the touch area is 44 by 45 (S1.4 AC3). The icon stays 24, in ink, with no circle (UX3 D-1). A spec test checks height + slop >= 44.
- D-3. See-through. The row sits on top of the page (absolute, under the hairline) instead of above it. Its fill is a page-coloured layer at opacity 0.8 (`TITLE_ROW_FILL_OPACITY` in shared specs, no hex in screen code). A real blur would need `expo-blur`, a native module, so a new phone build; I left it out. Say if you want it later.
- D-4. Nothing hidden. `FamilyBanner` measures the row and gives the page that height as extra top padding (new optional `contentTopInset` on the shared `Screen`), so the page starts under the row and only shows through it when scrolled.
- D-5. Where it shows. Home is the only screen with the family banner today, and Home has no content yet (S6.2), so the see-through effect is visible once My budget lands. Screens with Back and a title (UX1 D-5) don't change.
- D-6. The Menu panel still opens just below the hairline (UX4 D-2), so it covers this row while open.

## Checks
- Spec test for D-2; repo check: banner title row has `textAlign: 'right'`, uses `<MenuButton compact`, and the fill opacity token.
- tsc, eslint, `pnpm run ci`; runtime fingerprint unchanged, so it ships by EAS Update.
