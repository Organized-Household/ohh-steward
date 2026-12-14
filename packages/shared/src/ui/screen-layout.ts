// Where a page's top space goes (DIP-STEW-139 D-1). Row 2 floats over the top of every signed-in page,
// so each page leaves its height as top space (DIP-UX6). Normally that space is padding inside the
// scroll view. On an iPhone page that can be pulled down to refresh, iOS draws the refresh spinner
// above the scroll view's content inset, so there the space becomes a content inset (with a matching
// starting offset) and the spinner shows below row 2; at rest the page looks the same. Android moves
// its spinner down with progressViewOffset instead and keeps the padding.

export interface ScreenScrollLayout {
  /** Top padding inside the scrolling content. */
  paddingTop: number;
  /** iOS content inset above the content (0 elsewhere). */
  insetTop: number;
  /** Where the scroll view starts, and goes back to when the row's height changes at the top. */
  restingOffsetY: number;
  /** Android: how far down the refresh spinner is drawn. */
  progressViewOffset: number;
}

export function screenScrollLayout(os: string, basePaddingTop: number, contentTopInset: number, refreshable: boolean): ScreenScrollLayout {
  const inset = Number.isFinite(contentTopInset) && contentTopInset > 0 ? contentTopInset : 0;
  if (os === 'ios' && refreshable && inset > 0) {
    return { paddingTop: basePaddingTop, insetTop: inset, restingOffsetY: -inset, progressViewOffset: 0 };
  }
  return { paddingTop: basePaddingTop + inset, insetTop: 0, restingOffsetY: 0, progressViewOffset: refreshable ? inset : 0 };
}
