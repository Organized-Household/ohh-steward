import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkBundle } from '../mobile-update/check-bundle.mjs';

// EAS Update: the preview channel, the publishing workflow and the bundle check.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');
const PROJECT_ID = '1e179153-7972-43a3-bb41-f45d4c389588';

describe('phone app update settings', () => {
  const app = JSON.parse(read('apps/mobile/app.json')).expo;
  const eas = JSON.parse(read('apps/mobile/eas.json'));
  const pkg = JSON.parse(read('apps/mobile/package.json'));

  it('takes updates from this project, keyed by the native fingerprint', () => {
    expect(app.runtimeVersion).toEqual({ policy: 'fingerprint' });
    expect(app.updates.url).toBe(`https://u.expo.dev/${PROJECT_ID}`);
    expect(app.extra.eas.projectId).toBe(PROJECT_ID);
    expect(pkg.dependencies['expo-updates']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('puts only preview builds on the preview channel', () => {
    expect(eas.build.preview.channel).toBe('preview');
    expect(eas.build.development.channel).toBeUndefined();
    expect(eas.build.production.channel).toBeUndefined();
  });
});

describe('mobile-preview-update.yml', () => {
  const yaml = read('.github/workflows/mobile-preview-update.yml');
  const on = /^on:\n((?:[ ].*\n|\n)*)/m.exec(yaml)?.[1] ?? '';

  it('publishes only from pushes to dev, never pull requests or by hand', () => {
    expect(on).toMatch(/^ {2}push:\n {4}branches: \[dev\]\n/);
    expect(on).not.toMatch(/pull_request|workflow_dispatch|schedule|workflow_run/);
  });

  it('uses only the Expo token, in the expo environment', () => {
    expect([...new Set([...yaml.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))]).toEqual(['EXPO_TOKEN']);
    expect(yaml).toMatch(/^ {4}environment: expo$/m);
  });

  it('checks the bundle before publishing, to the preview channel only, from that same bundle', () => {
    const check = yaml.indexOf('node ../../tooling/mobile-update/check-bundle.mjs dist');
    const publish = yaml.indexOf('eas-cli@28.3.0 update');
    expect(check).toBeGreaterThan(-1);
    expect(publish).toBeGreaterThan(check);
    expect(yaml).toContain('--channel preview');
    expect(yaml).not.toMatch(/--channel (?!preview)/);
    expect(yaml).toContain('--skip-bundler');
    expect(yaml).toContain('--input-dir dist');
  });

  it('never puts an expression inside a run block', () => {
    for (const block of yaml.split(/\n\s+run: /).slice(1)) {
      const body = block.split(/\n {6}- /)[0] ?? '';
      expect(body).not.toContain('${{');
    }
  });

  it('says when a new build is needed', () => {
    expect(yaml).toContain('--runtime-version "$runtime"');
    expect(yaml).toContain('::warning::A new Android preview build is needed');
  });
});

describe('check-bundle', () => {
  const config = { appEnv: 'preview', supabaseUrl: 'https://poqvothxwmjbtitqtbgh.supabase.co', publishableKey: 'sb_publishable_test_one' };
  const good = `var a="${config.supabaseUrl}",b="${config.publishableKey}";`;
  const failures = (bundle: string, cfg = config) =>
    checkBundle(bundle, cfg)
      .filter(([, ok]: [string, boolean]) => !ok)
      .map(([label]: [string, boolean]) => label);

  it('passes a bundle with this environment\'s URL and key inlined', () => {
    expect(failures(good)).toEqual([]);
  });

  it('fails a bundle with another key, another URL, or names left in', () => {
    expect(failures(good.replace('sb_publishable_test_one', 'sb_publishable_test_two'))).toEqual(['its publishable key']);
    expect(failures(good.replace('poqvothxwmjbtitqtbgh', 'aaaaaaaaaaaaaaaaaaaa'))).toEqual(['its Supabase URL']);
    expect(failures(`${good} process.env.EXPO_PUBLIC_SUPABASE_URL`)).toEqual(['app env, URL and key inlined']);
    expect(failures(good, { ...config, appEnv: 'production' })).toEqual(['app env is preview']);
  });
});
