# DIP — STEW-155: edit a person's name

| Field | Value |
|---|---|
| Story | STEW-155, from the owner's message of Dec 14, 2026: "I removed my son because I can't edit his profile, i think i should be able to do this, for editing his name." Plan in Jira: `rename_person` with pgTAP; "Edit name" on each People row; parents edit children and other adults, only the owner edits another parent, anyone edits their own name; history records it; touches no username or sign-in. |
| DIP ID | DIP-STEW-155 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-15 |
| Readiness | Approved by the reviewer on Dec 15, 2026: B-1 (a), B-2 (b). The owner's words the same day: "i'd rather they could rename themselves." and "they can't change their username though". |
| Sources | Migrations `20261212073000_audit_history.sql` (people_audit), `20261214120000_remove_restore_hand_off.sql` (`private.people_admin_target`), `20261215070000_person_color_pair.sql` (`my_person`), `20261215020100_owner_made_logins.sql` (`private.current_person`); mobile `app/(app)/people.tsx`, `app/(app)/settings.tsx`, `lib/history.ts`, `lib/menu.ts` |

## Scope
- A parent can change the name of anyone they may manage on People. Anyone signed in, children of any age included, can change their own name (owner, Dec 15).
- Nobody can change a username here; children can't change theirs at all (owner, Dec 15).
- The change shows everywhere the name shows (People, budgets, history, Menu greeting) on the next quiet refresh.
- Parents' History records each name change.
- No change to usernames, PINs, passwords, email, roles, or sign-in. Web is untouched (no people screens there).

## Decisions
- **D-1. Function.** `public.rename_person(p_person uuid, p_name text) returns text` (the saved name), security definer, `search_path = ''`, granted to `authenticated` only.
  - Caller from `private.current_person()` (active, not deleted, obeys the temporary-password and session-cutoff rules). No caller: `not_allowed` (42501).
  - Locks the household row, then the target row, in the same order as `private.people_admin_target`, so it can't race a remove, restore or owner hand-off.
  - Allowed when the target is the caller, or when all of these hold: the caller is a parent; the target is in the caller's household, active and not deleted; the target is not the owner unless the caller is the owner; the target is not another parent unless the caller is the owner. Otherwise `not_allowed` (42501), the same code for "not found" and "other household" so nothing leaks.
  - `people_admin_target` is not reused because it refuses self and the owner by design.
- **D-2. Name rules.** Trimmed with `btrim`; 1 to 60 characters after trimming, matching the existing `people_display_name_length` check. Empty, blank, null or too long: `name_invalid` (22023). Saving the same name returns it and records nothing.
- **D-3. History.** New `audit_kind` value `name_changed`, added in its own migration file (Postgres needs the value committed before it's used). The `people_audit` trigger becomes `after update of role, status, deleted_at, display_name` and `private.audit_person_change()` writes `name_changed` when the name differs, so any future path that changes a name is recorded too. No name text is stored: `before` is null and `after` is `{}` (B-2 (b)); equal values would be skipped by `write_audit_event`.
- **D-4. People screen.** Each row the viewer may rename gets an "Edit name" button (same rule as D-1, mirrored in a small `canRename(viewer, person)` helper; the database still decides). It opens an inline field with Save and Cancel, like Reset PIN. Success shows "Name saved." and the row updates quietly; a refusal shows a plain message ("You can't change this name." / "Use 1 to 60 characters.").
- **D-5. Your own name.** Children and other adults can't open People, and an Individual plan hides it, so Preferences gets a "Your name" section at the top for everyone signed in, children included, using the same function with their own person id (from `my_person`). Parents can also rename themselves from their own People row.
- **D-6. History wording.** `lib/history.ts`: `name_changed` reads "Changed Leonard's name", with the person's current name. The shared `database.types.ts` gains the new kind.

## For the reviewer (decided Dec 15)
- **B-1. Removed people: (a).** Only active people can be renamed; a removed person keeps their name until restored, then can be renamed.
- **B-2. What history keeps: (b).** No name text (`before` null, `after` `{}`), shown as "Changed Leonard's name" with the current name (the owner's no-PII aim; old names don't linger).

## Tests
- New pgTAP `stew155_rename_person.test.sql`: owner renames a child, other adult, second parent and self; second parent renames a child, other adult and self; second parent renaming the owner or the other parent refused (42501, AC2); child under 18, grown child and other adult each rename themselves (AC3), and are refused on anyone else; the child's username and sign-in are unchanged, the app has no update right on `username`, and a child's direct update of their username is refused (42501); other household, removed, deleted, unknown id refused (42501); blank, spaces only, null, 61 characters refused (22023); trimming saved; same name records nothing; username, PIN, role and sign-in columns unchanged; one `name_changed` row with the actor, null `before` and `{}` `after`, and no name text anywhere in history (AC1, B-2 (b)); no row while a temporary password stands; anon and public can't run it; direct `update` of `display_name` still refused.
- Existing audit tests still pass with the wider trigger (role and status changes write exactly what they did); `s2_6` lists the eleventh kind.
- Mobile `lib/people-rename.test.ts`: `canRename` rules; RPC call shape and error mapping; `whatHappened` wording for `name_changed`; source checks that People shows Edit name, Settings renders Your name through ShellPage, and both call `rename_person`.

## Fingerprint
JavaScript and SQL only; no package, plugin or native change. Expected unchanged, so an update over the air. I'll confirm with `@expo/fingerprint` before the PR.

## Phone taps (after the update reaches the phone)
- As the owner: People, Edit name on a child, change it, Save. The new name shows on People, on the child's budget and in History.
- As the second parent: the owner's row has no Edit name.
- Sign in as the child: Preferences, Your name, change it, Save. The new name shows on the child's pages. The username stays the same.
