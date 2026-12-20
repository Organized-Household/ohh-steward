# DIP-STEW-174: Reuse a deleted member's username; edit a child's birth month and year

| | |
|---|---|
| Story | STEW-174 (owner's bug report, Dec 18, 2026) |
| Risk | Children's data and who may manage a child. DIP needed. |
| Readiness | Approved Dec 20, 2026 by the reviewer: B-1 (a), B-2 (a), B-3 (a). Reviewer note on D-7: if the name saves and the month does not, show the month error clearly and keep the boxes as typed. |

## Business intent

1. When a removed member is deleted for good, their username can be used again.
2. A parent can correct a child's details after adding or restoring them, not only the name.

## Part A: the username after Delete for good

What the code does today:

- Add child and Add adult refuse `username_taken` only when a row in `public.people` of the same
  household has that username (`lower(username)`). No other table keeps usernames.
- `public.delete_removed_person` deletes the person row itself (budget and rows go by cascade);
  the route then deletes the hidden Auth user, whose email is random, not the username.
- The phone says "<name> is deleted" only when the route answered 204 or `sign_in_not_deleted`,
  and in both cases the row is already gone.

So by the code, Delete for good frees the username, and I could not find the cause by reading.
Vercel keeps no logs from Dec 18, and dev data is not read by hand.

- **D-1** Add a pgTAP test of the exact flow: add a child with a username, remove, restore,
  remove, delete for good, add a new child with the same username (must pass). If it passes in CI,
  the dev household still holds a person with that username. Then the owner can look under
  Removed on People and say which username he typed, and I look again.
- **D-2** If the test fails, fix the cause in the same PR.

## Part B: edit a child's birth month and year

Today a parent can change a person's name (`rename_person`, STEW-155) and reset a child's PIN.
Usernames never change (owner, Dec 15). The birth month and year can't be changed after Add child.

- **D-3** New `public.change_child_birth_month(p_person uuid, p_year int, p_month int)`, security
  definer, empty search_path, `authenticated` only. The same month rule as Add child
  (`private.child_birth_month`: a real month, not after this month, not more than 25 years back,
  else `birth_date_out_of_range`).
- **D-4 Who.** An active parent of the household, for an active child of the household, while
  `private.parent_can_edit_child(child)` is true: under 18, or 18+ and never signed in. That is
  the same rule that lets a parent edit the child's budget. Anyone else, or a child who is 18+ and
  has signed in: `not_allowed` (42501). So a parent can never make a grown, signed-in child a
  minor again to get back control of their budget.
- **D-5 Effects.** Whether the child is under 18 follows from the new month at once (it is always
  worked out, never stored): daily limits, purchase requests and parent editing follow. An old
  daily limit stays stored and simply stops applying for an adult, as today when a child turns 18.
- **D-6 History.** A new audit kind `birth_month_changed` records that it changed and who changed
  it, with no month or year in it (same as `name_changed`). No PII in History.
- **D-7 Phone.** People > a child > Edit: the panel that today has Name also shows the birth month
  and year pickers from Add child, filled with nothing (the app can't read birth months; only
  is_minor). The parent picks a month only when they want to change it; Save sends the name, then
  the month if one was picked.

## Choices for the reviewer

- **B-1 Who may change it.**
  - (a) Any active parent, while `parent_can_edit_child`. **Pick.** Same as budget editing.
  - (b) The owner only.
- **B-2 The child themselves.**
  - (a) No. **Pick.** A child could otherwise make themselves 18 to leave daily limits.
  - (b) Yes, only to correct it while under 18.
- **B-3 Show the current month in the form.**
  - (a) No: parents only see whether a child is under 18 today, as now. **Pick.** Keeps the
    privacy rule ("no PII", month and year only where needed).
  - (b) Add a parents-only read of the month so the form can show it.

## Tests

- pgTAP `stew174_child_details`: Part A flow; D-3 range refusals; D-4 who (parent for a minor,
  parent for an 18+ child who never signed in, not for an 18+ child who has, not the child, not an
  other adult, not another household); D-5 is_minor follows the new month; D-6 history row has no
  month; grants and security definer.
- Phone unit tests for the form and its messages. `database.types.ts` updated.

## Build notes

1. The new history kind is its own migration (`20261220010000_birth_month_changed_kind.sql`), as
   for `name_changed`, because an enum value must be committed before a function uses it.
2. The phone shows the Month and Year boxes on every child's row for a parent; the database
   refuses a grown child who has signed in, and the phone says so in plain words. The phone can't
   tell that case apart without reading `first_signed_in_at`, which parents don't read today.
3. D-7 with the reviewer's note: Save checks the boxes first (both empty, or a real month), then
   saves the name, then the month. If the month is refused, the panel stays open with the boxes as
   typed and the error shows under them, starting "Name saved."
