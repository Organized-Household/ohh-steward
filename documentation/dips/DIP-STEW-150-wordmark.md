# DIP-STEW-150 follow-up: Steward wordmark on Sign in and splash

Owner, Dec 14 (via the coordinator): the logo on Sign in should be Steward, not OHh. "Powered by:",
then the big Steward wordmark (the icon with STEWARD under it) on a square in the colour pair's dark
colour, like his reference image. "only on the splash and login screen ... i don't want to change
anything after login." Builds on DIP-STEW-150 D-2, D-3 and D-6.

## Decisions

- **W-1. Assets.** Each pair's `steward-logo-reversed.png` from the brand pack (cream house, bars in
  the pair's accent), cropped to its visible artwork, becomes `assets/brand/<pair>-wordmark.png`.
  The bar colours in the brand pack equal each pair's `accent` token (checked: #D9B65C, #F2937A,
  #F4B793, #F2B544, #8FE3C0), and the squares in his image are each pair's `dark` token.
- **W-2. The square.** `PoweredByBlock` keeps "Powered by:" and shows a rounded square
  (radius `radii.large`) filled with the pair's `dark` colour from the theme, with the wordmark
  inside it. The square is 220 wide at most (screen width less 48 on small phones): FlockPulse's
  logo is 280 wide but short; a 280 square would push the Sign in form below the fold. Easy to
  change in one constant. Screen readers hear "OHh Steward".
- **W-3. Which screens.** Everything that uses `PoweredByBlock`: Sign in, Forgot password, Two-step
  and the lock screen. It follows the pair on screen as before (D-6): before sign-in, the last
  pair this phone showed; Evergreen when none.
- **W-4. Splash.** `assets/splash-logo.png` becomes the Evergreen wordmark on #173F33 (the
  background is still drawn by the splash config). The native splash can't follow a person's pair,
  so it stays Evergreen. This is a native change: new phone builds after merge (owner's standing
  words on builds apply).
- **W-5. Not changed.** The OHh logo files stay in the app (nothing after sign-in uses them now,
  but removing them is out of scope). The Home banner emblem, the app icon and everything after
  sign-in are unchanged.

## Tests

`lib/brand.test.ts`: wordmark files for all five pairs, bundled in `brand-images.ts`, showing their
whole artwork; the block uses the wordmark, the theme's dark colour and a square; the splash is the
Evergreen wordmark. The emblem and icon tests stay as they are.

## Phone taps (after the new builds)

1. Open the app: the splash shows the Steward wordmark on dark green.
2. Sign in screen: "Powered by:" then the dark square with the Steward wordmark.
3. Sign in as someone with another pair, sign out: the square takes that pair's colours.
4. Inside the app nothing looks different.
