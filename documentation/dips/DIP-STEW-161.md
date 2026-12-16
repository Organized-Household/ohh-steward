# DIP-STEW-161: Family plan, up to 7 people (2 parents, 5 children) and 8 budgets

| | |
|---|---|
| Story | STEW-161 (owner's decision, Dec 15/16, 2026) |
| Risk | Database rules (people and budget limits). DIP needed. |
| Readiness | Approved Dec 16 with B-1 (a) and B-2 (a). Conditions: role and total counted in the same locked check; pgTAP for a 3rd parent, a 6th non-parent (child and other adult), an 8th person, a 9th budget and an existing 3-parent household; refusal words exactly as written here. |

## Business intent

The owner has 4 children at home, plus himself and his wife. He wants every Family household to
hold up to 5 children but at most 2 parents, so 7 people and 8 budgets (7 personal and the shared
household budget). The price stays $4.99 a month / $54.89 a year. Individual stays 1 person,
1 budget.

## Where the limits live today

Database (the rules that count):
- `private.check_places(household, except_person)` (20261214100000_invites.sql): places used =
  active people + open invites; Family refuses at 5 ("All 5 places are used"), Individual at 1.
  Called by the `people_limit` trigger (every insert or reactivation, restore included), by add
  child, invites, accept invite (20261215010000_birth_month.sql) and owner-made logins
  (20261215020100_owner_made_logins.sql).
- `private.check_budget_rules()` (20261213220000_registration.sql): Family refuses a 7th live
  budget ("All 6 budgets are used").
- Table and function comments that say 5 / 6.

App and website copy:
- `packages/shared/src/plans.ts`: Family maxPeople 5, maxPersonalBudgets 5.
- `packages/shared/src/people.ts`, `member-logins.ts`, `invites.ts`: the "All 5 places are used"
  hint and fallback text.
- `apps/mobile/lib/people-admin.ts`: noPlace fallback text.
- `apps/web/app/home-content.tsx`: "Up to 5 people…".
- `apps/web/app/register/register-content.tsx`: "Up to 5 people, a budget for each…" and
  "Household of up to 5".
- People screen: "3 of 5 places used" reads maxPlaces from plans.ts, so it follows.
- Privacy page and the Play listing text name no number; nothing to change.

## Decisions

- **D-1 One new migration** replaces `check_places` with a version that also takes the role being
  added: `check_places(household, except_person default null, role default null)`. The old
  two-argument form is dropped and every caller is updated in the same migration (they all know
  the role: the trigger has `new.role`, add child is `'child'`, invites and accept invite have the
  invite's role, owner-made logins have the adult's role).
- **D-2 Family counts** (active, not deleted people other than except_person, plus open invites):
  - total places 7: refused with hint "All 7 places are used";
  - parents (role parent) at most 2: a 3rd is refused with hint "A family can have 2 parents";
  - see B-1 for children and other adults: a 6th is refused with hint "A family can have 5 children".
  The role check runs before the total check, so the message names the real reason.
- **D-3 Budgets:** `check_budget_rules` Family limit 6 becomes 8 ("All 8 budgets are used").
  Since every active person has one personal budget, the people limit already keeps this true; the
  budget rule stays as the second guard.
- **D-4 Same codes:** still `limit_reached`, P0001, detail `people` or `budgets`. Only the hint
  changes, so every route and screen keeps working; the shared message helpers learn the new hints
  and fall back to "All 7 places are used."
- **D-5 Existing households:** nobody is over 7 people (the old limit was 5), so no data change.
  The only rule an existing household could already break is the new parent rule (B-2).
- **D-6 Copy:** plans.ts 7 people / 7 personal budgets; website home "Up to 7 people: 2 parents and
  up to 5 children. A budget for each person plus one shared household budget."; registration card
  "Up to 7 people, a budget for each, and a shared household budget" and summary "Household of up
  to 7".
- **D-7 No native change:** over the air for the phone; the website deploys from dev as usual.

## Blocking questions

- **B-1 Other adults (role other_adult, e.g. a grandparent):** the owner said "up to 5 children,
  maximum 2 parents".
  - **(a) Recommended:** children and other adults share the 5 non-parent places (so 2 + 5 = 7
    always holds). A 6th non-parent is refused: "A family can have 5 children" for a child, and
    "All 7 places are used" for an other adult.
  - (b) Other adults count only toward the 7 total; children alone are capped at 5. A household
    with 1 parent could then have 5 children and 1 other adult.
- **B-2 A household that already has 3 parents on dev:** today nothing stops it. The new rule only
  runs when someone is added or restored, so such a household keeps working but can't add another
  parent.
  - **(a) Recommended:** leave it; no data change.
  - (b) Refuse the migration if one exists (the migration stops and nothing changes).

## Tests

pgTAP `stew161_family_limits.test.sql`: Family with 2 parents + 5 children = 7 ok; 8th person
refused; 3rd parent refused with the parent hint (also as an open invite, and as a restore);
6th child refused with the child hint; open child invites count; other adult per B-1; Individual
still 1; 8 live budgets ok and a 9th refused. Existing tests that expect "All 5 places are used" /
6 budgets are updated to the new numbers (same codes; no test is removed or weakened).
Shared and web unit tests for the new hints and copy.

## Apple reviewer

The owner decided on Dec 16 to leave the reviewer login where it is. Limits apply only when a person
is added, invited, accepted or restored, so existing members keep signing in whatever the household
holds (B-2 (a)).

## Review follow-up (Dec 16)

- Role changes: the people_limit trigger now also fires on `role`. When an active, not deleted person's role changes, check_people_limit takes the household lock and calls check_places with the new role, so a role change can't make a 3rd parent or a 6th child or other adult. No migration, route or automatic path (the 18+ rule included) changes a role today; handing off the owner changes only `households.owner_person_id` and is unaffected. pgTAP covers both directions, an allowed change, and a hand-off in a full family.
- People screen: Add a child shows only while the family has fewer than 5 children or other adults and fewer than 7 people (open invites count). Add an adult offers only the role that has room (Parent while fewer than 2 parents, Other adult while fewer than 5 others). When Add a child is hidden, a parent sees the plan's words: "A family can have 5 children." or "All 7 places are used." The database still checks every add.
