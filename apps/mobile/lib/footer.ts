// Where the environment label goes (owner, Dec 13: "put it at the footer"; DIP-UX3 D-3).
// The footer sits in the normal layout under the screens, not over them: the screens' area ends at
// the footer's top edge, so nothing on a screen (Home's "+", the bottom of a long Settings scroll)
// can sit behind it. The footer itself takes the phone's home-bar space, so while it shows the
// screens are given a bottom inset of 0; giving them the inset as well would add that space twice.
// With no label (production, S1.3 AC3) there is no footer and the screens keep the real insets.

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const FOOTER_GAP = 4;

export type FooterLayout =
  | { show: false; screenInsets: Insets }
  | { show: true; label: string; screenInsets: Insets; paddingTop: number; paddingBottom: number };

export function footerLayout(label: string | null, insets: Insets): FooterLayout {
  if (!label) return { show: false, screenInsets: insets };
  return {
    show: true,
    label,
    screenInsets: { ...insets, bottom: 0 },
    paddingTop: FOOTER_GAP,
    paddingBottom: insets.bottom + FOOTER_GAP,
  };
}
