# DIP — UX5 Menu panel top row

| Field | Value |
|---|---|
| Story | UX5 (owner design change, no epic), follows DIP-UX4 |
| DIP ID | DIP-UX5 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-13 |
| Readiness | Short DIP note as the reviewer asked (Dec 13); JS only. |
| Source | Owner, Dec 13: "Remove steward from the top of the Menu, bring the rest up... the Test Parent should be in the same row as the circle with X on the menu." |

## Change
- AC1: the Menu panel no longer shows the "Steward" title at the top.
- AC2: the person's circle, name and role line sit in one row with the round close button on the right, at the top of the panel; the menu groups start right under that row.
- AC3: while the person is loading, or when there is none or loading failed, the row holds only the close button (on the right), with the loading, "no household" or "try again" message under it as before.

## Decisions
- D-1. The name is 22/28 (was 26/32) so "Test Parent"-length names fit beside the circle and the close button on a 75% panel; longer names wrap (text scaling stays on, no line limit).
- D-2. No other change: same circle (52, accent for adults, tint for children), same role line, same rows, Sign out and Settings, same band and slide.

## Checks
- Repo check: no "Steward" title in menu.tsx; the name comes before CloseButton, and the menu list after it.
- tsc, eslint, `pnpm run ci`; runtime fingerprint unchanged, so it ships by EAS Update.
