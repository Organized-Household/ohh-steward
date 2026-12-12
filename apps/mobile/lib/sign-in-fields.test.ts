import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// AC5 (TC-3.2-5): the PIN field on the sign-in screen is secure, number-only, six digits, and has
// no show control. Read from the screen's source, since the phone screens have no render tests yet.
const screen = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/sign-in.tsx'), 'utf8');

function inputBlock(id: string): string {
  const start = screen.indexOf(`id="${id}"`);
  expect(start, id).toBeGreaterThan(-1);
  const open = screen.lastIndexOf('<Input', start);
  const close = screen.indexOf('/>', start);
  return screen.slice(open, close);
}

describe('sign-in fields (D-9, AC5)', () => {
  it('makes the PIN field secure, number-only and six digits long', () => {
    const pin = inputBlock('sign-in-pin');
    expect(pin).toContain('type="password"');
    expect(pin).toContain('keyboard="number-pad"');
    expect(pin).toContain('maxLength={6}');
  });

  it('has no control that shows the PIN', () => {
    expect(screen).not.toMatch(/show\s*pin|secureTextEntry=\{false\}|type="text"[^>]*sign-in-pin/i);
  });

  it('keeps the household code to six capital characters and the username free of corrections', () => {
    const code = inputBlock('sign-in-household-code');
    expect(code).toContain('autoCapitalize="characters"');
    expect(code).toContain('maxLength={6}');
    const username = inputBlock('sign-in-username');
    expect(username).toContain('autoCapitalize="none"');
    expect(username).toContain('autoCorrect={false}');
  });
});
