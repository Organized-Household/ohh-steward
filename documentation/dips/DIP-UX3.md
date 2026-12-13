# DIP-UX3: Menu icon below the banner, environment label at the footer, Steward logo as the default emblem

Story: UX3 (owner feedback on build after PR 31, Dec 13). Small follow-up to UX1/UX2. No Backlog change.
Base: PR 32's branch `feat/ux2-family-nickname` (PR 32 is not merged yet). The UX3 PR targets dev and will
show PR 32's commits until PR 32 merges; after that its diff shrinks to UX3 only. If PR 32 merges first,
I merge dev into the UX3 branch (no rebase).

Owner's words (Dec 13): "I don't like the circle at the right of the family emblem. That shouldn't be a
circle, that should be the 3 lines that signifies the menu and it should be placed below the line. Please
remove the Preview Dev database. If it needs to remind me which db we are pointed to put it at the footer.
If the family emblem don't exist, default is the OHh-Steward logo."

## Acceptance checks
- AC1: The menu button has no circle or outline. It shows a visible three-line menu icon in ink, keeps a
  44x44 touch target and the spoken label "Open menu", and opens the Menu as today.
- AC2: On Home the menu button sits below the banner's hairline, at the left, not beside the emblem.
- AC3: No screen shows "Preview · dev database" (or any environment label) at the top.
- AC4: On non-production builds the label shows once, at the bottom of every screen, small and muted, above
  the phone's home bar. Production builds show nothing there (S1.3 AC3 unchanged).
- AC5: The banner emblem is the OHh Steward logo, not a letter. Households have no emblem yet, so every
  family sees the logo until a later emblem story adds one.
- AC6: JS-only: the runtime fingerprint stays Android 522c6149…, iOS cbb8d83b…, so the change reaches both
  installed builds by EAS Update with no new build.

## Decisions
- D-1 MenuButton (shared, native and web): `menuButtonSpec` drops `radius`, `border` and `borderWidth`;
  minHeight/minWidth stay 44. The three hand-drawn bars become Lucide's `Menu` icon (lucide-react-native /
  lucide-react 1.89.0, already in the build since UX1), size 24, stroke 2. `MENU_ICON_COLOR` changes from
  'onDark' (invisible on the light page) to 'ink'. Label stays "Open menu". The design screens (mobile
  /design, web /design) pick this up with no other change. The Menu panel does not use MenuButton and is
  unchanged.
- D-2 FamilyBanner: row 1 = emblem, alias and "Powered by Steward", with the hairline under it (same size
  as UX1). Row 2, below the hairline = the menu button at the left (page padding 16, 4 above and below).
  Screen readers meet the family name first, then the menu button.
- D-3 Environment footer: `<EnvironmentLabel>` is removed from the tops of sign-in, forgot-password,
  index (not-configured screen), home and settings. A new `EnvironmentFooter` is drawn once in
  `app/_layout.tsx`, under the Stack, inside AuthProvider, using `config.label`. When the label is null
  (production) it draws nothing and nothing else changes. When it shows: centred 12px muted text on the
  page colour, a hairline above, padding 4 above and the bottom safe-area inset + 4 below. While it shows,
  the screens above get a bottom inset of 0 (SafeAreaInsetsContext), so Home's "+" button doesn't add the
  home-bar space twice. A small pure helper (`footerLayout(label, insets)`) holds that rule so it is
  unit-tested. The footer stays visible under the Menu panel (the panel covers the screen, not the footer).
- D-4 Default emblem: new file `apps/mobile/assets/steward-logo.png` (the slot for the owner's logo). Until
  he sends it, it holds a placeholder I generate: a 192x192 Evergreen dark square with "OHh" in Fraunces
  SemiBold, white, centred (the same look as today's emblem square, with "OHh" in place of a letter). The
  banner shows it at 48x48, rounded 10, `resizeMode="contain"`, hidden from screen readers. When his logo
  arrives, replacing that one file is the whole change and it ships by EAS Update.
  `emblemLetter` and `BannerContent.emblemLetter` are removed with their tests; `bannerContent` keeps the
  title and "Powered by" rules from UX1/UX2. The logo shows while the name loads too.
- D-5 No app.json change, no new package, no native module. Images loaded with require() are bundled into
  EAS Updates. I check the fingerprint locally before opening the PR (AC6).

## Tests
- specs.test: menuButton still 44x44 and now has no border or radius; MENU_ICON_COLOR is 'ink'.
- web design page.test: aria-label "Open menu", min 2.75rem, no border-radius and an svg icon in the button.
- banner.test: no emblemLetter; titles and "Powered by" unchanged; UX2 nickname case kept.
- New environment-footer test: `footerLayout` hides with a null label and leaves insets; with a label it
  takes the bottom inset and gives the screens 0.
- New repo check (mobile): no file in apps/mobile/app imports EnvironmentLabel except `_layout.tsx`; the
  banner references `assets/steward-logo.png`, and the file exists.
- Break checks: put the border back, colour back to onDark, EnvironmentLabel back on Home, footer shown with
  a null label; each must fail a test.
- `pnpm run ci`. No database change, so no pgTAP run is needed beyond CI.

## Out of scope
Household emblem upload, the real logo, Settings layout, a Menu-panel change, any other screen's top.

## Owner checks after merge (by EAS Update, no reinstall)
Close and open the app twice: Home shows the logo square, the family name, a three-line icon under the line
at the left, and "Preview · dev database" at the very bottom only.
