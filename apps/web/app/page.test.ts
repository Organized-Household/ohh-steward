import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomePage, { metadata } from './page';
import { FREE_TEST_TEXT, FreeTestBanner, HOME_TEXT, HomeContent, KID_POINTS, planButtonText, PRIVACY_ROWS, STEPS } from './home-content';

const render = (links = { appStore: '', googlePlay: '' }) =>
  renderToStaticMarkup(createElement(HomeContent, { storeLinks: links }));
const css = readFileSync(new URL('./home.module.css', import.meta.url), 'utf8');
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

/** The CSS rule block for a class name, from the module file (not the phone media query). */
const ruleFor = (className: string) => {
  const top = css.split('@media')[0] ?? '';
  const match = top.match(new RegExp(`\\.${className}(?:,[^{]*)?\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
};

// DIP-S4.1 D-7.
describe('home page content (S4.1 AC1)', () => {
  const html = renderToStaticMarkup(createElement(HomePage));
  const text = textOf(html);

  it('has the title and one main heading', () => {
    expect(metadata.title).toBe('Steward · A family budget app');
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(text).toContain(`${HOME_TEXT.heroTitle} ${HOME_TEXT.heroTitleQuiet}`);
  });

  it('shows how it works, the kids points and the privacy list', () => {
    for (const step of STEPS) expect(text).toContain(step.title);
    for (const point of KID_POINTS) expect(text).toContain(point.title);
    for (const row of PRIVACY_ROWS) {
      expect(text).toContain(row.who);
      expect(text).toContain(row.what);
    }
  });

  it("shows both plans at the owner's USD prices, plus tax (OC-3)", () => {
    for (const price of ['$4.99', '$54.89', '$1.99', '$21.89']) expect(text).toContain(price);
    expect(text).toContain('Family');
    expect(text).toContain('Personal');
    expect(text).toContain('Prices in US dollars, plus tax.');
    expect(text).toContain('or $54.89 a year, one month free');
    expect(text).toContain('or $21.89 a year, one month free');
    expect(text).toContain('From $4.99 a month for the whole household, or $1.99 for one person.');
  });

  it('shows no old prices or Canadian dollars', () => {
    expect(text).not.toContain('$2.99');
    expect(text).not.toContain('$29.99');
    expect(text).not.toMatch(/canadian/i);
  });

  it('reads "Pay yearly, get 1 month free" on the Family card, and never offers a trial', () => {
    expect(text).toContain('Pay yearly, get 1 month free');
    expect(text).not.toMatch(/free trial|try free|try it free/i);
  });

  it('uses colours only through the theme variables', () => {
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(css).toContain('var(--ohh-dark)');
  });

  it('uses Fraunces for headings and Inter for text', () => {
    expect(html).toContain('Fraunces Variable');
    expect(html).toContain('Inter Variable');
  });

  it('keeps the footer to the brand until the legal pages exist (B-3)', () => {
    expect(text).not.toMatch(/\bTerms\b/);
    expect(text).not.toMatch(/\bHelp\b/);
    expect(text).toContain('by Organized Household');
  });

  it('hides the sample phone pictures from screen readers', () => {
    expect(html).toMatch(/aria-hidden="true"[^>]*>(?:(?!<\/div>).)*Left to spend in December/s);
  });
});

describe('phone and computer (S4.1 AC2)', () => {
  const phone = css.split('@media (max-width: 760px)')[1] ?? '';

  it('switches every multi-column section to one column on a phone', () => {
    expect(phone).toMatch(/\.hero,\s*\.kids,\s*\.privacy\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(phone).toMatch(/\.steps\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(phone).toMatch(/\.plans\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });

  it('puts the classes that switch to one column on the page', () => {
    const html = renderToStaticMarkup(createElement(HomePage));
    for (const name of ['hero', 'steps', 'kids', 'privacy', 'plans']) {
      expect(html).toMatch(new RegExp(`class="[^"]*\\b_?${name}_`));
    }
  });

  it('hides the section links and the second phone picture on a phone', () => {
    expect(phone).toMatch(/\.navLink\s*\{[^}]*display:\s*none/);
    expect(phone).toMatch(/\.phoneSmall\s*\{[^}]*display:\s*none/);
  });

  it('gives every link and button a 44px touch target', () => {
    for (const name of ['navLink', 'button', 'storeButton', 'storeSoon']) {
      expect(ruleFor(name)).toMatch(/min-height:\s*(2\.75|3\.125)rem/);
    }
  });

  it('sizes text in rem so the browser text size applies', () => {
    expect(css).not.toMatch(/font-size:\s*\d+px/);
  });
});

describe('store buttons (S4.1 AC3, B-2)', () => {
  it('say "Coming soon" and are not links while the addresses are empty', () => {
    const html = render();
    expect(textOf(html)).toContain('Coming soon Google Play');
    expect(textOf(html)).toContain('Coming soon App Store');
    expect(html).not.toMatch(/<a[^>]*>[^<]*<span[^>]*>[^<]*<\/span><span[^>]*>(Google Play|App Store)/);
  });

  it('link to the store addresses in a new tab once they exist', () => {
    const html = render({
      appStore: 'https://apps.apple.com/app/id123',
      googlePlay: 'https://play.google.com/store/apps/details?id=com.organizedhousehold.steward',
    });
    expect(html).toContain('href="https://apps.apple.com/app/id123" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain(
      'href="https://play.google.com/store/apps/details?id=com.organizedhousehold.steward" target="_blank" rel="noopener noreferrer"',
    );
    expect(textOf(html)).not.toContain('Coming soon');
  });
});

describe('no daily use on the web (S4.1 AC4)', () => {
  const html = renderToStaticMarkup(createElement(HomePage));

  it('has no forms or fields', () => {
    expect(html).not.toMatch(/<form|<input|<select|<textarea/);
  });

  it('links only to its own sections and to registration', () => {
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toMatch(/^(#[a-z]+|\/register(\?plan=(family|individual))?)$/);
    expect(hrefs).toContain('/register?plan=family');
    expect(hrefs).toContain('/register?plan=individual');
  });
});

describe('free test wording (STEW-175)', () => {
  it('says testing is free on the plan buttons, and the plans keep their own words for launch', () => {
    expect(planButtonText('family', true)).toBe('Join the free test');
    expect(planButtonText('individual', true)).toBe('Join the free test');
    expect(planButtonText('family', false)).toBe('Choose Family');
    expect(planButtonText('individual', false)).toBe('Choose Personal');
    // STEW-197 D-1: the plan is called Personal on screen; Individual stays only as the stored id.
    expect(textOf(render())).not.toContain('Individual');
  });
  it('has the banner and the line over the prices, with prices still shown', () => {
    expect(FREE_TEST_TEXT.banner).toBe("Free while we test. No card needed, and you won't be charged.");
    expect(FREE_TEST_TEXT.pricesLine).toBe('These are the prices after launch. Testers use it free.');
    const text = textOf(render());
    expect(text).toContain(FREE_TEST_TEXT.banner);
    expect(text).toContain(FREE_TEST_TEXT.pricesLine);
    expect(text).toContain('Join the free test');
    expect(text).not.toContain('Choose Family');
    expect(text).toMatch(/\$4\.99/);
    const register = readFileSync(new URL('./register/register-content.tsx', import.meta.url), 'utf8');
    expect(register).toMatch(/<FreeTestBanner stripeTest=\{stripeTest\} \/>/);
  });
  it('shows the test-card banner only while Stripe runs in test mode with the free test off', () => {
    expect(FREE_TEST_TEXT.stripeTestBanner).toBe("Testing: use card 4242 4242 4242 4242, any future date and any CVC. You won't be charged.");
    const banner = (freeTest: boolean) =>
      textOf(renderToStaticMarkup(createElement(FreeTestBanner, { freeTest, stripeTest: true }))).trim();
    expect(banner(false)).toBe(FREE_TEST_TEXT.stripeTestBanner);
    expect(banner(true)).toBe(FREE_TEST_TEXT.banner);
    expect(FreeTestBanner({ freeTest: false, stripeTest: false })).toBeNull();
  });
});
