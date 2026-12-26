import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AGE_ATTESTATION, AGE_ATTESTATIONS } from '@ohh/shared';
import { REGISTER_MESSAGES, sendRegistration, type RegisterInput } from '../../lib/register-form';
import RegisterPage, { generateMetadata } from './page';
import { REGISTER_METADATA, initialPlan } from './plan';
import { REGISTER_TEXT, RegisterContent, RegisterDone, canSubmit } from './register-content';

// DIP-S4.2 D-1, D-2, D-7, B-5, R-1. Invented names only.
const noLinks = { appStore: '', googlePlay: '' };
const render = (startPlan: 'family' | 'individual' = 'family') =>
  renderToStaticMarkup(createElement(RegisterContent, { startPlan, storeLinks: noLinks }));
const textOf = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const css = readFileSync(new URL('./register.module.css', import.meta.url), 'utf8');

/** The aria-pressed buttons, in order, as "label:true|false". */
const pressed = (html: string) =>
  [...html.matchAll(/<button type="button"[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g)].map(
    (match) => `${textOf(match[2] ?? '').trim().split(' ')[0]}:${match[1]}`,
  );

describe('the sign-up page (D-1, D-2)', () => {
  it('has its title, one heading and the owner line', async () => {
    expect((await generateMetadata({ searchParams: Promise.resolve({}) })).title).toBe(
      'Sign up your household · Steward',
    );
    const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({ plan: 'family' }) }));
    expect(html.match(/<h1/g)).toHaveLength(1);
    const text = textOf(html);
    expect(text).toContain(REGISTER_TEXT.family.title);
    expect(text).toContain(REGISTER_TEXT.family.lead);
    expect(text).toContain(REGISTER_TEXT.alreadySignedUp);
    expect(pressed(html)).toEqual(['Family:true', 'Individual:false', 'Monthly:false', 'Yearly:true']);
  });

  it('starts on the plan from the home page link, and on Family otherwise', () => {
    expect(initialPlan('individual')).toBe('individual');
    expect(initialPlan(['individual', 'family'])).toBe('individual');
    expect(initialPlan('family')).toBe('family');
    expect(initialPlan('enterprise')).toBe('family');
    expect(initialPlan(undefined)).toBe('family');
    expect(pressed(render('family'))).toEqual(['Family:true', 'Individual:false', 'Monthly:false', 'Yearly:true']);
    expect(pressed(render('individual'))).toEqual(['Family:false', 'Individual:true', 'Monthly:false', 'Yearly:true']);
  });

  it("shows the owner's US prices for the chosen plan (OC-3)", () => {
    const family = textOf(render('family'));
    expect(family).toContain('$4.99 /month');
    expect(family).toContain('$1.99 /month');
    expect(family).toContain('$54.89 /year');
    expect(family).toContain('Steward Family, yearly');
    expect(family).toContain('Household of up to 7');
    expect(family).toContain('Renews every year. Prices in US dollars.');
    const individual = textOf(render('individual'));
    expect(individual).toContain('$21.89 /year');
    expect(individual).toContain('Steward Individual, yearly');
    expect(individual).toContain('One person, one budget');
    for (const text of [family, individual]) {
      expect(text).not.toMatch(/\$2\.99|\$29\.99|canadian|province/i);
      expect(text).not.toMatch(/free trial|try free|try it free/i);
    }
  });

  it('asks for first name, last name, email and a new password with the show/hide eye', () => {
    const html = render();
    for (const label of ['First name', 'Last name', 'Email', 'Password']) expect(textOf(html)).toContain(label);
    expect(html).toMatch(/<input[^>]*id="password"[^>]*autoComplete="new-password"|<input[^>]*autoComplete="new-password"[^>]*id="password"/);
    expect(html).toMatch(/aria-label="Show password"/);
    expect(html).not.toMatch(/Household name/);
  });

  it('says nothing is charged now, and the button creates the household (B-5)', () => {
    const text = textOf(render());
    expect(text).toContain("You won't be charged now. We'll ask you to pay later, before anything is charged.");
    expect(text).toContain('Create my household');
    expect(text).not.toMatch(/continue to payment|pay now/i);
  });

  it('says payment comes next on Stripe once the free test is off (STEW-195)', () => {
    const paid = textOf(renderToStaticMarkup(createElement(RegisterContent, { startPlan: 'family', storeLinks: noLinks, freeTest: false })));
    expect(paid).toContain("You'll pay on the next page, on Stripe's secure checkout. You can cancel anytime on your account page.");
    expect(paid).not.toContain("You won't be charged now");
  });

  it('opens "Start Steward with your OHh login" on a plain sign-in step (STEW-194 D-1)', () => {
    const html = renderToStaticMarkup(
      createElement(RegisterContent, { startPlan: 'family', storeLinks: noLinks, existing: { supabaseUrl: 'https://x.supabase.co', publishableKey: 'k' } }),
    );
    const text = textOf(html);
    expect(text).toContain('Sign in with your OHh login');
    expect(text).toContain('Use the email and password from your other OHh app, like OHh Keeper.');
    expect(html).toMatch(/<button type="submit"[^>]*>Sign in<\/button>/);
    expect(text).toContain('New to OHh? Sign up instead');
    // Nothing of the plan step on the sign-in step.
    expect(text).not.toMatch(/Choose a plan|First name|18 or older|Create my household|Your plan/);
  });

  it('keeps the token in memory only, and drops it on "Not you?" and a sign-in that ran out (STEW-194 D-2, D-3)', () => {
    const code = readFileSync(new URL('./register-content.tsx', import.meta.url), 'utf8');
    expect(code).toContain('const tokenRef = useRef<string | null>(null);');
    expect(code).not.toMatch(/(localStorage|sessionStorage)\.setItem\([^)]*token/i);
    expect(code).toMatch(/function signInAgain\([^)]*\) \{\s*tokenRef\.current = null;/);
    expect(code).toMatch(/outcome\.kind === 'signed_out'\) \{\s*signInAgain\(outcome\.message\);/);
    expect(code).toMatch(/return \(\) => \{\s*tokenRef\.current = null;/);
  });

  it('passes the free-test flag from both server pages (STEW-195 D-3)', () => {
    for (const file of ['./page.tsx', './existing/page.tsx']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain('freeTest={FREE_TEST}');
    }
  });

  it('shows one "Check your email" page for every sign-up, with the store buttons (R-1)', () => {
    const html = renderToStaticMarkup(createElement(RegisterDone, { storeLinks: noLinks }));
    const text = textOf(html);
    expect(text).toContain('Check your email');
    expect(text).toContain(REGISTER_TEXT.doneLead);
    expect(text).toContain('Already have an account? Sign in on the app with this email.');
    expect(text).toContain('Google Play');
    expect(text).toContain('App Store');
    expect(text).not.toMatch(/already exists|already registered|already taken/i);
  });

  it('never puts typed text into the page as HTML (AC4)', () => {
    for (const file of ['./register-content.tsx', './page.tsx']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    }
  });

  it('uses theme colours only and stacks on a phone', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    const phone = css.split('@media (max-width: 760px)')[1] ?? '';
    expect(phone).toMatch(/\.layout,\s*\.choices,\s*\.fields\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.choice\[aria-pressed='true'\]/);
  });
});

