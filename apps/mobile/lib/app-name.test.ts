import { describe, expect, it } from 'vitest';
import { APP_NAME } from './app-name';

describe('mobile app name', () => {
  it('is OHh Steward', () => {
    expect(APP_NAME).toBe('OHh Steward');
  });
});
