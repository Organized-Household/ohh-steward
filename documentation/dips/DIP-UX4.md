# DIP-UX4: Menu row with the screen title, menu panel between the banner line and the footer, initials avatar on Home

Story: UX4 (owner feedback, Dec 13). Small follow-up to UX1-UX3. No Backlog change.
Base: PR 34's branch `feat/s5.4-categories`, at Joseph's request ("Please add these to PR 34"). The UX4
commits go on top of 331b52f; PR 34 then carries S5.4 and UX4. The DIP is saved as
documentation/dips/DIP-UX4.md as UX4's first commit.

Owner's words (Dec 13): "the menu where it's at is still an eyesore, i don't know where to put it. The menu
as well, vertically, I don't think the top should upward pass the line under the powered by... and it
shouldn't downward pass the footer line." Then: "okay - option 3, below, with a title. Let's remove the
Signed in as.... instead, create a circle avatar with the first and last name initials inside the circle
avatar on the same line as the banner but on the right side...."

## What the code has today
- people rows have one name field, `display_name` (1 to 60 characters). There is no first or last name
  column; OC-1 adds the owner's first and last name at sign-up in S4.2, and that DIP decides how they are
  stored. `my_person()` returns display_name, role and is_owner for the signed-in person (S6.1).
- The Menu is a transparent modal over Home. Its panel is full height (it covers the banner and the footer)
  and pads itself with the phone's real top and bottom insets.
- Home's menu button sits alone under the hairline (UX3 D-2). Home's body shows "Signed in as <email>".

## Acceptance checks
- AC1: Under Home's hairline is one slim row: the menu button (44x44, "Open menu") at the left and the
  screen's title, "Home", beside it. Nothing else changes in the banner's first row except AC4.
- AC2: The open Menu panel's top edge is the hairline under "Powered by Steward". The banner above it is
  not covered and not dimmed. This holds when a long family name wraps to two lines.
- AC3: The panel's bottom edge is the footer's top line when the footer shows (non-production builds). In
  production (no footer) it stops at the bottom safe-area edge. The footer is not covered and not dimmed.
  The panel stays 75% wide from the left; its own content scrolls if the band is too short.
- AC4: Home no longer shows "Signed in as ..." (or "You're signed in."). At the right end of the banner's
  first row (same line as the emblem and family name) is a 40x40 circle with the person's initials.
- AC5: Initials: first character of the first word and first character of the last word of display_name,
  upper-cased ("Joseph Punzalan" -> "JP"; "Ana Maria Cruz" -> "AC"). One word gives one letter ("Ana" ->
  "A"). A whole emoji or accented letter counts as one character. Outer and repeated spaces are ignored.
- AC6: Until the person's row is read, or if reading fails, or the person has no household, no initials
  show. The 40x40 space at the right is kept either way, so the family name doesn't rewrap when the
  circle appears.
- AC7: Screen readers hear the circle as "Signed in as <display name>" (text, not a button). Tapping it does
  nothing for now.
- AC8: JS-only: fingerprint stays Android 522c6149..., iOS cbb8d83b..., so it ships by EAS Update.

## Decisions
- D-1 Menu row (FamilyBanner, row 2): `MenuButton` then the title in the body font, 17/24 semibold ink,
  `accessibilityRole="header"`, wrapping, never cut. Row padding 16 at the sides, 0 above and below, so the
  row is 44 high (the button's touch size). FamilyBanner takes a new `title` prop; Home passes "Home". S6.2
  will pass the budget's name instead. Screen readers meet: family name, avatar, menu button, "Home".
- D-2 Where the lines are: Home measures the hairline's bottom edge with `measureInWindow` on layout (and
  again when the banner's height changes, such as the name wrapping) and stores it in a small
  `MenuBoundsContext` provided by the root layout. The root layout measures the footer's top edge the same
  way (null when there is no footer). Pure helper `menuBand({ rootTop, windowHeight, lineY, footerTop,
  insets })` in lib/menu.ts returns `{ top, bottom }` for the panel inside the Menu screen: top = lineY -
  rootTop (falls back to the top safe inset if Home hasn't measured yet); bottom = (footerTop ??
  windowHeight - insets.bottom) - rootTop; never negative, and bottom is always below top. Using window
  coordinates for both lines and for the Menu screen's own top makes it right whether the modal covers the
  whole window (iOS) or only the area above the footer (Android).
- D-3 Menu panel: absolutely positioned at the band's top and bottom, left 0, 75% wide. Its top padding is
  14 and its bottom padding space.xl (no device insets any more, since the band already avoids the notch
  and the home bar). The dimmed layer covers only the same band, to the right of the panel. Taps anywhere
  outside the panel, banner and footer included, close the Menu as now. Slide, timing, rows and the
  "Steward" header with Close are unchanged.
- D-4 Avatar: new `components/InitialsAvatar.tsx`, 40x40 circle, initials in the body font 15/20 semibold.
  Colours match the Menu's circle so the person sees the same thing in both places: adults (parent,
  other_adult) `accent` fill with `dark` text; children `tint` fill with `dark` text (both pass 4.5:1).
  Home reads `loadMe(client)` on focus, alongside the household alias. New pure helper
  `initialsOf(name)` in lib/me.ts (AC5); the Menu keeps its single-letter `initialOf` for now.
- D-5 Fallback for one name: one letter, as in AC5. When S4.2 adds first and last name, it can pass both
  to `initialsOf` and the avatar follows with no change here.
- D-6 Home body: the "Signed in as" line and the `isHiddenChildEmail` use in home.tsx are removed. The
  body stays empty until S6.2 puts the budget there; the "+" button stays.
- D-7 No package, no app.json change, no native module.

## Tests
- me.test: initialsOf for two words, three words, one word, extra spaces, lowercase, an emoji, an accented
  letter, empty -> "?".
- menu.test: menuBand with a footer, without a footer (bottom safe area), with the Menu screen starting
  below the window top (Android case), with no hairline measured yet (top inset fallback), and a nonsense
  input (bottom never above top, nothing negative).
- New repo check (mobile): home.tsx has no "Signed in as"; FamilyBanner renders InitialsAvatar and a title.
- Break checks: band top ignoring the hairline, bottom ignoring the footer, initials taking the middle
  word, "Signed in as" back on Home; each must fail a test.
- `pnpm run ci`; fingerprint check for both platforms.

## Out of scope
Tapping the avatar (profile or switch person), avatar photos, a danger button variant (noted as a later
design-system item), the Menu's own circle, other screens' tops, the real logo.

## Owner checks after merge (by EAS Update, no reinstall)
Close and open the app twice. Home: family name with your initials in a circle at the right, a slim row
under the line with the three-line icon and "Home", no "Signed in as". Open the Menu: it starts at the
line under "Powered by Steward" and stops at the footer line; the banner and footer stay visible and
undimmed. Tap outside the panel to close it.
