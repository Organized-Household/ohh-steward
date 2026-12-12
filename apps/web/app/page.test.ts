import { describe, expect, it } from 'vitest';
import HomePage from './page';

describe('web placeholder page', () => {
  it('exports a default component', () => {
    expect(typeof HomePage).toBe('function');
  });
});
