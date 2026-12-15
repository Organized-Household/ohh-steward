# OHh Steward design direction (input to S1.4)

Joseph chose this on Dec 12, 2026: Evergreen is the default look, and four more colour pairs come later as a choice in Preferences.
The mockups are on the Design canvas "OHh Steward mockups" (https://claude.ai/artifact/Q2mFiBhAPRR4w7qWrwQ39b): page "Screens (Evergreen)" shows all 12 screens, and page "Evergreen and colour pairs" shows the five pairs and the Preferences picker.

## Scope

- **S1.4 builds Evergreen only**, as named tokens, so another pair later swaps values and not code.
- **The pair picker in Preferences is a new story added after the core work.** It is not part of S1.4. S1.4 only has to keep every colour behind a token.
- Navigation stays menu, not tabs.

## Structure of every pair

Two tones plus black and white: one deep colour (`dark`) for headers, primary buttons and the money hero, one bright accent for highlights, then warm off-white surfaces and near-black text. Status colours stay the same in every pair.

## Colour tokens

| Token | Use | Evergreen | Harbour | Plum | Lagoon | Midnight |
|---|---|---|---|---|---|---|
| `dark` | header block, primary button, hero | #173F33 | #15294D | #3B1D3F | #0E3C44 | #1A1C26 |
| `line` | divider on dark (decorative) | #3C6B5C | #3A4F78 | #6A4A6E | #3A6870 | #454857 |
| `track` | progress track on dark | #2F5D4E | #2B4170 | #573A5B | #275A62 | #333645 |
| `soft` | secondary text on dark | #CFE0D8 | #D3DCEC | #E8D6E6 | #CFE3E5 | #D6D8E0 |
| `accent` | highlight, progress fill, accent button | #D9B65C | #F2937A | #F4B793 | #F2B544 | #8FE3C0 |
| `accentTint` | soft accent background (chips, notices) | #F3E7C8 | #FCE3DB | #FCE8DB | #FCEBC8 | #D9F5EA |
| `accentInk` | accent-coloured text on light | #7A5A12 * | #A8432A | #9A4E22 | #8A5A00 | #1C7353 |
| `mid` | links, labels, secondary buttons | #2E6B57 | #2F5A9E | #7A4A7E | #23707A | #3A3E52 |
| `tint` | selected rows, soft dark background | #DCE9E3 | #DDE5F3 | #EEDFEC | #D8EBEC | #E1E3EA |
| `bg` | page background | #F6F2E9 | #F5F4F1 | #F7F2F1 | #F3F5F2 | #F4F4F6 |
| `card` | cards, inputs | #FFFDF8 | #FFFFFF | #FFFDFC | #FFFFFD | #FFFFFF |
| `hair` | hairline borders | #E4DCCB | #E2E1DC | #E8DDDC | #DDE3DE | #E1E2E7 |
| `ink` | main text | #1C2621 | #161C2A | #241A24 | #15262A | #14151B |
| `muted` | secondary text | #55605A | #545B69 | #625660 | #4F5E60 | #555866 |

\* Evergreen `accentInk` is #7A5A12, darker than the #8A6516 shown on the pairs page, because #8A6516 on `accentTint` measured 4.32:1. #7A5A12 measures 5.18:1 on `accentTint` and 6.26:1 on `card`.

Shared in every pair:

| Token | Value | Use |
|---|---|---|
| `good` | #1F6B4C | approved, money in, success |
| `warn` | #A8492A | declined, over limit, errors |
| `caution` | #8A5A00 | near a limit: the warning step between good and warn (DIP-STEW-119) |
| `inputBorder` | #8C917F | text field and unselected switch borders (3:1 or better on every `card`) |
| `goodBar` | #4CB884 | the On track part of a category bar on `track` (3:1 or better on every pair's `track`; never text; STEW-152) |
| `cautionBar` | #F2B33D | the Near pace part of a category bar on `track` (3:1 or better on every pair's `track`; never text; STEW-152) |
| `warnBar` | #FF8070 | the Ahead of pace or over part of a category bar on `track` (3:1 or better on every pair's `track`; never text; STEW-152) |
| `onDark` | the pair's `bg` | text and icons on `dark` |

## Type

- **Display (headings, the money amounts):** Fraunces, weights 500 and 600, optical size on.
- **Body and controls:** Inter, weights 400, 500 and 600.
- Scale used in the mockups: hero amount 54px / 500; screen title 34px; section title 19 to 20px; body 15 to 17px; small text 13px. Line height about 1.2 for display, 1.4 to 1.5 for body.
- Phone app: bundle both fonts with Expo rather than loading them from the web.

## Shape and spacing

- **Radii:** 28px on the bottom corners of the dark header block; 20px on large cards and the child's hero card; 16px on standard cards and inputs; 22 to 26px (pill) on buttons; 18px on chips.
- **Spacing:** 20px page padding on phone; gaps of 10, 12 and 16px between items; 8px base step.
- **Touch targets:** 44px or more for every tap target; primary buttons 52px tall.

## Contrast results (WCAG text, 4.5:1 or better)

| Pair | bg on dark | soft on dark | accent with dark | accentInk on card | accentInk on accentTint | muted on card | muted on bg | ink on card | dark on tint | dark on card | mid on card | good on card | warn on card |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Evergreen | 10.47 | 8.53 | 6.01 | 6.26 | 5.18 | 6.44 | 5.86 | 15.32 | 9.36 | 11.51 | 6.15 | 6.33 | 5.66 |
| Harbour | 13.11 | 10.45 | 6.34 | 6.00 | 4.90 | 6.82 | 6.20 | 17.02 | 11.38 | 14.42 | 6.82 | 6.43 | 5.75 |
| Plum | 13.20 | 10.60 | 8.40 | 5.94 | 5.08 | 6.86 | 6.27 | 16.59 | 11.44 | 14.45 | 6.66 | 6.34 | 5.67 |
| Lagoon | 10.95 | 9.02 | 6.56 | 5.92 | 5.04 | 6.76 | 6.17 | 15.62 | 9.73 | 12.00 | 5.71 | 6.42 | 5.74 |
| Midnight | 15.44 | 11.92 | 11.24 | 5.79 | 5.02 | 7.06 | 6.43 | 18.22 | 13.23 | 16.96 | 10.55 | 6.43 | 5.75 |

Every text pairing passes. Non-text: `inputBorder` on `card` is 3.19 to 3.24 (passes 3:1). `line` and `track` on `dark` are decorative only and are never used for text or as the only sign of state.

Rules for S1.4 and later screens:
- Never put `accent` text on `card` or `bg`; use `accentInk`.
- Never put `muted` text on `dark`; use `soft`.
- Add a contrast test that runs every pair's token pairs above, so the picker story inherits it.
- Every password and PIN field has a show/hide eye at the right side of the field (owner rule, Dec 13, 2026). The shared `Input` adds it to every `type="password"` field, so later screens get it by using `Input`. The eye is Lucide's `Eye` (password hidden) / `EyeOff` (password shown) at 20px, the icon FlockPulse uses, drawn in `muted` on `card`, with a 44px target, and its own label: "Show password" / "Hide password", or "Show PIN" / "Hide PIN" when the field's label names a PIN. The field keeps its own label.

## Not decided here

- Dark mode is a day-2 item; these tokens are light mode only.
- Leo's blue avatar (#1C7CD6 dot, #145A9E on #E3F0FC) is a per-person colour, not a theme token. Per-person colours can be a small fixed list in a later story.
