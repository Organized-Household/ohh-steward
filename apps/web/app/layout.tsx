import '@fontsource-variable/fraunces/opsz.css';
import '@fontsource-variable/inter';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_COLOR_PAIR, cssColors, cssVariables, fonts } from '@ohh/shared';

// S1.4: the colour pair is set once here as CSS variables, so a later pair swaps values and not code.
// Fonts are bundled from npm (no request to a font service).
// The title is metadata (not a <title> tag), so a page's own title replaces it instead of adding a second one.
export const metadata: Metadata = { title: 'OHh Steward' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          ...cssVariables(DEFAULT_COLOR_PAIR),
          margin: 0,
          backgroundColor: cssColors.bg,
          color: cssColors.ink,
          fontFamily: fonts.body.webStack,
        }}
      >
        {children}
      </body>
    </html>
  );
}
