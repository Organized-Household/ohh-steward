# DIP — STEW-119 (S11.3): Pace colours

| Field | Value |
|---|---|
| Story | STEW-119 / S11.3 Pace colours (E11). Batch 4. |
| DIP ID | DIP-STEW-119 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. **No data change**: display only, from figures My budget already reads. One new shared colour (B-1). Two choices with defaults. |
| Sources | Backlog S11.3; `packages/shared/src/tokens.ts` (`sharedColors` good, warn); mobile `components/BudgetHome.tsx` (category rows, `Bar`), `lib/home.ts` (`categoryRows`, `usedShare`, `daysToGo`, `todayIn`); DIP-STEW-149 D-3 (Money in rows); DIP-UX6 (owner: "This should be the last change in the looks") |

## Today
- My budget lists each category as "spent of planned" with a thin bar. The bar is the accent colour, or `warn` (with warn text) once spent passes planned. Nothing says whether spending is too fast for the day of the month.
- The page reads only the budget the person opened, through the existing rules (S2.4). Its category figures are already on the phone.

## Decisions
- **D-1. Pace for a category (AC1).** `pace = elapsed days / days in the period`, counting today; it is 1 for a past period and 0 for a future one. `expected = planned × pace`.
  - **Behind pace** (spent under 90% of expected): **success** colour (`good`), label **"On track"**.
  - **Near pace** (90% to 110% of expected): **warning** colour (new `caution`, B-1), label **"Near pace"**.
  - **Ahead of pace** (over 110% of expected, or spent past planned, or anything spent with nothing planned): **danger** colour (`warn`), label **"Ahead of pace"**.
  - Nothing planned and nothing spent, or a future period with nothing spent: no colour change and no label (the bar stays as today).
  - **Money in rows** (DIP-STEW-149) get no pace colour or label: received money is not spending.
- **D-2. Where (AC1, AC3).** Each Money out category row on My budget: the bar's fill takes the pace colour, and a small label in the same colour sits under the bar. The "spent of planned" text keeps today's rule (warn only when over). The "Left to spend" bar at the top is unchanged (story is about category bars).
- **D-3. Label always shown with colour (AC3).** Colour is never the only sign: every coloured bar has its label, and the bar's accessibility label reads "{category}: {spent} of {planned}, {label}". Label text colours meet WCAG AA on cards: `good` 6.3:1, `caution` 5.8:1, `warn` 5.7:1.
- **D-4. No new reads (AC2).** Pace is worked out on the phone from the figures the page already has for the budget the person opened, the period dates and today's date in the household time zone. No other budget is read. A unit test checks the pace helper takes only those inputs, and that `BudgetHome` adds no new `from(`/`rpc(` call.

## Scope
- `packages/shared/src/tokens.ts`: one new shared colour `caution` (#8A5A00), the same in every pair, added to `COLOR_TOKENS` and its tests.
- Mobile: `lib/pace.ts` (+ tests), `components/BudgetHome.tsx` category rows. No migration, no web screen change, no native module. **Fingerprint unchanged**; ships over the air.

## Tests
- Unit: behind, near, ahead at the band edges; over planned; nothing planned; past and future periods; first and last day; Money in rows get none; label text and colour token for each; contrast of the three label colours on every pair's card is at least 4.5:1; no new reads.
- Phone tap (owner): on My budget this month, a category with little spent shows a green "On track"; one spent near its share of the month shows amber "Near pace"; one spent fast shows red "Ahead of pace".

## Choices for the reviewer
- **B-1. The warning colour.** (a) Add one shared amber `caution` #8A5A00 (DIP-UX6 asked for no more look changes; this adds a status colour only, no layout). (b) Use only the two status colours there are and show "Near pace" in the pair's `accentInk`. **Default: (a)**, since the AC names three colours and `accentInk` is green in most pairs.
- **B-2. The near band.** (a) 90% to 110% of expected (D-1). (b) 80% to 100% (warn before reaching pace). **Default: (a).**
