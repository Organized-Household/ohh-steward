import { describe, expect, it } from 'vitest';
import { settingsDeveloperLinks, showDesignSample } from './design-sample';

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

describe('Settings developer links (DIP-UX1 D-2)', () => {
  it('lists Design sample in development and preview builds', () => {
    for (const env of ['development', 'preview']) {
      expect(settingsDeveloperLinks(env)).toEqual([{ label: 'Design sample', href: '/design' }]);
    }
  });

  it('lists nothing in production or when the env is missing or unknown', () => {
    for (const env of ['production', undefined, 'staging']) {
      expect(settingsDeveloperLinks(env)).toEqual([]);
    }
  });
});
