# DIP — STEW-192: Removing a member doesn't block a login that OHh Keeper still uses

| Field | Value |
|---|---|
| Story | STEW-192 (Dec 24), follow-up of STEW-190. Joseph's go: "go on both." (Dec 23, 7:18 PM). On `stories/keeper-share` after STEW-190. |
| Author / date | BHong, 2026-12-24 |
| Readiness | **Approved** Dec 24 with B-1 (a), B-2 (a). Was: for the reviewer. **Data change** (one function added, one refactored). Two choices. |
| Sources | `remove_person` / `restore_person` (`20261214120000`): remove sets `status = 'removed'` and the route bans the Auth user; restore sets active and unbans. `private.current_person()` already ignores anyone not active, so a removed person reaches no Steward data (RLS), and the phone shows the refused screen (Try again / Sign out, DIP-STEW-139). `steward.sign_in_in_use` (STEW-190) is true for any Steward person row, so it can't tell "Keeper uses it" at remove time. |

## Decisions
- **D-1. Ask Keeper alone.** `private.keeper_has_account(uuid) returns boolean` holds the Keeper part of STEW-190 (function lookup, error or null → true). `steward.sign_in_in_use` calls it (same answers as now). New `steward.sign_in_used_by_other_app(uuid) returns boolean` (service_role only) returns just the Keeper answer.
- **D-2. Remove** (`people-manage.ts`): after `remove_person`, if `sign_in_used_by_other_app` is true, **no Auth ban**; Steward's own data already blocks them (status removed → no access, refused screen). Logged "not blocked: still used by another app". Otherwise ban as today.
- **D-3. Restore** is unchanged: `unblock` is harmless when there's no ban, so it works either way.
- **D-4. Delete** (STEW-190) unchanged: it already unblocks instead of deleting when the login is kept.

## Choices
- **B-1. Check fails at remove.** (a) Don't ban (Steward data still blocks; Keeper isn't broken by a guess). (b) Ban. **Default: (a)**, matching STEW-190's "keep" rule.
- **B-2. Also skip the ban for everyone, Keeper or not**, and rely only on Steward's data. (a) No, keep the ban when nothing else uses the login (no behaviour change for today's families). (b) Yes. **Default: (a).**

## Tests
- pgTAP: `sign_in_used_by_other_app` false with no keeper schema; true/false with a stand-in `keeper.has_account`; true on error; service_role only. `sign_in_in_use` keeps its STEW-190 answers (existing test).
- Web unit: remove with Keeper login → no `block` call, 204, log; remove without → `block`; check fails → no `block` (B-1 a); restore still unblocks.

## Smoke test for Joseph
- Remove a +alias test member: they can't use Steward (refused screen). Restore them: they're back. (No Keeper yet, so the ban path runs as before.)
