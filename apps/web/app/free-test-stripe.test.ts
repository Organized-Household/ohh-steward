import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CHECKOUT_TEXT } from '../lib/checkout-client';
import { FREE_TEST, freeTestFrom } from './home-content';
import HomePage from './page';
import RegisterPage from './register/page';
import PaidPage from './register/paid/page';
import AccountPage from './account/page';
import { RegisterContent } from './register/register-content';

// STEW-87 (Joseph, Dec 21: "i don't want the public to see the paywall with stripe"): while the free
// test is on (dev and the public site), nothing of the Stripe paywall shows anywhere.

const textOf = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const STRIPE_WORDS = /stripe|checkout|\bCAD\b|\+ ?tax|payment wasn|you\u2019re all set|try again/i;

describe('the free test setting', () => {
  it('is on unless set to exactly "off"', () => {
    expect(freeTestFrom(undefined)).toBe(true);
    expect(freeTestFrom('')).toBe(true);
    expect(freeTestFrom('false')).toBe(true);
    expect(freeTestFrom('OFF')).toBe(true);
    expect(freeTestFrom('off')).toBe(false);
  });

  it('is on in these tests, as on dev and the public site', () => {
    expect(FREE_TEST).toBe(true);
  });
});

describe('while the free test is on, nothing of Stripe shows', () => {
  it('the home page has no Stripe, CAD or tax wording', async () => {
    const html = renderToStaticMarkup(await HomePage());
    expect(textOf(html)).not.toMatch(STRIPE_WORDS);
  });

  it('the sign-up page, even with ?payment=cancelled, shows the free-test form and nothing else', async () => {
    for (const params of [{}, { payment: 'cancelled' }, { plan: 'individual', payment: 'cancelled' }]) {
      const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve(params) }));
      const text = textOf(html);
      expect(text).toContain('Free while we test');
      expect(text).not.toMatch(STRIPE_WORDS);
      expect(text).not.toContain(CHECKOUT_TEXT.cancelledTitle);
    }
  });

  it('the paid page does not exist', async () => {
    await expect(PaidPage({ searchParams: Promise.resolve({ session_id: 'cs_test_a1B2c3D4e5F6g7H8' }) })).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('the subscription page (STEW-89) does not exist', () => {
    expect(() => AccountPage()).toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});

describe('with the free test off (the stories/stripe preview only)', () => {
  it('the sign-up page can show "payment wasn\u2019t finished" with Try again', () => {
    const html = renderToStaticMarkup(
      createElement(RegisterContent, {
        startPlan: 'family',
        storeLinks: { appStore: '', googlePlay: '' },
        paymentCancelled: true,
      }),
    );
    const text = textOf(html);
    expect(text).toContain(CHECKOUT_TEXT.cancelledTitle);
    expect(text).toContain(CHECKOUT_TEXT.tryAgain);
  });
});

// The Stripe library and the secret-key code never reach a browser bundle.
const APP_DIR = __dirname;
const WEB_DIR = resolve(APP_DIR, '..');
const SERVER_ONLY = [/['"]stripe['"]/, /lib\/payments['"]/, /checkout-stripe['"]/, /\.\/payments['"]/, /billing-portal-stripe['"]/, /stripe-webhook-stripe['"]/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function localImports(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  return [...text.matchAll(/^import\s+(?!type\s)[^'";]*?from\s+['"](\.[^'"]+)['"]/gm)]
    .map((m) => resolve(dirname(path), m[1] ?? ''))
    .map((base) => [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && statSync(p).isFile()))
    .filter((p): p is string => p !== undefined);
}

describe('Stripe stays on the server', () => {
  it('no browser module imports the Stripe library or the key-reading code, directly or through another file', () => {
    const clientFiles = [...files(APP_DIR), ...files(join(WEB_DIR, 'lib'))].filter((p) =>
      /^\s*['"]use client['"]/.test(readFileSync(p, 'utf8')),
    );
    expect(clientFiles.length).toBeGreaterThan(0);
    for (const start of clientFiles) {
      const seen = new Set<string>();
      const queue = [start];
      while (queue.length > 0) {
        const path = queue.pop() as string;
        if (seen.has(path)) continue;
        seen.add(path);
        const text = readFileSync(path, 'utf8');
        for (const pattern of SERVER_ONLY) {
          const imports = [...text.matchAll(/^import\s+(?!type\s)[^'";]*?from\s+(['"][^'"]+['"])/gm)].map((m) => m[1] ?? '');
          expect(imports.some((spec) => pattern.test(spec)), `${path} (from ${start})`).toBe(false);
        }
        queue.push(...localImports(path));
      }
    }
  });
});
