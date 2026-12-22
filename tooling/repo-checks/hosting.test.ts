import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');

const PROFILES = ['development', 'preview', 'production'] as const;
const SUPABASE_NAMES = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'EXPO_PUBLIC_APP_ENV',
];

// Splits a workflow into the bodies of its `run:` blocks (single line or `|` block).
function runBlocks(yaml: string): string[] {
  const lines = yaml.split('\n');
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i] ?? '');
    if (!match) continue;
    const indent = (match[1] ?? '').length;
    const rest = match[2] ?? '';
    if (rest && !/^[|>][-+]?$/.test(rest)) {
      blocks.push(rest);
      continue;
    }
    const body: string[] = [];
    for (i += 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (line.trim() !== '' && line.search(/\S/) <= indent) {
        i -= 1;
        break;
      }
      body.push(line);
    }
    blocks.push(body.join('\n'));
  }
  return blocks;
}

describe('EAS build profiles (S1.3 AC3)', () => {
  const eas = JSON.parse(read('apps/mobile/eas.json')) as {
    build: Record<string, { environment?: string; env?: Record<string, string>; distribution?: string; channel?: string; android?: unknown }>;
    submit?: Record<string, { ios?: { ascAppId?: string }; android?: { track?: string; releaseStatus?: string } }>;
  };

  it('has the three environment profiles, each reading its own environment, plus the TestFlight profile', () => {
    expect(Object.keys(eas.build).sort()).toEqual([...PROFILES, 'testflight'].sort());
    for (const name of PROFILES) {
      expect(eas.build[name]?.environment).toBe(name);
      expect(eas.build[name]?.env).toEqual({ EXPO_PUBLIC_APP_ENV: name });
    }
  });

  it('builds TestFlight for the store against the dev backend, with preview updates (first TestFlight build)', () => {
    const testflight = eas.build.testflight;
    expect(testflight?.distribution).toBe('store');
    expect(testflight?.environment).toBe('preview');
    expect(testflight?.channel).toBe('preview');
    expect(testflight?.env).toEqual({ EXPO_PUBLIC_APP_ENV: 'preview' });
    expect(eas.submit).toEqual({
      testflight: {
        ios: { ascAppId: '6847394427' },
        android: { track: 'internal', releaseStatus: 'draft' },
      },
    });
  });

  it('sends Android store builds to Play internal testing as a draft, with the key kept on EAS, not in the repo', () => {
    // Play Console accepts only draft releases until the app's first release is reviewed. The Google
    // service account key is uploaded to EAS credentials by the owner; no key path in the repo.
    expect(eas.build.testflight?.android).toBeUndefined();
    const text = read('apps/mobile/eas.json');
    expect(text).not.toMatch(/serviceAccountKeyPath|\.json"/);
  });

  it('holds no key or URL', () => {
    const text = read('apps/mobile/eas.json');
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/sb_(publishable|secret)_|eyJ[A-Za-z0-9_-]{10,}/);
    expect(text).not.toMatch(/SUPABASE/);
  });
});

describe('preview check workflow (S1.3 AC1, AC4)', () => {
  const workflow = read('.github/workflows/preview-check.yml');

  it('runs only on deployment_status with read-only contents permission', () => {
    expect(workflow).toMatch(/^on:\s*\n\s+deployment_status:\s*$/m);
    expect(workflow).not.toMatch(/^\s+(push|pull_request|pull_request_target|workflow_dispatch|workflow_run):/m);
    expect(workflow).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);
    expect(workflow.match(/^[ ]+[a-z-]+: (read|write)[ ]*$/gm)).toEqual(['  contents: read']);
  });

  it('uses the two fixed addresses and no secret', () => {
    expect(workflow).toContain('https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app');
    expect(workflow).toContain('https://ohh-steward.vercel.app');
    expect(workflow).not.toContain('secrets.');
  });

  it('never puts event data inside a run block', () => {
    const blocks = runBlocks(workflow);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) expect(block).not.toContain('${{');
  });
});

describe('turbo build cache key (S1.3)', () => {
  it('lists the five public environment names for build', () => {
    const turbo = JSON.parse(read('turbo.json')) as { tasks: { build: { env?: string[] } } };
    expect([...(turbo.tasks.build.env ?? [])].sort()).toEqual([...SUPABASE_NAMES].sort());
  });

  it('passes the server settings through without putting them in the cache key', () => {
    // Read at request time, not baked into the build, so a changed key never needs a fresh build hash.
    const turbo = JSON.parse(read('turbo.json')) as { tasks: { build: { passThroughEnv?: string[] } } };
    expect([...(turbo.tasks.build.passThroughEnv ?? [])].sort()).toEqual(
      [
        'SUPABASE_SECRET_KEY',
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_PRICE_FAMILY_MONTHLY',
        'STRIPE_PRICE_FAMILY_YEARLY',
        'STRIPE_PRICE_INDIVIDUAL_MONTHLY',
        'STRIPE_PRICE_INDIVIDUAL_YEARLY',
      ].sort(),
    );
  });
});
