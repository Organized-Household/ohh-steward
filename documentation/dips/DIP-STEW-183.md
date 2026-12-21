# DIP-STEW-183: Sign-out timer, 0 = never sign me out

Joseph, Dec 20: "if set to zero, it means that they don't want to get kicked out, that they always want to be logged in no matter how long. We may have to add a help line for that field."

## Today
- `people.idle_timeout_minutes` smallint, default 30, CHECK 5..240 (migration 20261212120000).
- `set_my_idle_timeout(p_minutes)` refuses outside 5..240 (22023). `my_idle_timeout()` reads it.
- Phone: `@ohh/shared` session-rules `IDLE_TIMEOUT_MINUTES {5,240,30}`, `isIdleMinutes`, `parseIdleMinutes`, `idleExpired`; `lib/idle.ts` guard signs out (or locks with Face ID on) when the minutes pass.

## Plan
D-1 Migration `2026122104xxxx_idle_timeout_never.sql` (new file, never edits the old one):
- drop `people_idle_timeout_range`, add `check (idle_timeout_minutes = 0 or idle_timeout_minutes between 5 and 240)`.
- `create or replace set_my_idle_timeout`: allow 0; same errors otherwise; comments updated. Grants unchanged. No data change (no row has 0 today).
D-2 Shared rules: `IDLE_TIMEOUT_MINUTES.never = 0`; `isIdleMinutes` accepts 0 or 5..240; `idleExpired(…, 0, …)` is always false (clock-went-back rule unchanged for other values); message "Choose 0 (never) or a whole number of minutes from 5 to 240."
D-3 Phone idle guard: minutes 0 means no timer is set (`msUntilExpiry` null) and nothing expires on return to the app. The Face ID lock (which comes only from the idle time) therefore never happens either.
D-4 Settings: help line under the field: "0 means Steward never signs you out on this phone. Anyone who picks up your phone while it's unlocked can open your Steward." Saved message unchanged.
D-5 Tests: pgTAP s3_3 file gets 0 accepted, 1..4 and 241 still refused, another person's row untouched; vitest for isIdleMinutes/parse/idleExpired(0)/guard with 0.

## Decided
B-1 Who may pick 0: anyone, children included (Joseph, Dec 21, cmsg_01MKgWrrutmab6xbhGmsCEMnCHjR8yRAw7WYiPDRGYLYP2: "kids can do it too"). So set_my_idle_timeout needs no age check.

Risk: medium (sign-in security, migration). Rollback: a later migration restoring 5..240 must first set 0 rows back to 30.
