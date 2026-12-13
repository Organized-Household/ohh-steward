import { describe, expect, it } from 'vitest';
import { FOOTER_GAP, footerLayout } from './footer';

const iphone = { top: 59, right: 0, bottom: 34, left: 0 };
const androidButtons = { top: 24, right: 0, bottom: 0, left: 0 };

// DIP-UX3 D-3: the environment label at the footer, on non-production builds only.
describe('footerLayout', () => {
  it('shows nothing in production and leaves the screens their real insets', () => {
    expect(footerLayout(null, iphone)).toEqual({ show: false, screenInsets: iphone });
  });

  it('treats an empty label as no label', () => {
    expect(footerLayout('', iphone).show).toBe(false);
  });

  it('takes the home-bar space itself, below the label', () => {
    const layout = footerLayout('Preview · dev database', iphone);
    expect(layout).toMatchObject({ show: true, label: 'Preview · dev database', paddingTop: FOOTER_GAP, paddingBottom: 34 + FOOTER_GAP });
  });

  it('gives the screens no bottom inset while it shows, so the home-bar space is not added twice', () => {
    const layout = footerLayout('Preview · dev database', iphone);
    expect(layout.screenInsets).toEqual({ top: 59, right: 0, bottom: 0, left: 0 });
  });

  it('still has a gap under the label on a phone with no home bar', () => {
    const layout = footerLayout('Development · dev database', androidButtons);
    expect(layout.show && layout.paddingBottom).toBe(FOOTER_GAP);
  });
});
