# DIP — STEW-190: Keep the shared login when a Steward account is deleted if OHh Keeper still uses it

| Field | Value |
|---|---|
| Story | STEW-190 (Dec 23). Joseph's go: "Go on both" (Dec 23, 6:49 PM). Built after STEW-191 on `stories/keeper-share`. |
| Author / date | BHong, 2026-12-23 |
| Readiness | **Approved** Dec 23 with B-1 (a), B-2 (a), B-3 (a); conditions: unblock lifts only Steward's own ban, and the Keeper contract says Keeper never uses the Auth ban; the coordinator files the two follow-ups. Was: for the reviewer. **Data change** (one function replaced). Three choices (B-1 to B-3). |
| Sources | `delete_my_account` + `sign_in_has_person` (`20261214160100`), `apps/web/lib/account-delete.ts` (self delete: deletes the Auth user when `sign_in_has_person` is false), `apps/web/lib/people-manage.ts` (owner deletes a removed member: deletes the Auth user it gets back; "remove" bans it), rollbacks in `register.ts`, `invites.ts`, `add-child.ts`, `member-logins.ts` (delete only a login made in the same request). Whole-household delete (S3.5) isn't built. |

## Decisions
- **D-1. One question, asked in one place.** `steward.sign_in_in_use(p_auth_user_id uuid) returns boolean` (service_role only, definer, empty search path): true when any Steward person row (any status) uses the Auth user, **or** Keeper says it has an account for it (D-2). It replaces `sign_in_has_person` (dropped; only `account-delete.ts` calls it).
- **D-2. How Steward asks Keeper (B-1).** Keeper doesn't exist yet. Steward calls `keeper.has_account(uuid) returns boolean` only if `to_regprocedure('keeper.has_account(uuid)')` finds it; a missing schema or function means "no Keeper account". The contract goes in Keeper's notes: Keeper must create that function (definer, `service_role` execute) when it makes its schema. If the call errors, Steward treats the login as **in use** and keeps it (safe side; a kept login can be cleaned later, a deleted one can't come back).
- **D-3. Every path that deletes a login asks first.**
  - Self delete (`account-delete.ts`): uses `sign_in_in_use` where it used `sign_in_has_person`; when true, the person's Steward data is gone as today and the login stays.
  - Owner deletes a removed member (`people-manage.ts`): before `deleteSignIn`, asks `sign_in_in_use`; when true, it lifts the Steward ban (`unblock`) instead of deleting, so the person can still sign in to Keeper, and answers success. Steward access is already closed by the deleted person row.
  - Rollbacks (register, invites, add child, member logins): unchanged. They only remove a login created in that same request, which no other app can be using.
  - Whole-household delete (S3.5): not built; its DIP must use `sign_in_in_use`. Added to the S3.5 story notes.
- **D-4. Logs** say "kept: still used by another app" (no ids beyond what's logged today).

## Build notes
- `sign_in_has_person` is **kept**, not dropped: the self-delete retry still needs "is there a Steward person?" (a removed person gets 403), separately from "is the login used anywhere?" (`sign_in_in_use`, which then decides keep or delete).
- The Keeper contract (function, service_role execute, block in Keeper's own tables, never the Auth ban) is written at the top of the migration.
- A failed use check never deletes: self delete answers 500 (a retry finishes it), owner delete answers 500 `sign_in_not_deleted`, as today's failed delete does.

## Choices for the reviewer
- **B-1. Keeper contract.** (a) A function `keeper.has_account(uuid)` that Keeper owns. (b) Steward reads a Keeper table directly. **Default: (a)**: Steward doesn't depend on Keeper's table layout.
- **B-2. "Remove" (not delete) bans the login today.** With a shared login that would also block Keeper. (a) Leave it for now and file a follow-up story (Keeper has no testers yet). (b) Skip the ban when `sign_in_in_use` is true, in this story. **Default: (a)**: the story is about delete; I flag it so it's decided before Keeper testers.
- **B-3. When the Keeper check errors.** (a) Keep the login (D-2). (b) Delete it. **Default: (a).**

## Follow-ups to flag (not built here)
- B-2 above.
- Sign-up across apps: a Keeper user who signs up for Steward with the same email gets the "already registered" email (STEW-186). Steward needs a "you already have an OHh login, sign in to start Steward" path before Keeper testers use one email for both.

## Tests
- pgTAP: `sign_in_in_use` true for a person row in each status, false for an unknown id; with a stand-in `keeper.has_account` (created in the test, rolled back) true/false; with that function raising, true; with no keeper schema, false; only `service_role` can execute; `sign_in_has_person` gone.
- Unit (web): self delete keeps the login when in use and deletes it when not; owner delete unblocks instead of deleting when in use, deletes when not; log lines.

## Smoke test for Joseph
- Delete a +alias test member as owner: the member is gone and their login no longer works in Steward (no Keeper yet, so it's deleted as today). The Keeper case is tested by the pgTAP stand-in until Keeper exists.
