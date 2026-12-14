# DIP — STEW-142: the Individual plan doesn't call a one-person account a "household"

| Field | Value |
|---|---|
| Story | STEW-142 (filed by the coordinator from the owner's web test, Dec 14, 2026): "I clicked the Individual Signup. we should change the household (i see in 2 places but there could be more, please check) to a word that means the individual." |
| DIP ID | DIP-STEW-142 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. One decision for the reviewer (B-1, mobile scope); the web part has no open questions. |
| Sources | Owner's screenshot of `/register?plan=individual`; `apps/web/app/register/register-content.tsx`, `apps/web/app/register/page.tsx`, `apps/web/lib/register-form.ts`, `apps/web/lib/register.ts`, `apps/web/app/home-content.tsx`; `packages/shared/src/attestation.ts`; migration `20261215000000_age_attestation.sql`; mobile `lib/menu.ts`, `lib/nickname.ts`, `lib/delete-account.ts`, `lib/household-totals.ts`, `lib/people.ts`, `lib/banner.ts` |

## Every place an Individual user sees "household"

**Web sign-up (`/register`), when Individual is chosen (this PR)**
1. Page heading: "Sign up your household".
2. Browser tab title: "Sign up your household · Steward".
3. Lead: "You'll be the account owner. You can add the rest of the family in the app." (no "household", but "family" is wrong for one person).
4. Name note: "Your household is named after your last name. You can give it a family nickname in the app."
5. 18+ box: "I'm 18 or older, and I'm the adult setting up this household."
6. Button: "Create my household"; while sending: "Creating your household…".
7. Error: "We couldn't create your household. Check your connection and try again."

**Web home page (both plans share it)**
8. Hero and footer button "Sign up your household". The Individual card's own button says "Choose Individual". Left as it is (D-4).

**Mobile app, signed in on an Individual plan (B-1)**
9. Menu group title "Household" (holds People and privacy, Categories, Allowance and limits, History).
10. Menu item and screen "Household totals" (parents only; an Individual owner is a parent).
11. Settings: "Family nickname" and its messages ("Family nickname saved.", "Only parents can change the family nickname.").
12. Delete account, owner who is the only parent: "the household needs a parent. To leave, the whole household has to be deleted", and the button "Delete the whole household".
13. People and privacy: "Couldn't load the people in your household…" (People already says "This plan is for one person.").
- Not seen by an Individual user: household code and kid sign-in, invites ("joins your household"), allowance "No children in this household yet." only if they open Allowance.
- The Home banner shows the household's name, which is the last name, with no word "household". No change.

## Decisions
- **D-1. Word: "account"** (the coordinator's default). It's the word the page already uses ("account owner") and the store uses. Family wording stays exactly as it is.
- **D-2. The page follows the plan picked on the page.** The owner can switch Family ↔ Individual on the page, so the words switch with the choice, not only with `?plan=`. Text moves to `REGISTER_TEXT.family` / `REGISTER_TEXT.individual` (shared lines stay shared). Individual wording:
  - Heading "Sign up"; tab title (from `?plan=individual`) "Sign up · Steward".
  - Lead "You'll be the account owner."
  - Name note "Your account is named after your last name."
  - Button "Create my account"; sending "Creating your account…".
  - Error "We couldn't create your account. Check your connection and try again."
- **D-3. 18+ statement, saved record matches what was shown.** Today the page shows `AGE_ATTESTATION.wording` and the server saves `AGE_ATTESTATION.version` (`age-18-v1`); the database keeps the words for each version in `private.age_attestation_wordings`, and `register_household` refuses an unknown version.
  - Add a second wording: version `age-18-individual-v1`, "I'm 18 or older, and I'm setting up this account." New migration `20261215060000_individual_age_wording.sql` inserts that one row (applied by the DB dev workflow on merge, never by hand). `age-18-v1` is untouched, so saved family records keep their meaning.
  - `packages/shared/src/attestation.ts` gets `AGE_ATTESTATIONS = { family: {...age-18-v1}, individual: {...age-18-individual-v1} }` and `ageAttestationFor(plan)`; `AGE_ATTESTATION` stays as the family entry so nothing else changes.
  - The server still picks the version itself, never from the request: `ageAttestationFor(input.plan).version`. The plan is the one being saved for the household, so the record names the words the page showed for that plan.
- **D-4. Home page unchanged.** Its "Sign up your household" button serves both plans and Family is the main plan; the Individual card already reads "Choose Individual". Changing it would change the family wording.
- **D-5. No change to the database's own names** (`households`, `register_household`); only words people see.

## For the reviewer
- **B-1. Mobile (items 9 to 13).** The phone app doesn't know the plan outside People today. Options:
  - (a) **Recommended: a follow-up story**, filed now: load the plan with the household name the shell already reads, then use "account" words for items 9, 11, 12, 13 on Individual, and decide whether to hide "Household totals" and "People and privacy" for one person (hiding is a product choice for the owner). Keeps this PR small and the web fix out today.
  - (b) Do the mobile wording in this PR too (bigger: shell, menu, Settings, Delete account and their tests; needs a phone build only if native changes, which it doesn't, so an update is enough).

## Tests
- `register/page.test.ts`: with Individual chosen, the page has no "household" anywhere in its text and shows the D-2 lines and the individual 18+ statement; with Family, every current line is unchanged. Switching the plan on the page switches the words.
- Metadata: `/register?plan=individual` tab title "Sign up · Steward"; no plan or Family keeps today's title.
- `lib/register.test.ts`: Individual saves `age-18-individual-v1`, Family saves `age-18-v1`; a version in the request is still ignored.
- Shared: `ageAttestationFor` returns the right entry; the migration's inserted words equal `AGE_ATTESTATIONS.individual.wording` (new source check; the pgTAP test already pins `age-18-v1`'s words).
- pgTAP `s4_6_age_attestation.test.sql`: both versions exist with their words; `register_household` with `age-18-individual-v1` saves that version.

## Phone taps
- Web: Home → Pricing → Choose Individual: no "household" on the page; tick the 18+ box ("…setting up this account."), Create my account works. Switch to Family: the words go back to household.
