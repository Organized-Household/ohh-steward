import { describe, expect, it } from 'vitest';
import { showDesignSample } from './design-sample';

describe('design sample visibility (S1.4)', () => {
  it('shows in development and preview builds', () => {
    expect(showDesignSample('development')).toBe(true);
    expect(showDesignSample('preview')).toBe(true);
  });

  it('is hidden in production and when the env is missing or unknown', () => {
    expect(showDesignSample('production')).toBe(false);
    expect(showDesignSample(undefined)).toBe(false);
    expect(showDesignSample('staging')).toBe(false);
  });
});
