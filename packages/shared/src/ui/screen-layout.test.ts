import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { screenScrollLayout } from './screen-layout';

describe('DIP-STEW-139 D-1: where a page keeps its top space', () => {
  it('keeps the top space as padding when the page cannot be pulled, on both phones', () => {
    for (const os of ['ios', 'android']) {
      expect(screenScrollLayout(os, 20, 45, false)).toEqual({ paddingTop: 65, insetTop: 0, restingOffsetY: 0, progressViewOffset: 0 });
    }
  });

  it('moves it to a content inset on iPhone when the page can be pulled, so the spinner sits below row 2', () => {
    expect(screenScrollLayout('ios', 20, 45, true)).toEqual({ paddingTop: 20, insetTop: 45, restingOffsetY: -45, progressViewOffset: 0 });
  });

  it('keeps padding on Android and draws the spinner below row 2 instead', () => {
    expect(screenScrollLayout('android', 20, 45, true)).toEqual({ paddingTop: 65, insetTop: 0, restingOffsetY: 0, progressViewOffset: 45 });
  });

  it('starts the first line below row 2 at rest either way: padding plus inset equals the old padding', () => {
    for (const os of ['ios', 'android']) {
      for (const refreshable of [true, false]) {
        const layout = screenScrollLayout(os, 20, 45, refreshable);
        expect(layout.paddingTop + layout.insetTop).toBe(65);
        expect(layout.restingOffsetY + layout.insetTop).toBe(0);
      }
    }
  });

  it('treats no row (or a bad height) as no top space', () => {
    expect(screenScrollLayout('ios', 20, 0, true)).toEqual({ paddingTop: 20, insetTop: 0, restingOffsetY: 0, progressViewOffset: 0 });
    expect(screenScrollLayout('ios', 20, Number.NaN, true).insetTop).toBe(0);
  });
});

// Build note 1: the iPhone inset touches every page's top spacing, so the Screen must use this layout
// for every page and add the spinner only for a page that asks for it.
describe('the phone Screen uses it', () => {
  const screen = readFileSync(join(__dirname, 'components.native.tsx'), 'utf8');

  it('takes its top space from screenScrollLayout, as padding or as an inset with a matching start', () => {
    expect(screen).toContain('const layout = screenScrollLayout(Platform.OS, top, contentTopInset, onRefresh !== undefined);');
    expect(screen).toContain('paddingTop: layout.paddingTop,');
    expect(screen).toContain('contentInset: { top: layout.insetTop }');
    expect(screen).toContain('contentOffset: { x: 0, y: layout.restingOffsetY }');
  });

  it('moves back to the resting place when row 2 is measured while the page is at the top', () => {
    expect(screen).toMatch(/scrollRef\.current\?\.scrollTo\(\{ y: layout\.restingOffsetY, animated: false \}\)/);
  });

  it('adds a RefreshControl only for a page that passes onRefresh', () => {
    expect(screen).toMatch(/refreshControl=\{\s*onRefresh \? \(\s*<RefreshControl/);
    expect(screen.match(/<RefreshControl/g)).toHaveLength(1);
  });
});
