# DIP — S1.4 Design tokens and base components from the approved mockups

| Field | Value |
|---|---|
| Story | S1.4 (Epic E1 Foundation and design system), Backlog Rev 2 |
| DIP ID | DIP-S1.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Ready for review. Execution Readiness Validator: PASS (DIP-S1.4_VALIDATION.md). No open Blocking Questions; the owner's Dec 12 design choice is recorded as D-1. Replaces the Dec 12 03:18 UTC draft that was on hold for the mockup revisit. |
| Sources | BACKLOG.md S1.4; PIB Rev 3 O6, C11, D1; PSDD Rev 3 FC-31, E1; ATD Rev 2 §1.2 C4, §7, NFR-8, DD-11; DVP Rev 2 §2 row 3, TC-1.4-1 to TC-1.4-4, VC-1 to VC-9; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DESIGN_DIRECTION.md (Dec 12, from the owner's choice); revised mockups "OHh Steward mockups" (claude.ai design canvas, pages "Screens (Evergreen)" and "Evergreen and colour pairs": `Main`, `SignIn`, `WebHome`); DIP-S3.1 (merged into `dev` at `0fea735`) |

## Blocking Questions / Decisions Required

None open. The decisions below are recorded so the reviewer can strike any of them before approval.

### Decisions recorded

- **D-1. Owner override of AC1 and FC-31.** AC1 and TC-1.4-1 still list the September palette (Plus Jakarta Sans, #101828, #5B4CF0 and so on), and the Backlog's "Do NOT implement" bans colours or fonts beyond FC-31. On Dec 12 the owner revisited the mockups and chose the new look: "I'm good with the mockup now, I choose evergreen and the other color pairs." DESIGN_DIRECTION.md records that choice. This DIP builds DESIGN_DIRECTION.md's tokens (Fraunces and Inter; Evergreen colours) and reads AC1 and TC-1.4-1 as "the tokens hold exactly the DESIGN_DIRECTION.md values". The FC-31 text in the PSDD and Backlog is now out of date; correcting those documents is the reviewer's or Atlas's call and is not part of this pull request.
- **D-2. All five colour pairs as data; Evergreen is the default.** DESIGN_DIRECTION.md says S1.4 builds Evergreen and keeps every colour behind a token, and also asks for a contrast test that runs every pair so the Preferences picker story inherits it. The reviewer's note: "S1.4 only has to make the tokens swappable by pair; don't build the picker." So `tokens.ts` holds the five pairs' values exactly from DESIGN_DIRECTION.md, the contrast test runs all five, and the app uses Evergreen. There is no picker, no saved choice and no screen that changes the pair.
- **D-3. Which components.** The ACs name headings, cards, buttons and inputs. The Backlog's core change also lists menu, badge and banner, and the Main mockup's dark header block is used on most screens. This story builds Text, Card, HeaderBlock, Button, Input, MenuButton, Badge, Banner and Screen (ready, loading, empty and error states). The menu itself (what opens when the button is pressed) is a screen story's work; MenuButton is only the 44 × 44 button.
- **D-4. Inputs sit on cards.** `inputBorder` (#8C917F) measures 3.19 to 3.24:1 on every pair's `card` but only 2.90 to 2.96:1 on `bg`, below the 3:1 WCAG needs for a field's edge. Inputs therefore always use `card` as their field background (as the mockups do), and the boundary contrast test checks `inputBorder` on `card`.
- **D-5. DESIGN_DIRECTION.md wins where the mockups differ.** Buttons are pills (radius 26) at least 52 tall, not the mockup's 56 with radius 16; inputs are radius 16 and at least 50 tall, not radius 12. Shades drawn in the mockups that are not tokens (#ECE5D6 segmented control and PIN boxes, #7FD1A8 on-pace dot, #6E4F0F, #8A6516) are not added; the story that first shows a segmented control or PIN boxes uses `tint` or `hair`, or raises a Blocking Question.
- **D-6. Fonts.** Web: `@fontsource-variable/fraunces` (optical size axis on, as DESIGN_DIRECTION.md asks) and `@fontsource-variable/inter`, bundled from npm. Phone: `@expo-google-fonts/fraunces` and `@expo-google-fonts/inter` static files for the five weights the type scale uses. The phone's Fraunces has no optical size axis, so large phone headings are very slightly heavier in detail than on the web. No font is fetched from a font service at build or run time.
- **D-7. When the phone side of AC2 and AC4 is checked.** The DVP checks AC2 and AC4 "E2E on preview build". A phone development build needs the EAS values the owner has not entered yet (the Expo project exists as of Dec 12). As in DIP-S3.1 D-11, this pull request merges on the unit checks, the web check and the bundled phone export, and the phone check (sample screen on a development build at normal and the largest system text size, screenshots) runs as soon as the first development build exists. It is recorded on the S1.4 task; any fault found becomes a fix pull request.
- **D-8. The S3.1 screens are restyled by S3.2.** DIP-S3.1 §10 said "S1.4 restyles the screens". S3.2 rebuilds the same sign-in screen for username and PIN, so restyling sign-in, forgot password and reset password happens there with the new components, not here. This pull request only adds a "Design sample" link to the phone sign-in screen in development and preview builds.
- **D-9. DESIGN_DIRECTION.md is committed.** It is copied to `documentation/design/DESIGN_DIRECTION.md` so the repository holds the source of the tokens, and a repo check compares `tokens.ts` with its colour table. A later change to the look edits both, and the check keeps them in step.
- **D-10. Web components carry no client state.** The web components use no hooks, so they render in server components. A screen that passes `onPress` or `onChangeText` makes its own page a client component; that is the screen story's choice.

## 1. Overview

**Business intent.** The family should find the app and web site clean, calm and the same everywhere, so it feels like one product and is easy for children to use (Backlog S1.4; PIB O6, C11, D1). Building the visual system once means every screen story only composes it.

**What this story delivers.**
- `@ohh/shared` tokens: five colour pairs and the shared colours from DESIGN_DIRECTION.md, fonts, type scale, spacing, radii and sizes, with a WCAG contrast table that is tested for every pair.
- Base components with one props interface and two entry points (DD-11): `@ohh/shared/ui` resolves to DOM components on the web and React Native components on the phone.
- Bundled fonts on web and phone.
- A sample page on the web (`/design`) and a sample screen on the phone (`/design`, development and preview builds only), with invented content laid out like the Main and SignIn mockups.

**Out of this story:** real screens and data; restyling the S3.1 screens (D-8); the Preferences colour picker and saving a pair (D-2); dark mode (Day 2); the menu's contents; icons beyond the menu button's three bars.

**Trust boundary.** None crossed: static UI code with no input from users, the network or the database. The Input component holds a field but submits nothing.

## 2. Technical Specification

**Dependencies (pinned exactly).** All published before pnpm's minimum release age; `pnpm-workspace.yaml` is not changed (no release-age exclusions).

| Package | Version | Where |
|---|---|---|
| `@fontsource-variable/fraunces` | 5.3.1 | `apps/web` |
| `@fontsource-variable/inter` | 5.3.1 | `apps/web` |
| `@types/react-dom` | 19.3.0 | `apps/web` dev (server render test) |
| `expo-font` | 58.0.12 (SDK 58.1.2 lists `~58.0.12`) | `apps/mobile` |
| `@expo-google-fonts/fraunces` | 0.4.2 | `apps/mobile` |
| `@expo-google-fonts/inter` | 0.4.3 | `apps/mobile` |
| `react` 19.3.0, `react-native` 0.88.2, `@types/react` 19.3.3 | as in the apps | `packages/shared` dev; `peerDependencies` `react ^19.3.0` and `react-native ^0.88.2` (optional) |

If any cannot be installed, stop and report it as a Blocking Question; do not substitute.

**Tokens (`packages/shared/src/tokens.ts`, exported from the package index).**

```
COLOR_PAIR_NAMES: evergreen, harbour, plum, lagoon, midnight; DEFAULT_COLOR_PAIR evergreen
pair tokens (14): dark, line, track, soft, accent, accentTint, accentInk, mid, tint, bg, card, hair, ink, muted
  values: exactly DESIGN_DIRECTION.md's colour table, all five pairs (Evergreen accentInk #7A5A12)
shared: good #1F6B4C, warn #A8492A, inputBorder #8C917F; onDark = the pair's bg
themeColors(pair) -> all 18 tokens; cssVariableName(token) -> --ohh-<kebab-token>;
cssVariables(pair) -> { '--ohh-dark': '#173F33', ... }; cssColors -> { dark: 'var(--ohh-dark)', ... }
fonts: display Fraunces 500/600, web stack 'Fraunces Variable', Fraunces, Georgia, serif
       body Inter 400/500/600, web stack 'Inter Variable', Inter, system-ui, sans-serif
nativeFontFamilies: Fraunces_500Medium, Fraunces_600SemiBold, Inter_400Regular, Inter_500Medium, Inter_600SemiBold
type scale (font, size / line height, weight, default tone):
  hero display 54/57 500 ink (letter-spacing -1)   title display 34/37 600 ink
  section display 20/25 600 ink                     appBar display 19/24 600 ink
  lead body 16/22 600 mid                           body body 16/24 400 ink
  bodySmall body 15/22 400 muted                    label body 14/20 600 mid
  small body 13/18 400 muted                        button body 17/22 600 onDark
  web only: webHero display 60/63 600 ink; webSection display 40/46 600 ink; webLead body 20/30 400 muted
space: xxs 4, xs 8, s 10, m 12, l 16, page 20, xl 24, xxl 32
radii: header 28 (bottom corners), large 20, card 16, input 16, chip 18, button 26
sizes: minTouch 44, button 52, input 50, chip 36, webBase 16
```

**Contrast table (`packages/shared/src/contrast.ts`).** `contrastRatio(fg, bg)` per WCAG 2.2 relative luminance; `TEXT_MINIMUM` 4.5, `BOUNDARY_MINIMUM` 3. `TEXT_PAIRS`: onDark/dark, soft/dark, dark/accent, accentInk/card, accentInk/accentTint, ink/accentTint, muted/card, muted/bg, ink/card, ink/bg, dark/onDark, dark/tint, dark/card, mid/card, mid/bg, good/card, warn/card, warn/bg, muted/hair. `BOUNDARY_PAIRS`: inputBorder/card. `contrastResults()` runs every pair through both lists. Measured Dec 12: the lowest text pair is Evergreen muted on hair (disabled button text) at 4.80:1, then Harbour accentInk on accentTint at 4.90:1; inputBorder on card is 3.19 to 3.24:1.

**Platform-neutral specs (`packages/shared/src/ui/specs.ts`).** Each component's look is a spec of token names (`BoxSpec`: background, border, borderWidth, radius, radiusBottomOnly, padding, paddingHorizontal, paddingVertical, minHeight, minWidth, gap; `TextSpec`: variant, tone). Specs never hold a colour value or a fixed `height`.

| Spec | Values |
|---|---|
| screen | bg, padding 20, gap 16 |
| card | card, hair border 1, radius 16, padding 16, gap 12 |
| header block | dark, radius 28 on the bottom corners, padding 20, gap 12 |
| button primary / accent / secondary / disabled | dark with onDark text / accent with dark text / card with inputBorder border and ink text / hair with muted text; all minHeight 52, minWidth 44, radius 26, padding 24 × 10, `button` type |
| input | label `label` mid; field card, inputBorder 1, radius 16, minHeight 50, minWidth 44, padding 14 × 10; text `body` ink; error `small` warn |
| menu button | 44 × 44 minimum, radius 22, line border; bars drawn in onDark |
| badge neutral / accent / onDark | tint with dark / accentTint with accentInk / onDark with dark; radius 18; `label` text; not a tap target |
| banner notice / error | accentTint, title `lead` ink, body `small` accentInk / card with warn border, title `lead` warn, body `small` ink |
| screen state text | loading and empty `bodySmall` muted ("Loading…"); error `body` warn |

`componentTextPairs()` lists every text-on-background pair the specs use, so the contrast test can prove each is in `TEXT_PAIRS`.

**Style factories.** `ui/style-native.ts`: `nativeBox(spec, colors)` and `nativeText(spec, colors)`; text uses the bundled family name for the variant's weight (no `fontWeight`, which would not match a static font file) and throws if a weight is not bundled. `ui/style-web.ts`: `webBox(spec)` and `webText(spec)`; colours are `var(--ohh-…)`, min sizes and font sizes in `rem` (base 16), line heights unitless, `margin: 0` on text.

**Components (`packages/shared/src/ui/`).** One props interface per component in `types.ts`; `components.web.tsx` (DOM) and `components.native.tsx` (React Native) implement them.

| Component | Props | Web | Phone |
|---|---|---|---|
| `Text` | `variant?`, `tone?`, `level?` (1 to 3), `children` | `h1` to `h3` with `level`, else `p` | `Text`, `accessibilityRole="header"` with `level` |
| `Card` | `children` | `section` | `View` |
| `HeaderBlock` | `children` | `header` | `View` |
| `Button` | `label`, `variant?`, `onPress?`, `disabled?` | `button type="button"`, `disabled` | `Pressable`, role button, `accessibilityState.disabled` |
| `Input` | `id`, `label`, `type?` (text, email, password), `value?`, `defaultValue?`, `onChangeText?`, `error?` | `label for` + `input`; error has `role="alert"`, linked by `aria-describedby`; `aria-invalid` | label `Text` + `TextInput` with `accessibilityLabel`; password uses `secureTextEntry`; error announced with a live region |
| `MenuButton` | `label?` (default "Open menu"), `onPress?` | `button` with `aria-label`, three `span` bars | `Pressable` with `accessibilityLabel`, three `View` bars |
| `Badge` | `label`, `tone?` | `span` | `View` + `Text` |
| `Banner` | `title`, `message?`, `tone?` | `div` with `role="status"` (notice) or `role="alert"` (error) | `View` with a polite or assertive live region |
| `Screen` | `state?`, `message?`, `children?` | `main`; loading shows "Loading…" with `aria-busy`; empty `role="status"`; error `role="alert"` | `ScrollView` filling the screen with the same three states |
| `ThemeProvider`, `useThemeColors` | `pair`, `children` | not needed (CSS variables) | context; Evergreen when absent |

Rules for both platforms:
- Every pressable area is at least 44 × 44 (`minHeight`/`minWidth`, never a fixed `height`).
- Phone: no `allowFontScaling={false}`, no `maxFontSizeMultiplier`, no `numberOfLines`, no fixed `height` on anything; text grows with the system setting (AC4).
- Web: font sizes and minimum sizes in `rem`, so browser text settings scale them.
- No colour literal in any component, sample or app screen file (repo check).

**Package wiring (`packages/shared`).** `package.json` exports:
```
".":    { "types": "./dist/index.d.ts", "default": "./dist/index.js" }
"./ui": {
  "react-native": { "types": "./dist/ui/index.native.d.ts", "default": "./dist/ui/index.native.js" },
  "default":      { "types": "./dist/ui/index.web.d.ts",    "default": "./dist/ui/index.web.js" }
}
```
`tsconfig.json` gains `"jsx": "react-jsx"`. `src/index.ts` adds `export * from './tokens'` and `export * from './contrast'`. Metro resolves the `react-native` condition; Next.js and Vitest resolve `default`.

**Fonts and theme in the apps.** Web `apps/web/app/layout.tsx` imports `@fontsource-variable/fraunces/opsz.css` and `@fontsource-variable/inter`, and sets `cssVariables(DEFAULT_COLOR_PAIR)`, `margin 0`, `background` bg, `color` ink and the body font stack on `body`. Phone `apps/mobile/app/_layout.tsx` calls `useFonts` with the five font files, renders nothing until they load or fail (on failure the phone's own font is used), and wraps the app in `ThemeProvider pair={DEFAULT_COLOR_PAIR}`.

**Samples.** Invented content only. Web `apps/web/app/design/page.tsx` (`metadata.robots = { index: false, follow: false }`, not linked): a header block with app bar text, menu button, "Left to spend this week", a hero amount and an onDark badge; a notice banner; a budgets card with two rows and badges; a sign-in card with two inputs (one showing an error) and the four button looks; an error banner. Phone `apps/mobile/app/design.tsx`: the same content; it redirects to `/` unless `EXPO_PUBLIC_APP_ENV` is `development` or `preview` (`lib/design-sample.ts`), and the sign-in screen shows a "Design sample" link only in those builds.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Dark mode.
   - Any screen with real data, sign-in changes, navigation menus or business logic.
   - Colours or fonts beyond DESIGN_DIRECTION.md (D-1, D-5).
   - The Preferences colour picker, saving a pair, or any way for a user to change the pair (D-2).
   - Restyling the S3.1 screens (D-8).
   - Loading fonts from a network service at build or run time.
   - `dangerouslySetInnerHTML`, or rendering any string as HTML.
   - Changes to `reference/september-2026/`, to `pnpm-workspace.yaml`, or to any workflow, database or hosting file.

4. **Pre-checks.** `dev` contains `0fea735`; `CI / checks` passed on it. If not, stop.
5. Branch `feature/S1.4-design-system` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S1.4.md` ("S1.4: Add DIP").
6. Write the tests first and watch them fail:
   - `packages/shared/src/tokens.test.ts` (AC1): Evergreen is the default; every pair has the same token names; values are six-digit hex; good, warn and inputBorder are the same in every pair and onDark equals bg; Evergreen accentInk is #7A5A12; CSS variable names and `cssColors`; Fraunces and Inter; a bundled phone font for every weight the scale uses; mockup scale, radii, spacing and touch sizes.
   - `packages/shared/src/contrast.test.ts` (AC3): 21:1 and 1:1 sanity; every pair's text pairs at least 4.5 and boundary pairs at least 3 (one named case per pair and token pair); every `componentTextPairs()` entry is in `TEXT_PAIRS`; no accent text on card or bg and no muted text on dark.
   - `packages/shared/src/ui/specs.test.ts` (AC3, AC4): every pressable box at least 44 × 44; primary button 52; input field on card; no `height` in any spec or in its native or web style; every variant resolves to a bundled family with no `fontWeight`; web text in rem with CSS variables.
   - `apps/web/app/design/page.test.ts` (AC1 to AC3, web, rendered with `react-dom/server`): the page is not indexed; its markup uses `var(--ohh-…)` and holds no colour literal; Fraunces and Inter stacks appear; exactly one `h1`; MenuButton has `aria-label` and 2.75rem minimum sizes; Input ties label, `aria-invalid`, `aria-describedby` and `role="alert"`; a disabled Button is disabled; Screen loading, empty and error states carry `aria-busy`, `role="status"` and `role="alert"`.
   - `apps/mobile/lib/design-sample.test.ts`: the sample shows in development and preview, and not in production or with a missing or unknown env.
   - `tooling/repo-checks/design-system.test.ts`: each pair token in `tokens.ts` equals DESIGN_DIRECTION.md's table value for all five pairs, and each shared colour too; no hex colour literal in `packages/shared/src/ui`, `apps/web/app`, `apps/mobile/app` or `apps/mobile/components` (tests excluded); none of those files has `allowFontScaling={false}`, `maxFontSizeMultiplier` or `numberOfLines`; no `react-native` import in a `.web` file and no `react-dom` import in a `.native` file; the `./ui` export has the `react-native` and `default` conditions; no `fonts.googleapis.com` or `fonts.gstatic.com` in apps or packages.
7. Implement tokens, contrast, specs, style factories and the components until the tests pass.
8. Wire fonts and the theme in both apps; build the two samples; add the development-only link on the phone sign-in screen; copy DESIGN_DIRECTION.md to `documentation/design/`.
9. Run `pnpm run ci` (lint, typecheck, test, repo checks, web build with `/design` as a static page, `expo export` for iOS and Android, mobile profile check, secret scans). Confirm the phone bundle holds the native components and not the web ones (for example, the web-only `not-allowed` cursor string is absent).
10. Negative runs, each reverted before commit, outputs recorded: (a) Evergreen `muted` to #9AA39E → `contrast.test.ts` fails naming muted on card, bg and hair; (b) button `minHeight` 40 → `specs.test.ts` fails for every button; (c) a `react-native` import in `components.web.tsx` → the repo check fails; (d) a hex colour in the web sample → the repo check fails; (e) `allowFontScaling={false}` in the phone sample → the repo check fails; (f) one token changed by one digit → the DESIGN_DIRECTION.md comparison fails.
11. Push, open the pull request into `dev` (description in §10). **Stop.** After the owner's approving review and green required checks, merge; then open `/design` on the dev preview in a browser at 390 px and 1280 px wide and at 200% text size, compare with the Main, SignIn and WebHome mockups, and record the result on the S1.4 task. The phone check follows D-7.

## 4. Code Requirements

**Business logic:** none.

**Data transformations:** hex colour → relative luminance → contrast ratio; px scale → rem on the web; token name → colour value (phone) or CSS variable (web).

**Validation rules:** contrast at least 4.5:1 for text and 3:1 for a field's edge, for every pair; touch size at least 44.

**Error handling:** a phone font that fails to load falls back to the phone's own font; the web stacks fall back to Georgia/serif and system-ui/sans-serif. `nativeText` throws `font_weight_not_bundled` if a type variant names a weight with no bundled file (caught by the unit test, never reached at run time).

**Edge cases:** largest system text on the phone wraps text and grows boxes (no fixed heights, no line limits); long button labels wrap; header rows let the title shrink beside the menu button; disabled buttons keep AA text contrast (muted on hair, no opacity).

### Secure Coding Requirements

1. **Injection.** All SQL is parameterized. String concatenation or interpolation of any value into SQL, shell commands, file paths, LDAP filters, or XPath is prohibited. This applies equally to SQL written *by the DIP author* - any SQL supplied in a DIP must itself be parameterized, or explicitly marked as a one-time DDL/migration statement executed with no user-supplied input. (CWE-89, CWE-78; ASVS V5)
2. **Input validation at trust boundaries.** Validate type, range, length, format, and allowed values on every input crossing a boundary - API request, message payload, file, or external system response. Validate on the server side; client-side validation is never sufficient. Reject by default rather than sanitize where a closed set of valid values exists. (ASVS V5)
3. **Output encoding.** Encode data for the context it enters - HTML, URL, SQL identifier, log line, or downstream message. (CWE-79; ASVS V5)
4. **Secrets.** No credential, connection string, key, token, or certificate may appear in source, configuration committed to the repository, test fixtures, log output, error messages, or telemetry. Secrets are resolved at runtime through the platform's secret interface. (CWE-798; ASVS V6, V14)
5. **Sensitive data in logs and telemetry.** Do not log credentials, tokens, personal data, or full message payloads. Where a payload must be traceable, log an identifier or reference, never the content. This obligation applies to structured logs, traces, spans, and metric dimensions alike. (CWE-532; ASVS V7, V8)
6. **Authentication and authorization.** Use the platform's primitives. Never implement custom authentication, session handling, or token validation. Enforce authorization on the server for every protected operation, and **fail closed** - an authorization check that errors must deny, never allow. (ASVS V2, V3, V4)
7. **Least privilege.** Database principals, service identities, file permissions, and network access are the minimum required by the story. Do not grant broad roles for convenience. (ASVS V1)
8. **Cryptography.** Never write custom cryptography or invent a scheme. Use platform-provided algorithms and key management. TLS is required for all data in transit; do not disable certificate validation, including in test and development code paths. (CWE-327, CWE-295; ASVS V6, V9)
9. **Deserialization and parsing.** Treat every inbound payload as untrusted. Do not deserialize to arbitrary or polymorphic types from untrusted input. Disable external entity resolution when parsing XML. (CWE-502, CWE-611; ASVS V5)
10. **Error handling.** Error responses must not disclose stack traces, SQL text, connection strings, internal hostnames, or file paths. Log the detail internally; return a correlation identifier externally. (CWE-209; ASVS V7)
11. **Dependencies.** Do not add a dependency not named in the DIP. Any dependency the DIP does add must be pinned to an explicit version. (ASVS V14)
12. **Concurrency and state.** Where the story involves shared state, leases, or idempotency, the implementation must be safe under concurrent execution and retry. A check-then-act sequence over shared state must be atomic. (CWE-362)

#### Application to this story

- **Obligation 3 (Output encoding):** components render labels and children as React text only, which React escapes on both platforms; no `dangerouslySetInnerHTML`, no string-built HTML. CSS values come only from the token file, never from user input.
- **Obligation 11 (Dependencies):** only the packages in §2, each pinned exactly and old enough for pnpm's release-age guard; fonts come from npm packages, so there is no runtime request to a font service (no third-party network dependency or tracking).
- **Obligation 4 (Secrets):** no configuration or secret is touched; secretlint keeps scanning source and build output.
- **Obligation 6:** the design sample's visibility is a convenience gate, not an access control; the page holds only invented content. Production builds redirect away from it and show no link.
- Obligations 1, 2, 5, 7, 8, 9, 10 and 12 have no surface in this story: no SQL, no inbound data, no logging, no privileges, no network calls, no parsing of payloads, no error responses, no shared state. The sample inputs hold local state only and submit nowhere.

## 5. API Contract

None. `/design` is a static page with no data and no form submission.

## 6. Acceptance Criteria

From Backlog S1.4, each mapped to its DVP test case, read with D-1.

1. **AC1 (TC-1.4-1, adapted by D-1).** Given packages/shared, when the tokens are read, then they hold exactly the DESIGN_DIRECTION.md values: Fraunces display and Inter body, the Evergreen colours as the default, the other four pairs and the shared colours. Verified by: `tokens.test.ts`; the DESIGN_DIRECTION.md comparison in the repo check; the web sample's markup test (fonts and CSS variables).
2. **AC2 (TC-1.4-2).** Given a sample page on web and a sample screen on mobile, when both render the base components, then they match the approved mockups' headings, cards, buttons and inputs side by side (with D-5's differences). Verified by: `page.test.ts` and `specs.test.ts` (structure and sizes); both apps build with the samples; web screenshots beside the mockups after merge; phone screenshots per D-7.
3. **AC3 (TC-1.4-3).** Given any text and background pair in the tokens, when contrast is checked, then it meets WCAG AA, and touch targets are at least 44 points. Verified by: `contrast.test.ts` (all five pairs), `specs.test.ts`, `page.test.ts`.
4. **AC4 (TC-1.4-4).** Given the phone's larger system text setting, when the sample screen renders, then text grows and nothing is cut off. Verified by: `specs.test.ts` (no fixed heights, bundled families), the repo check (no scaling caps or line limits); web 200% text check after merge; phone largest-text screenshot per D-7.
5. **Negative criterion (Secure Coding Baseline obligations 3 and 11; NFR-8).** A text pair below 4.5:1 in any pair, a pressable below 44, a fixed height, a cross-platform import, a colour literal outside tokens, a cap on text scaling, a font from a font service, or a token that differs from DESIGN_DIRECTION.md each fail CI. Verified by the tests in step 6 and the negative runs in step 10.

## 7. Non-Functional Requirements

- **Performance:** the web sample is a static page; two variable font files on the web, five static files on the phone; the phone shows nothing for the moment the fonts take to load rather than flashing the system font.
- **Accessibility (NFR-8):** AA contrast in every pair, 44-point targets, semantic headings, buttons, labelled inputs, alert and status roles, larger system text supported.
- **Maintainability:** one tokens file; one spec per component; one props interface with two thin implementations; swapping a pair changes values, not code.
- **Reliability:** the phone opens with its own font if the font files fail to load.

### Security

- **ASVS Level 2 chapters in scope:** V5.3 output encoding (React text rendering only), V14.2 dependencies (pinned, no runtime third-party fetch).
- **Trust boundaries crossed:** none (static UI; no input from users, network or database).
- **Sensitive data handled:** none.
- **Weaknesses this story must not introduce:** CWE-79 cross-site scripting through HTML rendering; CWE-829 inclusion of functionality from an untrusted control sphere (runtime font or script fetch); CWE-1104 use of unmaintained third-party components.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S1.4-design-system`
- **Deploy:** merging into `dev` updates the dev preview; `/design` shows the web sample. No merge into `main`; no EAS build.
- **Owner steps:** approving review on GitHub as ohh-app; the phone check on the first development build (D-7).
- **Merge:** Claude merges with a merge commit only after the owner's approving review on the head commit and green required checks (checks, db-scripts, db-tests). No direct push to `dev` or `main`.
- **Rollback:** revert through a new pull request.

## 9. Observability

None needed beyond CI results; the samples are the visual record.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `packages/shared` (`src/tokens.ts`, `src/contrast.ts`, `src/ui/`, `src/index.ts`, `package.json` exports, peers and dev packages, `tsconfig.json`); `apps/web` (`app/layout.tsx`, `app/design/page.tsx` and test, font packages, `@types/react-dom`); `apps/mobile` (`app/_layout.tsx`, `app/design.tsx`, `app/sign-in.tsx` link, `lib/design-sample.ts` and test, font packages); `tooling/repo-checks/design-system.test.ts`; `documentation/design/DESIGN_DIRECTION.md`; `pnpm-lock.yaml`.
- **Expected integration behavior:** every later screen imports `@ohh/shared/ui` and tokens from `@ohh/shared` only; no screen defines its own colours, fonts or sizes.
- **Data flow impact:** none.
- **Dependencies to add:** as in §2, pinned.
- **Constraints (must NOT be altered):** `reference/september-2026/`; `pnpm-workspace.yaml`; S1.1's CI and repository guarantees; S1.2's, S1.3's and S2.x's files; S3.1's behaviour (only the development-only link is added to sign-in); any setting in Vercel, EAS, GitHub or Supabase.
- **DIP file:** `documentation/dips/DIP-S1.4.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local `pnpm run ci`, the six negative runs, the contrast table's lowest values, CI link); Deviations from this DIP with reasons; Not tested (web screenshots until after merge; phone development build check per D-7); ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review and green required checks.

---

## Confidence Assessment

- **Confidence Score:** 87
- **Reasoning:** a prototype of this plan on `0fea735` passed `pnpm run ci` (web build with `/design` static, `expo export` for iOS and Android, all tests and scans), and all six negative runs failed as expected. Tokens and contrast are exact and tested for every pair. Held down by the visual match being judged from screenshots, and by the phone rendering being proved by build and style tests until a development build exists.
- **Top Risk Areas:** (1) Phone rendering at the largest text sizes can only be seen on a device (D-7). (2) Next.js and Metro resolving the `./ui` conditions differently in future versions; covered by both builds in CI and the repo check on the export map. (3) The out-of-date FC-31 text in the PSDD and Backlog may mislead a later story until corrected (D-1).