describe('the Individual sign-up says "account", not "household" (DIP-STEW-142)', () => {
  it('has the Individual title, heading, lead, name note and button (D-1, D-2)', async () => {
    expect((await generateMetadata({ searchParams: Promise.resolve({ plan: 'individual' }) })).title).toBe(
      'Sign up · Steward',
    );
    expect(REGISTER_METADATA.individual.description).not.toMatch(/household/i);
    const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({ plan: 'individual' }) }));
    expect(html.match(/<h1/g)).toHaveLength(1);
    const text = textOf(html);
    expect(text).toContain('Sign up');
    expect(text).toContain("You'll be the account owner.");
    expect(text).toContain('Your account is named after your last name.');
    expect(text).toContain('Create my account');
    expect(text).toContain(AGE_ATTESTATIONS.individual.wording);
  });

  it('shows no "household" on the Individual page, apart from the Family option card (D-1)', async () => {
    const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({ plan: 'individual' }) }));
    const familyCard = 'Up to 7 people, a budget for each, and a shared household budget';
    const text = textOf(html);
    expect(text).toContain(familyCard);
    expect(text.replace(familyCard, '')).not.toMatch(/household/i);
  });

  it('keeps the Family page as it was (D-4)', () => {
    const text = textOf(render('family'));
    expect(text).toContain(REGISTER_TEXT.family.title);
    expect(text).toContain('Create my household');
    expect(text).toContain(AGE_ATTESTATIONS.family.wording);
    expect(text).not.toContain(AGE_ATTESTATIONS.individual.wording);
    expect(REGISTER_METADATA.family.title).toBe('Sign up your household · Steward');
  });

  it('follows the plan picked on the page (D-2)', () => {
    const individual = textOf(render('individual'));
    expect(individual).toContain('Create my account');
    expect(individual).not.toContain('Create my household');
  });

  it('says "account" when an Individual sign-up fails', async () => {
    // The server answered but couldn't create it (a dropped connection has its own line since STEW-139).
    const offline = async () => new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 });
    const base: RegisterInput = {
      firstName: 'Sage',
      lastName: 'Holt',
      email: 'sage@example.com',
      password: 'maple-Syrup-42',
      plan: 'individual',
      period: 'monthly',
      timeZone: 'America/Toronto',
      currency: 'CAD',
      ageConfirmed: true,
    };
    expect(await sendRegistration(base, offline)).toEqual({ kind: 'message', message: REGISTER_MESSAGES.failedIndividual });
    expect(REGISTER_MESSAGES.failedIndividual).not.toMatch(/household/i);
    expect(await sendRegistration({ ...base, plan: 'family' }, offline)).toEqual({
      kind: 'message',
      message: REGISTER_MESSAGES.failed,
    });
  });
});

