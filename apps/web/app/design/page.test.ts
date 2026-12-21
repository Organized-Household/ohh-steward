import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button, Input, MenuButton, Screen } from '@ohh/shared/ui';
import DesignSamplePage, { metadata } from './page';

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

// S1.4 AC1 and AC3: the web sample renders every component from tokens, and is kept out of search.
describe('design sample page', () => {
  const html = render(createElement(DesignSamplePage));

  it('is not indexed', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('renders colours only through the theme variables', () => {
    expect(html).toContain('var(--ohh-dark)');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('uses Fraunces for headings and Inter for body text', () => {
    expect(html).toContain('Fraunces Variable');
    expect(html).toContain('Inter Variable');
  });

  it('has one main heading', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
  });
});

describe('web components', () => {
  it('labels the menu button and gives it a 44px target', () => {
    const html = render(createElement(MenuButton));
    expect(html).toContain('aria-label="Open menu"');
    expect(html).toContain('min-height:2.75rem');
    expect(html).toContain('min-width:2.75rem');
  });

  it('shows a three-line menu icon with no circle (DIP-UX3 D-1)', () => {
    const html = render(createElement(MenuButton));
    const button = html.match(/<button[^>]*>/)?.[0] ?? '';
    expect(button).not.toMatch(/border-radius/);
    expect(button).toContain('border:none');
    expect(html).toMatch(/<svg[^>]*lucide-menu/);
  });

  it('ties the input label and error to the field', () => {
    const html = render(createElement(Input, { id: 'pin', label: 'PIN', error: 'Wrong PIN' }));
    expect(html).toContain('for="pin"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="pin-error"');
    expect(html).toContain('role="alert"');
  });

  it('gives a password field a show/hide button at its right side (owner rule, Dec 13)', () => {
    const html = render(createElement(Input, { id: 'pw', label: 'Password', type: 'password', autoComplete: 'current-password' }));
    expect(html).toMatch(/<input[^>]*id="pw"[^>]*type="password"|<input[^>]*type="password"[^>]*id="pw"/);
    expect(html).toMatch(/autocomplete="current-password"/i);
    expect(html).toContain('<button type="button"');
    expect(html).toContain('aria-label="Show password"');
    expect(html).toContain('aria-controls="pw"');
    expect(html).toContain('for="pw"');
  });

  it('draws the eye with Lucide: a closed eye while the password is hidden (DIP-UX1 D-3, STEW-185)', () => {
    const html = render(createElement(Input, { id: 'pw', label: 'Password', type: 'password' }));
    expect(html).toMatch(/class="lucide lucide-eye-closed"/);
    expect(html).not.toMatch(/class="lucide lucide-eye"/);
    expect(html).not.toContain('lucide-eye-off');
    expect(html).toContain('aria-label="Show password"');
    expect(html).toMatch(/<svg[^>]*width="20"[^>]*height="20"/);
  });

  it('names a PIN in the toggle label', () => {
    const html = render(createElement(Input, { id: 'pin', label: 'PIN', type: 'password', keyboard: 'number-pad' }));
    expect(html).toContain('aria-label="Show PIN"');
    expect(html).toMatch(/inputmode="numeric"/i);
  });

  it('gives a text field no toggle', () => {
    expect(render(createElement(Input, { id: 'name', label: 'Name' }))).not.toContain('<button');
  });

  it('marks a disabled button', () => {
    expect(render(createElement(Button, { label: 'Save', disabled: true }))).toContain('disabled=""');
  });

  it('announces the loading and error states', () => {
    expect(render(createElement(Screen, { state: 'loading' }))).toContain('aria-busy="true"');
    expect(render(createElement(Screen, { state: 'loading' }))).toContain('Loading…');
    expect(render(createElement(Screen, { state: 'error', message: 'Could not load.' }))).toContain('role="alert"');
    expect(render(createElement(Screen, { state: 'empty', message: 'Nothing yet.' }))).toContain('role="status"');
  });
});
