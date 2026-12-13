# DIP — S5.2 Create a child

| Field | Value |
|---|---|
| Story | S5.2 (Epic E5 People and household administration), Backlog Rev 2. Story 9 of 10 in the holding branch `stories/family-testing` |
| DIP ID | DIP-S5.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer (coordinator) Dec 13, 2026: (a) for B-1 to B-6, with three changes R-1 to R-3 below. No question for the owner. |
| Sources | BACKLOG.md S5.2 (and S5.1, S5.3, S5.5, S7.x for scope edges); PSDD Rev 3 FC-10, J4, screen list ("Invite or add a person", pattern AddSpending form; "People and privacy"); PIB Rev 3 O2, O4, C9; ATD Rev 2 DD-03, §3.4, §3.6; DIP-S2.1 (`people`, limits, `create_personal_budget`), DIP-S2.4 (grants, `current_person()`, `parent_can_edit_child()`), DIP-S3.2 (hidden child Auth user D-1, input rules D-6, reset-PIN route D-5, D-10, D-11, D-12), DIP-S4.2 (create-user-then-database pattern, plan limits), DIP-S6.1 (menu row "People and privacy"), DIP-S6.7 (B-3 a child's first account is the main spending account) |

## What already exists

- `people` has `role`, `birth_date` (children only, by CHECK), `sign_in_type` (`email`, `username_pin`, `none`), `username` (format CHECK, unique per household), `auth_user_id`. Clients have no insert grant on `people`.
- Limits: `check_people_limit` (5 active, 1 on the Individual plan), `check_budget_rules`. `create_personal_budget` makes each new person's budget.
- S3.2: hidden child Auth users `<uuid>@kids.ohh-steward.invalid` with the PIN as password; `/api/auth/kid-sign-in`; `/api/auth/reset-pin` and `prepare_pin_reset`. Its D-10 (first dev check of a hidden user) and D-11 (the Reset PIN button) were left for this story.
- S6.7: `balance_records_main_spending` already makes a child's first live account their main spending account (AC4). This story only tests it for a newly made child.
- Menu row "People and privacy" exists with no screen behind it (S6.1).

## Blocking Questions / Decisions Required

### B-1. Which sign-in types this story builds
- **(a) Recommended:** S5.2 builds **No app access** and **Username and PIN**. The **Email** choice for a child uses the same invite as adults (link by email, plus the copy-link option the reviewer asked for in S5.1), so it is built in S5.1's pull request, with role Child and a birth date. Until S5.1 lands, the Email choice is not shown. Both stories reach the phones together, in the one batch to dev.
- (b) Build Email children here with a password the parent sets for them. This needs no email, but the parent would know the child's password, and S5.1 would build a second way in.

### B-2. How a child is created
- **(a) Recommended:** one server route, `POST /api/people/add-child`, for both types, following S3.2's reset-PIN and S4.2's sign-up patterns. The phone sends `Authorization: Bearer <parent's access token>` and `{ displayName, birthDate, signInType, username?, pin? }`.
  1. Shape check (D-3), else `400 invalid_input` with field names.
  2. `auth.getUser(token)`; no valid user → `401`.
  3. `public.prepare_add_child(p_display_name, p_birth_date, p_sign_in_type, p_username)`, called **with the parent's token** (security definer, `authenticated` only). It returns the caller's person id when the caller is an active Parent, and checks everything it can before anything is made: the birth date rule (B-4), the username is free in the household, and a place is free under the plan. It raises `not_allowed` (42501) for a child or other adult (AC; matches S5.1 AC4), and the same codes as the triggers otherwise (`limit_reached`, `birth_date_out_of_range`, `username_taken`).
  4. Username and PIN only: `auth.admin.createUser({ email: <random uuid>@kids.ohh-steward.invalid, password: pin, email_confirm: true })` with the secret key. Auth's `weak_password` → `400 weak_pin`; anything else → `503`.
  5. `public.create_child(p_actor, p_display_name, p_birth_date, p_sign_in_type, p_username, p_auth_user_id)`, `service_role` only, in one transaction: re-checks that `p_actor` is an active Parent, inserts the person (role child, status active), and returns the new person id. The existing triggers enforce the limits, and `create_personal_budget` makes the budget (AC1).
  6. If step 5 fails after step 4, the route deletes the Auth user it made in step 4 (only that id, made in this request), then answers with the database's code mapped to a message, or `503`.
  7. `201 { personId }`. Never the hidden address.
- (b) A database function the phone calls directly for No app access, and the route only for Username and PIN. Two paths to test and keep in step.

### B-3. Where it lives on the phone
- **(a) Recommended:** the menu row "People and privacy" opens a new **People** screen: each active person with name and role, "{n} of {max} places used", and an **Add a child** button, which opens the **Add a child** form (pattern: AddSpending form). S5.1 adds "Invite an adult" and the invited state, S5.3 adds the visibility switch and S5.5 adds remove, each on this same screen. Parents only, as the menu already says.
- (b) Only the form, opened from the menu, with no People list. Testers then can't see who is in the household.

### B-4. Birth date rule (AC5)
- **(a) Recommended:** enforced in the database by a trigger on `people` (before insert, and before update of `birth_date`, for role child): refused when the date is after today or before today minus 25 years, "today" being the household's time zone. Error `birth_date_out_of_range` (22023). `prepare_add_child` runs the same check so nothing is made first. The existing test data (2012, 2015, today minus 18 or 20 years) all pass the rule.
- (b) Check it only in `prepare_add_child` and the form. Another path, such as a later edit screen, could then store a date the rule refuses.

### B-5. Birth date field without a new native module
- **(a) Recommended:** three number fields (Year, Month, Day) on one row, checked as a real date (no 31 February), shown back as a long date. No date-picker package, so the runtime fingerprint stays as it is and the update needs no new build.
- (b) Add a native date picker. This changes the fingerprint and needs new store builds.

### B-6. The Reset PIN button left for this story by DIP-S3.2 D-11
- **(a) Recommended:** on People, a child with Username and PIN gets a **Reset PIN** action (new 6-digit PIN with the eye toggle, then the existing `/api/auth/reset-pin` route). Family testing will need it the first time a child forgets a PIN. No database change.
- (b) Leave it for S5.5 or later.

## Reviewer changes (Dec 13, 2026)

- **R-1 Actor and household.** `create_child` takes its actor only from what `prepare_add_child` returned for the parent's token, and the household only from that actor's row. The route ignores any person or household id in the body; a route test sends both to prove it.
- **R-2 Race on the last place.** `create_child` re-runs the plan, place and username checks under the household row lock, so two parents adding at the same moment can't both take the last place or the same username. A pgTAP check takes the last place between prepare and create.
- **R-3 Reset PIN.** The existing route's checks stay (parent in the same household, child with username and PIN). A test on the People screen's logic proves a child or other adult never sees the action.

## Decisions (no question needed)

### D-1. Messages
- No place: the trigger's hint ("All 5 places are used" / "This plan is for one person").
- Username taken: "That username is already used in your household."
- Birth date: "Enter a birth date that isn't in the future and is less than 25 years ago."
- Not allowed: "Only a parent can add a child."
- Weak PIN, connection and not-configured messages as in S3.2.

### D-2. After saving
- Username and PIN: the form shows "Give {name} these to sign in" with the household code (parents can already read `households.login_code`) and the username, never the PIN, plus Done. This covers J4 step 2 and AC2.
- No app access: "{name} is added. You can run their budget." and Done (AC3).
Both go back to People, which shows the new child.

### D-3. Input rules, shared by the phone and the route (`packages/shared`)
- Name: trimmed, 1 to 60 characters (the column's CHECK).
- Birth date: `YYYY-MM-DD`, a real date.
- Sign-in type: `username_pin` or `none` (Email is refused until S5.1, per B-1).
- Username: S3.2's rule, trimmed and lower-cased, `^[a-z0-9_]{3,20}$`. Required for Username and PIN, refused otherwise.
- PIN: S3.2's rule, exactly 6 digits. Required for Username and PIN, refused otherwise. The PIN field has the eye toggle (Joseph's rule for password fields; the shared Input already has it).
- Body: JSON, at most 1 KB.

### D-4. No app access (AC3)
No Auth user is made, `auth_user_id` stays null, so the child cannot sign in by any route. The parent runs the child's budget through the existing rules (`parent_can_edit_child`: under 18, or never signed in).

### D-5. Tests
- pgTAP `s5_2_add_child`:
  - grants on both functions (`prepare_add_child` for authenticated only; `create_child` for service_role only);
  - refusals for a child, an other adult, a removed parent and a parent of another household;
  - the birth date rule at both edges, on insert and on update;
  - username taken (case-insensitive);
  - the 5-place limit and the Individual plan's limit;
  - AC1: person, role child and personal budget;
  - AC3: No app access has no Auth user and the parent can edit the budget;
  - AC4: the first account added to the new child's budget is the main spending account.
- Route tests (`lib/add-child.test.ts`, test doubles):
  - check order;
  - no Auth user is made when prepare refuses;
  - the cleanup deletes only the user made in this request;
  - the answer has no hidden address and no PIN;
  - the error mapping.
- Phone unit tests: form checks, the date fields, message mapping, places-used line, the Reset PIN call.
- Break checks for each refusal and the cleanup.
- Fingerprints checked unchanged.

### D-6. First dev check of a hidden child user (DIP-S3.2 D-10)
The first hosted check is the first child that a tester adds on dev after the batch merges. If hosted Auth refuses `.invalid`, the fallback in DIP-S3.2 D-10 applies and comes back as a Blocking Question.

## Not built here
- Email children and adult invites (S5.1, per B-1).
- Allowance, daily limit and a first goal (J4 steps 3–4; S7.2, S7.3, S6.8).
- Visibility switch (S5.3); remove, archive and hand-off (S5.5).
- Editing a child's name or birth date.
- A history row for person creation: S2.6 records role changes and removals, not creation, and no AC asks for it.

## Acceptance checks

| AC | Check |
|---|---|
| 1 | pgTAP: parent adds a child → person (child, active) and personal budget; route test 201 |
| 2 | pgTAP: `kid_sign_in_begin` finds the new child by household code and username (S3.2's sign-in path); route test: the Auth user is made with the PIN as password. A real sign-in on a phone after the batch reaches dev |
| 3 | pgTAP: No app access → `auth_user_id` null, parent edits the budget; no sign-in path exists |
| 4 | pgTAP: first account in the new child's budget → `is_main_spending` true |
| 5 | pgTAP: tomorrow and today minus 25 years minus 1 day refused; today and exactly 25 years ago allowed; same through prepare |
| Who may add | pgTAP: child, other adult, removed parent, other household → `not_allowed` |