describe('a dropped connection (DIP-STEW-139 D-7)', () => {
  it('says the phone or laptop is offline when the form never reached the server', async () => {
    const input: RegisterInput = {
      firstName: 'Sage',
      lastName: 'Holt',
      email: 'sage@example.com',
      password: 'maple-Syrup-42',
      plan: 'family',
      period: 'monthly',
      timeZone: 'America/Toronto',
      currency: 'CAD',
      ageConfirmed: true,
    };
    const dropped = async (): Promise<Response> => {
      throw new TypeError('Failed to fetch');
    };
    expect(await sendRegistration(input, dropped)).toEqual({ kind: 'message', message: REGISTER_MESSAGES.offline });
    expect(await sendRegistration({ ...input, plan: 'individual' }, dropped)).toEqual({ kind: 'message', message: REGISTER_MESSAGES.offline });
    expect(REGISTER_MESSAGES.offline).toMatch(/offline/);
  });
});

describe('sending the form (D-3, R-1)', () => {
  const input: RegisterInput = {
    firstName: 'Rowan',
    lastName: 'Fernwood',
    email: 'rowan@example.com',
    password: 'maple-Syrup-42',
    plan: 'family',
    period: 'yearly',
    timeZone: 'America/Toronto',
    currency: 'CAD',
    ageConfirmed: true,
  };
  const answer = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('posts the details as JSON to /api/register', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    await sendRegistration(input, async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ status: 'check_email' }), { status: 200 });
    });
    expect(seen[0]?.url).toBe('/api/register');
    expect(seen[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual(input);
  });

  it('turns each answer into what the page shows', async () => {
    expect(await sendRegistration(input, answer(200, { status: 'check_email' }))).toEqual({ kind: 'check_email' });
    expect(await sendRegistration(input, answer(400, { error: 'weak_password' }))).toEqual({
      kind: 'fields',
      errors: { password: REGISTER_MESSAGES.passwordWeak },
    });
    expect(
      await sendRegistration(input, answer(400, { error: 'invalid_input', fields: { email: REGISTER_MESSAGES.email } })),
    ).toEqual({ kind: 'fields', errors: { email: REGISTER_MESSAGES.email } });
    expect(await sendRegistration(input, answer(429, { error: 'too_many_tries' }))).toEqual({
      kind: 'message',
      message: REGISTER_MESSAGES.tooManyTries,
    });
    expect(await sendRegistration(input, answer(503, { error: 'not_configured' }))).toEqual({
      kind: 'message',
      message: REGISTER_MESSAGES.notConfigured,
    });
    expect(await sendRegistration(input, answer(503, { error: 'unavailable' }))).toEqual({
      kind: 'message',
      message: REGISTER_MESSAGES.failed,
    });
    expect(
      await sendRegistration(input, async () => {
        throw new Error('offline');
      }),
      // DIP-STEW-139 D-7: a form that never reached the server says so.
    ).toEqual({ kind: 'message', message: REGISTER_MESSAGES.offline });
  });

  it('shows only its own messages, never text from the answer', async () => {
    const outcome = await sendRegistration(
      input,
      answer(400, { error: 'invalid_input', fields: { email: '<b>Visit a site</b>' } }),
    );
    expect(outcome).toEqual({ kind: 'message', message: REGISTER_MESSAGES.failed });
  });
});

describe('the 18+ box (DIP-S4.6 D-1)', () => {
  it('shows the statement next to an unticked box (AC1, B-1)', () => {
    const html = render();
    expect(textOf(html)).toContain(AGE_ATTESTATION.wording);
    const box = /<input[^>]*id="age-confirmed"[^>]*>/.exec(html)?.[0] ?? '';
    expect(box).toMatch(/type="checkbox"/);
    expect(box).not.toMatch(/checked/);
    expect(html).toMatch(/<label[^>]*for="age-confirmed"/);
  });

  it('keeps the button off until the box is ticked, and says why (AC1)', () => {
    const html = render();
    const button = /<button type="submit"[^>]*>/.exec(html)?.[0] ?? '';
    expect(button).toMatch(/disabled=""/);
    expect(button).toMatch(/aria-describedby="age-hint"/);
    expect(html).toMatch(/<p id="age-hint"[^>]*>Tick the box above to continue\.<\/p>/);
    expect(canSubmit(false, false)).toBe(false);
    expect(canSubmit(false, true)).toBe(true);
    expect(canSubmit(true, true)).toBe(false);
  });

  it('puts the box right above the button', () => {
    const html = render();
    const box = html.indexOf('id="age-confirmed"');
    const button = html.indexOf('<button type="submit"');
    expect(box).toBeGreaterThan(html.indexOf('be charged now'));
    expect(box).toBeLessThan(button);
  });

  it('asks no birth date (AC4)', () => {
    const html = render();
    expect(html).not.toMatch(/type="date"|birth|date of birth|birthday/i);
  });

  it('gives the box a 44 px tap target and a visible focus ring', () => {
    expect(css).toMatch(/\.attest \{[^}]*min-height: 2\.75rem;/);
    expect(css).toMatch(/\.attestBox:focus-visible \{[^}]*outline: 3px solid/);
  });
});
