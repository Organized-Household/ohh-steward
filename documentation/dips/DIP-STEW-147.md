# DIP — STEW-147: Back moves to a footer, with a left-arrow icon and the word Back

| Field | Value |
|---|---|
| Story | STEW-147, filed by the coordinator on Dec 14, 2026 from the owner's words (18:37 UTC): "the < button can we put it at the footer?  instead of just <, make it < Back or something better?  do we have an actualy 2D left arrow graphic or character?" |
| DIP ID | DIP-STEW-147 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. Two look choices (B-1, B-2) and one behaviour choice (B-3), each with a default. |
| Sources | mobile `app/(app)/_layout.tsx` (ShellFrame), `components/FamilyBanner.tsx` (row 2 and its fade), `components/ShellPage.tsx`, `components/TopRow.tsx`, `app/forgot-password.tsx`, `app/_layout.tsx` (environment footer and the screens' safe-area insets), `components/AddSpendingButton.tsx`; shared `ui/components.native.tsx` and `components.web.tsx` (`Screen`), `ui/types.ts` (`ScreenProps`); DIP-UX6, DIP-UX8 |

## Where Back is today
- Signed-in pages: row 2 of the banner draws a `ChevronLeft` right after the menu button when the page gives `back` to `ShellPage`. Pages with Back: account, accounts, add-spending, allowance, approvals, ask-to-buy, categories, delete-account, design, goals, household, import, people, settings (Preferences), transactions, two-step-setup. Home (My budget) has none.
- Signed out: Reset your password (`forgot-password`) draws its own `ChevronLeft` in `TopRow`, falling back to Sign in.
- The Menu closes with its own close control, not Back. It is unchanged.

## Scope
- JavaScript only. The arrow comes from `lucide-react-native`, already in the app (with `react-native-svg`), so no new native module. **Fingerprint expected unchanged** on both platforms (checked before the PR); the merge ships as an over-the-air update, no new phone builds.
- No database, server or web-app change. The shared `Screen` gets one optional prop (D-3), with the same meaning on web so the two stay alike; the web app does not use it.

## Decisions
- **D-1. One Back footer component.** New `components/BackFooter.tsx`: a full-width bar with a hairline on top and the same 80% background fill as row 2 (`TITLE_ROW_FILL_OPACITY`), so text scrolling under it fades rather than shows through. Inside, one `Pressable` row at least 48 points tall: the arrow icon (24 pt, ink colour) and the word **Back** in the body font, 17 pt, medium weight. The whole row is the tap target. `accessibilityRole="button"`, `accessibilityLabel="Back"`, so screen readers read "Back, button". Under the row, the bar adds the phone's bottom safe-area inset, so it sits above the home bar / gesture area. While the environment footer shows (dev and preview builds) the screens already get a bottom inset of 0, because that footer takes the home-bar space (DIP-UX3 D-3), so the two never double up.
- **D-2. Signed-in pages: drawn by the shell, floating.** `FamilyBanner` already owns Back (its `onBack`) and the fade between pages (`useTitleFade`). It now draws `BackFooter` over the bottom of the page area, the way row 2 floats over the top (DIP-UX6), and fades it with the same `hasBack` value, so it comes and goes with the title as pages change. It stays still while the page scrolls and while pages slide, because it lives in the shell, outside the navigator. Row 2 loses the chevron; the title then sits right after the menu button.
- **D-3. No content hidden under it.** The footer measures its height (`onLayout`) and passes it to pages the way the top row does: a `ShellBottomInsetContext` next to `ShellInsetContext`, read by `ShellPage`, which passes it to `Screen` as a new optional `contentBottomInset` (extra bottom padding in the scrolling content). So the last field or button on a long form scrolls clear of the footer. With no Back the inset is 0.
- **D-4. Same destination.** It calls the same `goBack(router, back)` the chevron called: the previous page if there is one, otherwise the page's fallback. Android's hardware back and the iPhone's edge swipe are unchanged.
- **D-5. Home.** No Back, so no footer and no bottom inset. Its "+" button stays where it is.
- **D-6. Reset your password.** It also has a way back today, so it gets the same `BackFooter` at the bottom of its screen, with the same fallback (Sign in). `TopRow` keeps the title and loses its chevron. This screen has no banner, so the footer is placed by the screen itself; its content gets the same bottom space.
- **D-7. The Menu.** The Menu panel opens over everything between the banner line and the environment footer (DIP-UX4 D-2), so while it is open its backdrop covers the Back footer, as it covers the page. No change to the Menu's bounds.

## Clashes with existing bottom buttons
- **None.** The only control fixed to the bottom of a screen today is My budget's "+" (Add spending) button, and My budget has no Back, so no footer.
- Every other page's buttons (Save, Send, Turn on, Delete account, Import and so on) are inside the scrolling content, not fixed. D-3's bottom space keeps the last one reachable above the footer.
- The keyboard is the one overlap (B-3).

## Choices for the reviewer
- **B-1. Arrow style.** (a) `ArrowLeft`, a straight arrow with a shaft, which is the "actual 2D left arrow" the owner asked about. (b) `ChevronLeft`, the "<" shape drawn as an icon. **Default: (a).**
- **B-2. Placement in the bar.** (a) Left-aligned, where Back sits on both iPhone and Android and where the arrow points. (b) Centred. **Default: (a)**, with the whole bar's width still tappable.
- **B-3. While the keyboard is up.** On Android the screen shrinks for the keyboard, so the footer would sit on top of the keyboard and take space from the field being typed in; on iPhone it would sit behind the keyboard. (a) Hide the footer while the keyboard shows and bring it back when it closes; the bottom space shrinks with it. (b) Leave it showing. **Default: (a).** Back is still one tap away once the keyboard closes, and Android's hardware back and the iPhone's swipe still work.

## Tests
- Unit tests (Vitest) for the pure parts: the footer's text and label (`BACK_TEXT`), which pages get a footer (all with `back`, never Home), the bottom inset (bar height when shown, 0 when not), and the keyboard rule.
- Existing tests that check row 2's contents and the shell's Back are updated to look for Back in the footer instead.
- Local checks: mobile typecheck, Vitest, ESLint, `pnpm test:repo`; CI runs checks, db-scripts and db-tests.

## Phone taps for the owner
1. Open any page from the Menu (for example Preferences). The bottom of the screen shows a bar with an arrow and the word **Back**, above the home bar. Row 2 shows the menu button and the title, with no "<".
2. Scroll a long page (Preferences): the Back bar stays put, and the last button scrolls clear of it.
3. Tap **Back**: you land where the old "<" took you.
4. On My budget there is no Back bar, and the "+" button is where it was.
5. Tap into a field on Add spending: the Back bar hides while the keyboard is up and comes back when it closes.
6. Signed out, open Sign in → Forgot password: the same Back bar at the bottom takes you back to Sign in.
7. With VoiceOver or TalkBack on, the bar reads "Back, button".
