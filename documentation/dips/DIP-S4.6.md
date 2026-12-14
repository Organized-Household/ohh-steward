# DIP — S4.6 Owner 18+ attestation at registration

| Field | Value |
|---|---|
| Story | S4.6, E4 Web site, registration and payment (OWNER_CHANGES.md OC-9; Jira STEW-135). Batch 3, first story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S4.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with (a) for B-1, B-2 and B-3. Build notes from the approval: register_household is dropped and re-created, so its grants are re-applied explicitly after the create (execute revoked from public, anon and authenticated; granted to service_role only), and pgTAP checks that anon and authenticated can't run the new form and that the old form is gone (D-5); the ci.yml branch list gains `stories/family-testing-3` in this story's PR. |
| Sources | OC-9 (owner's words, Dec 14: "We shouldn't be asking for birthdate, we just need a check box with a text that says "18+" or something to that effect. unless that checkox is ticked, the button to move forward with the registration will not be enabled. Then we save that attestation on record."); owner Dec 13: "The idea is not to have any PII at all"; DIP-S4.2 (the route, `register_household`, R-1 same answer, R-2 one household per sign-in); `apps/web/lib/register.ts`, `register-form.ts`, `app/register/register-content.tsx`; migration `20261213220000_registration.sql`; DIP-S3.4 (account deletion and owner hand-off) |

## What is already there
- `/register` (S4.2) asks plan, period, first name, last name, email and password. No birth date is asked or stored anywhere for the owner (AC4 already holds; this story keeps it so and tests it).
- `POST /api/register` checks the form with `checkRegisterForm` (shared by page and server), calls Auth `signUp`, then `public.register_household(...)` with the secret key. That function is granted to `service_role` only, so no browser or phone can make a household any other way.
- Anyone with the publishable key can call Auth `signUp` directly and get a sign-in with no household. That was already true; such a sign-in has no household and no data, and this story doesn't change it.
- No table holds a record of what a person agreed to or stated.

## Blocking Questions / Decisions Required

### B-1. The wording (OC-9: "wording settled in the DIP")
- **(a) Recommended:** "I'm 18 or older, and I'm the adult setting up this household." It is short, says 18+ as the owner asked, and makes clear who the statement is about (the person registering, not the family). Version name `age-18-v1`. The words and the version live in one place in `packages/shared` (`AGE_ATTESTATION`), so the page shows exactly what is recorded; the database also keeps the words for each version (B-2), so the record still says what was shown if the page text changes later.
- (b) Just "I'm 18 or older." Shorter; doesn't say who it's about.

### B-2. Where the record lives and who can read it
- **(a) Recommended:** a new table `private.age_attestations` in the `private` schema (not exposed to the API; no grants to `anon` or `authenticated`), so no app or browser can read or change it. Only the server (`service_role`, through the function) writes it, and only the project owner can see it in the Supabase dashboard. Columns:
  - `household_id` (the household it was made for; removed when the household is deleted, S3.5),
  - `person_id` (the owner who ticked it; cleared, not deleted, if that person later deletes their account after a hand-off, S3.4, so the household keeps its record),
  - `wording_version` (references `private.age_attestation_wordings`, a two-column table seeded with `age-18-v1` and its exact words),
  - `attested_at` (set by the database, `now()`).
  No email, name, birth date or IP address is stored in it (owner: as little PII as possible). One row per household (unique on `household_id`).
- (b) Columns on `households` (`owner_age_attested_at`, `owner_age_wording`). Simpler, but households is readable by every member through the app, so the record would be visible to the whole family, and the owner hand-off would make "who" unclear.

### B-3. Households registered before this story
Only dev has households today (the test seed and the owner's own registrations); prod is paused with no users.
- **(a) Recommended:** leave them without a record. Nothing in the app asks for it or depends on it. Dev only, so no real family is affected.
- (b) Ask existing owners to tick the box in the app on next sign-in. A new screen and gate for households that exist only on dev.

## Decisions

### D-1. The checkbox (AC1)
In the summary, right above **Create my household** (on a phone the summary sits under the form, so the box is always just above the button): a native checkbox with its label as one 44 px tap target, unticked when the page opens. The button is disabled until it is ticked; while disabled, a short line under it says "Tick the box above to continue." (so the disabled button explains itself to screen readers too, through `aria-describedby`). Unticking disables it again.

### D-2. Form and server checks (AC2)
- `checkRegisterForm` gains `ageConfirmed`: only the JSON value `true` counts; anything else (missing, `"true"`, `1`) is refused with field error `ageConfirmed` "Tick the box to confirm you're 18 or older." The page and the server run the same check.
- The route refuses with 400 before it calls Auth, so a request without the tick makes no sign-in and no household (AC2: "nothing is created").
- The route sends the server's own `AGE_ATTESTATION.version` to the database; the version never comes from the request body.

### D-3. The database (AC2, AC3)
One migration:
1. `private.age_attestation_wordings (version text primary key, wording text not null)`, seeded with `age-18-v1`.
2. `private.age_attestations` as B-2 (a).
3. `public.register_household` gains `p_age_wording_version text` (drop and re-create, since the arguments change; still `security definer`, `search_path = ''`, execute for `service_role` only). It refuses `age_not_confirmed` (22023) when the version is null or not in the wordings table, before anything is written, and in the same transaction as the household and owner it inserts the attestation (household, owner person, version, `now()`). So a household can't exist without its record, and a refused call writes nothing.
4. `person_id` references `public.people` `on delete set null`; `household_id` references `public.households` `on delete cascade`.

### D-4. `database.types.ts`
`register_household`'s Args gain `p_age_wording_version: string`. The `private` tables are not in the generated public types.

### D-5. Tests
- pgTAP `s4_6_age_attestation.test.sql`:
  - AC3: a registration writes one attestation with the household, the owner's person id, `age-18-v1` and a time within the transaction.
  - AC2: a null version and an unknown version are refused `age_not_confirmed`, and no household, person, budget or attestation is created.
  - Reads and writes: `anon` and `authenticated` can't select, insert, update or delete either private table (and can't execute the function, as before).
  - AC4: `people` and `households` have no birth-date column for the owner path (the function takes no date; checked by the function's argument list).
  - Deleting the owner's person row after a hand-off clears `person_id` and keeps the row; deleting the household removes it.
  - A second attestation for the same household is refused (unique).
- `s4_2_register.test.sql` calls move to the new argument list (same checks, version `age-18-v1`).
- Vitest `register-form` / `register.test.ts`: `ageConfirmed` missing, false, `"true"` and `1` are refused with the field message and Auth is never called; `true` passes; the version sent to the database is the server constant even if the body carries another.
- Vitest `app/register/page.test.ts`: the box is unticked at first, the button is disabled until ticked, the wording matches `AGE_ATTESTATION.wording`, and the page has no birth-date field.

### D-6. No new build, no phone change
Web, shared TypeScript and one migration. The phone has no registration, so nothing changes there and the fingerprints stay Android 522c6149… and iOS cbb8d83b…. The migration goes to dev through the normal pipeline when batch 3 reaches dev. Web check for Joseph (dev site, after the batch merges): open Sign up, see the button greyed out, tick the box, see it turn on.

### D-7. Not built here
Asking existing owners (B-3); any age check for other members (children's birth month and year is S5.7; owner-made logins S3.7); a CAPTCHA; payment (paused).

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | `page.test.ts`: unticked box, button disabled until ticked, wording |
| 2 | `register.test.ts`: refused before Auth for every non-`true` value; pgTAP: null or unknown version refused, nothing created |
| 3 | pgTAP: one attestation with household, owner, version and time |
| 4 | No birth-date field on the page (`page.test.ts`) and none taken by the function (pgTAP) |
