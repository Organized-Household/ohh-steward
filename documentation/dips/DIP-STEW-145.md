# DIP — STEW-145: tapping the banner avatar opens a profile card; Settings becomes Preferences

| Field | Value |
|---|---|
| Story | STEW-145, filed by the coordinator from the owner's messages of Dec 14, 2026: 17:30 UTC "the avatar when you tap it should show a personal profile card, which shows a bigger circle and initial(s) of the user, under the circle is the role, Account Owner, Parent, Member of the family. Then 2 or 3 spaces below is Signout (right justified) and Preference (Settings) (left justified)."; 17:31 UTC "please remove settings and login from the menu"; 17:32 UTC "Everything i see in settings now should show in Preferences." |
| DIP ID | DIP-STEW-145 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. Role labels in D-3 need your confirmation (B-1); two small choices (B-2, B-3) with defaults. |
| Sources | mobile `components/FamilyBanner.tsx`, `components/InitialsAvatar.tsx`, `app/menu.tsx`, `lib/menu.ts` (`MENU_TEXT`, `roleLine`), `lib/me.ts` (`initialsOf`), `app/(app)/settings.tsx`; DIP-UX4 D-4 (avatar), DIP-S6.1 (menu) |

## Scope
- Tapping the banner's initials circle opens a small profile card. The card shows a larger circle with the person's initials, the role under it, and two or three lines below that, **Preferences** on the left and **Sign out** on the right.
- The side menu drops its Sign out and Settings links (its bottom row). Both now live on the card. Same PR, so there is always a way to sign out.
- The Settings screen is renamed **Preferences** (its title, and the card's link). Everything on it stays, by role, exactly as today. Its route stays `/settings`, so the Back links from Delete account, Two-step set-up and Design sample keep working.
- JavaScript only, using React Native's own `Modal`; no new native module.

## Decisions
- **D-1. The avatar becomes a button.** `InitialsAvatar` takes an optional `onPress`. With it, the circle is a `Pressable` with `accessibilityRole="button"`, label "Profile, signed in as <name>", and the same 40 by 40 size and 44 touch area (hit slop). With no person yet, it stays an empty space and opens nothing.
- **D-2. The card.** `components/ProfileCard.tsx`: a React Native `Modal` (transparent, fade) over a dimmed backdrop. Tapping the backdrop, or Android Back, closes it. The card is a rounded panel in the page's card colour, sitting just under the banner's top row at the right, 280 points wide at most. Inside:
  - a circle of 72 points with the initials (`initialsOf`, same colours as the banner circle: gold for adults, light green for children);
  - under it, the role line (D-3), centred;
  - a gap of about two to three lines (32 points);
  - one row: **Preferences** at the left and **Sign out** at the right, each a text button with a 44 point touch area.
- **D-3. Role words.** "Account Owner" for the owner (whatever their role: the owner is always a parent). "Parent" for any other parent. "Member of the family" for everyone else: an other adult, a child under 18 and an adult child. On an **Individual** plan the owner shows "Account Owner" too (there is no one else).
- **D-4. Preferences.** Opens `/settings` and closes the card. The screen's title, and its loading title, read "Preferences". The two in-app hints that say "in Settings" (two-step turned off for you; turning someone else's two-step off) now say "in Preferences". The phone's own Settings app is still called Settings in the notification hint, because that is the phone's.
- **D-5. Sign out.** The same call the menu used (`auth.signOut({ scope: 'local' })`), with the button shown busy while it runs. The app's existing signed-out redirect then shows Sign in, as today.
- **D-6. Menu.** The bottom row (Sign out · Settings) and its sign-out code go; `MENU_TEXT.settings` and `MENU_TEXT.signOut` go. The rest of the menu is unchanged, including its header with the person's name and role.

## For the reviewer
- **B-1. Role words (please confirm).** As D-3: Owner "Account Owner", other parents "Parent", everyone else "Member of the family", Individual owner "Account Owner". The open ones are the other adult and the adult child, which I put under "Member of the family" because the owner named only three labels.
- **B-2. Name on the card.** The owner listed only the circle and the role. Default: no name line (the menu header already shows the name). Alternative: the person's name between the circle and the role.
- **B-3. Menu header role line.** The menu header still says "Parent · account owner", "Other adult" or "Child". Default: leave it (not asked). Alternative: use the card's words there too, so both say the same.

## Tests
- `lib/profile-card.test.ts`: `profileRole(me)` gives the D-3 words for owner, second parent, other adult, child, adult child, and an Individual owner; `PROFILE_TEXT` has Preferences and Sign out; source checks that `ProfileCard` uses `Modal`, closes on the backdrop and on request, puts Preferences before Sign out in one row with `justifyContent: 'space-between'`, and signs out with `scope: 'local'`.
- `lib/menu.test.ts`: `MENU_TEXT` has no `settings` or `signOut`, and `app/menu.tsx` no longer has `signOut(` or `'/settings'`.
- Banner source check: `FamilyBanner` passes `onPress` to `InitialsAvatar` and renders `ProfileCard`; `InitialsAvatar` is a button only with `onPress`.
- Settings source check: the title is "Preferences" in both places; the "in Settings" hints say "in Preferences".

## Fingerprint
`Modal` is part of React Native itself, so nothing native changes. Expected unchanged, so an update over the air. I'll confirm before the PR.

## Phone taps (after the update reaches the phone)
- Tap your initials at the top right: a card shows a bigger circle with your initials and your role; Preferences at the left, Sign out at the right.
- Tap Preferences: the Preferences screen opens with everything Settings had.
- Tap outside the card: it closes.
- Open the menu: no Sign out or Settings at the bottom.
- Tap your initials, then Sign out: the Sign in screen shows.
- Sign in as a child: the card says "Member of the family", with the child's light green circle.
