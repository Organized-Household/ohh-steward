# DIP-STEW-157: web header uses the app's brand

Story: STEW-157, "Web: match the phone app's current brand (header logo, favicons, colours)". Follows STEW-150.

## What was already done (STEW-150 D-4)
- Favicons (`favicon.ico`, `favicon.svg`), `apple-touch-icon.png`, `icon-192/512.png` and `site.webmanifest`
  already use the Evergreen emblem (green tile, cream roof, gold bars) and `#173F33`.
- Site colours come from the shared Evergreen pair through CSS variables (`layout.tsx`).

## What was left
- The header on the home page and the register page still showed a plain "S" letter tile beside "Steward".

## Decisions
- D-1: New `apps/web/app/brand-emblem.tsx`: inline SVG with the same shapes as `public/favicon.svg` and the
  phone icon (`apps/mobile/assets/icon.png`, `assets/brand/evergreen-emblem.png`). Colours from theme
  variables (`--ohh-dark` tile, `--ohh-bg` roof, `--ohh-accent` bars), so it follows the colour pair.
- D-2: Home and register headers use it in place of the "S" span; the "Steward" name text stays beside it,
  in the display font. The `.mark` rule keeps its 2.25rem size and drops the letter styles.
- D-3: Decorative (`aria-hidden`); the link's `aria-label="Steward home"` names it.
- D-4: Brand set used: Evergreen (the default pair and the shipped phone icon). No new image files.

## Tests
- `apps/web/app/brand.test.ts`: the emblem uses the three theme colours, and both headers use it with no
  letter tile left.

## Out of scope
- No layout or copy changes. No mobile changes, no migration, no OTA (web only, deploys with dev).
