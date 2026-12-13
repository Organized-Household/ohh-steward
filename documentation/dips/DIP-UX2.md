# DIP — UX2 Family nickname on the Home banner

| Field | Value |
|---|---|
| Story | UX2, owner design feedback (not a Backlog Rev 2 story; added on the owner's word, Dec 13, 2026) |
| DIP ID | DIP-UX2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Draft for the reviewer. One question for the reviewer (B-1, where the default comes from). Builds on UX1 (PR 31): starts after UX1 merges. |
| Sources | Owner's messages Dec 13, 2026 04:52 and 04:54 UTC (relayed); DIP-UX1 B-2 and D-4; migrations 20261212061500 (households, people), 20261212070500 (grants, `households_read`, `households_owner_update`, `private.current_person()`), 20261212073000 (`households_audit`), 20261212120000 (security-definer function pattern); Backlog Rev 2 S4.2 (registration fields) |

## Owner's words (Dec 13, 2026)

> I meant a nickname, like "Saving Punzalans", "Saving Monsters" - you know what i maen.

> Parents can change it. I don't want to ask for the nickname during registration so the last name is the default nickname, thus the banner also.

## Where a last name comes from today
Nowhere. There is no last-name column. A person has one `display_name` (1 to 60), and the household has `name` (1 to 60). Registration (S4.2, not built yet) asks for "name, household name, email, province and a password" (S4.2 AC1): one name field for the owner, plus the household's name. Splitting the owner's name to find a last name is unreliable ("dela Cruz", "Van der Berg", one-word names), so this DIP doesn't do it.

## Blocking Questions / Decisions Required

### B-1. The default nickname is the household name (reviewer; owner may say otherwise)
- **(a) Recommended:** no nickname is stored until a parent sets one. The banner shows the nickname when set, otherwise `households.name`. S4.2's household-name field becomes the last name in practice: its DIP labels it "Family name" with the hint "Usually your last name, like Punzalan. It shows at the top of the app, and a parent can give it a nickname later in Settings." No new registration field, no new question, and "Clear nickname" goes back to the family name with nothing to copy or keep in step.
- (b) S4.2 adds a separate "Last name" field and copies it into the nickname at registration. One more question at sign-up, and two names for the same thing.
- (c) Take the last word of the owner's name at registration. Wrong for many names (above).

No registration field is added by this story under any option; (a) and (b) only change what S4.2's DIP says later.

### D-1. The column (migration `20261213100000_household_nickname.sql`)
`alter table public.households add column nickname text` — nullable, with `constraint households_nickname_length check (nickname is null or (char_length(nickname) between 1 and 40 and nickname = btrim(nickname)))`. Null means "no nickname, show the family name". Stored trimmed, so the check rejects leading or trailing spaces.

### D-2. Who reads it
Every member of the household, children included: `households` already has a table-level SELECT grant for `authenticated` and the `households_read` policy (own household only), so the new column is readable with no new grant. pgTAP confirms it for each role.

### D-3. Who changes it, and how
The owner and every other active Parent (owner's words "Parents can change it"); not an Other adult and not a Child. Changed only through a new function, never by a column grant:
- `public.set_household_nickname(p_nickname text) returns text`, `security definer`, `set search_path = ''`, same pattern as `set_my_idle_timeout` (S3.3).
- The caller must have an active, not deleted person with role `parent` (from `private.current_person()`), or `not_allowed` (42501).
- The value is trimmed. Null or empty after trimming clears the nickname (sets null). 1 to 40 characters is saved. Anything longer is `nickname_out_of_range` (22023).
- It updates only the caller's own household and returns what was stored (text or null).
- `revoke all ... from public, anon, authenticated; grant execute ... to authenticated`.
- No `update (nickname)` grant, and the `households_owner_update` policy is unchanged, so a direct UPDATE of `nickname` from the app is refused. Parent visibility stays owner-only as before.

### D-4. History
Not audited in this story: it's a display label the whole family sees, with no money or access effect, and the S2.6 audit list (`visibility_changed`, `owner_changed`, ...) doesn't include it. If the owner wants "who changed the nickname", that's a one-line trigger later.

### D-5. Banner
`lib/household.ts` reads `select name, nickname from households`. The banner title is the nickname when it is a valid 1 to 40 character, non-blank string, otherwise the household name under UX1's rules, otherwise "OHh Steward". The emblem letter follows the title ("Saving Punzalans" gives "S"). "Powered by Steward" shows whenever a family name or nickname shows. Home now reloads the banner each time it comes into view (`useFocusEffect`), so a nickname saved in Settings shows on Home straight away. A long nickname wraps (S1.4 AC4).

### D-6. Settings
Parents (owner included) see a "Family nickname" section in Settings, under the idle timeout and above the Design sample link: one field (label "Family nickname (shown at the top of the app)", up to 40 characters, placeholder shows the family name), a Save button, and "Clear nickname" (secondary, shown only when one is set). Messages: saved, "Use 40 characters or fewer.", "Only parents can change the family nickname.", and the usual "Couldn't save" for anything else. Children and Other adults don't see the section; the role comes from `my_person` (S6.1's `loadMe`), and while it loads or on error the section stays hidden. The database is the real gate (D-3).

### D-7. No new build
Database plus JavaScript only, so it reaches phones as an update. It needs the UX1 builds installed first (UX1 changes the fingerprint).

## Acceptance checks
1. A household with no nickname shows its household name on the banner (no change from UX1).
2. The owner sets "Saving Punzalans" in Settings; Home shows it at once, with "S" as the emblem; every member sees it.
3. A second parent can change or clear it. Clearing goes back to the household name.
4. A child or Other adult sees no nickname section, and the database refuses them if they try.
5. 41 characters is refused with a plain message; spaces around the nickname are trimmed.

## Tests
- New pgTAP file `supabase/tests/database/ux2_household_nickname.test.sql` (invented households only, refuses to run on a database that has households, like S2.5):
  - the column, its type and its check (null allowed; blank, 41 characters and untrimmed values refused by a direct insert as the test owner);
  - the owner and a second parent each set it; the returned and stored value is trimmed;
  - empty string and null each clear it;
  - 41 characters gives 22023 and leaves the value unchanged;
  - a child, an Other adult, a removed person and a signed-in user with no person each get 42501, value unchanged;
  - anon cannot execute the function;
  - a parent in household 2 changes only household 2;
  - a direct `update public.households set nickname = ...` as the owner is refused (42501, no column grant);
  - the owner, a parent, an Other adult and a child each read their own household's nickname, and none reads household 2's;
  - the function is `security definer` with an empty search path, and execute is granted to `authenticated` only.
- `apps/mobile/lib/household.test.ts`: nickname wins when valid; null, blank or 41-character nickname falls back to the name; the existing fallbacks still hold.
- New `apps/mobile/lib/nickname.ts` + test: `saveNickname(client, typed)` trims, sends null for empty, checks 40 before calling, maps 22023 and 42501 to their messages; `canEditNickname(me)` is true for role parent only.
- `apps/mobile/lib/banner.test.ts`: the emblem letter follows the nickname.
- Break checks before the PR, each must fail a test: remove the role check from the function (child test fails); drop the 40-character check (41-character test fails); add `grant update (nickname)` (direct-update test fails); make the banner ignore the nickname (household test fails).

## Out of scope
A separate last-name field, emblem upload, audit of nickname changes, nickname at registration, any change to parent visibility or to who owns the household.

## Owner steps
1. Approve the PR on GitHub and say merge.
2. After merge, set the nickname in Settings on your phone and check the banner.
