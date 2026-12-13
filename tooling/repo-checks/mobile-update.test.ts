import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundlesByPlatform, checkBundle } from '../mobile-update/check-bundle.mjs';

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

  it('exports and publishes both Android and iOS', () => {
    expect(yaml).toContain('npx expo export --platform android --platform ios --output-dir dist');
    expect(yaml).toContain('--platform all');
    expect(yaml).not.toMatch(/eas-cli@28\.3\.0 update[^]*?--platform (android|ios) /);
  });

  it('says for each platform when a new build is needed', () => {
    expect(yaml).toContain('for platform in android ios; do');
    expect(yaml).toContain('--runtime-version "$runtime"');
    expect(yaml).toContain('::warning::A new $platform preview build is needed');
  });
});

describe('mobile-preview-build.yml', () => {
  const yaml = read('.github/workflows/mobile-preview-build.yml');
  const on = /^on:\n((?:[ ].*\n|\n)*)/m.exec(yaml)?.[1] ?? '';

  it('builds only when mobile-preview is pushed, never on a merge, a pull request or a schedule', () => {
    expect(on).toMatch(/^ {2}push:\n {4}branches:\n {6}- mobile-preview\n/);
    expect(on).not.toMatch(/pull_request|workflow_dispatch|schedule|workflow_run|\bdev\b|\bmain\b/);
  });

  it('builds only commits that are already on dev', () => {
    const guard = yaml.indexOf('git merge-base --is-ancestor "$GITHUB_SHA" origin/dev');
    expect(guard).toBeGreaterThan(-1);
    expect(yaml.indexOf('eas build \\')).toBeGreaterThan(guard);
  });

  it('uses only the Expo token, in the expo environment', () => {
    expect([...new Set([...yaml.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))]).toEqual(['EXPO_TOKEN']);
    expect(yaml).toMatch(/^ {4}environment: expo$/m);
  });

  it('starts a build for a platform only when its runtime has no finished or running preview build', () => {
    const loop = yaml.indexOf('for platform in android ios; do');
    const resolve = yaml.indexOf('runtimeversion:resolve --platform "$platform"');
    const list = yaml.indexOf('build:list');
    const skip = yaml.indexOf('continue');
    const build = yaml.indexOf('eas build \\');
    expect(loop).toBeGreaterThan(-1);
    expect(resolve).toBeGreaterThan(loop);
    expect(list).toBeGreaterThan(resolve);
    expect(skip).toBeGreaterThan(list);
    expect(build).toBeGreaterThan(skip);
    expect(yaml).toContain('--runtime-version "$runtime"');
    expect(yaml).toContain('select(.status == "FINISHED" or .status == "NEW" or .status == "IN_QUEUE" or .status == "IN_PROGRESS")');
    expect(yaml.match(/eas build \\/g)).toHaveLength(1);
  });

  it('builds only the preview profile, without waiting and without prompts', () => {
    expect(yaml).toContain('--profile preview');
    expect(yaml).not.toMatch(/--profile (?!preview)/);
    expect(yaml).toContain('--no-wait');
    expect(yaml).not.toMatch(/--auto-submit|eas-cli@[\d.]+ submit|\bsubmit\b/);
  });

  it('never puts an expression inside a run block', () => {
    for (const block of yaml.split(/\n\s+run: /).slice(1)) {
      const body = block.split(/\n {6}- /)[0] ?? '';
      expect(body).not.toContain('${{');
    }
  });
});

describe('check-bundle', () => {
  it('groups an export by platform, so each bundle is checked on its own', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'export-'));
    for (const platform of ['android', 'ios']) {
      mkdirSync(path.join(dir, '_expo/static/js', platform), { recursive: true });
      writeFileSync(path.join(dir, '_expo/static/js', platform, 'entry.hbc'), `code-${platform}`);
    }
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'assets/other.js'), 'not a bundle');
    const files = ['android', 'ios'].map((p) => path.join(dir, '_expo/static/js', p, 'entry.hbc'));
    const bundles = bundlesByPlatform(dir, [...files, path.join(dir, 'assets/other.js')]);
    expect([...bundles.keys()].sort()).toEqual(['android', 'ios']);
    expect(bundles.get('ios')).toContain('code-ios');
    expect(bundles.get('ios')).not.toContain('code-android');
  });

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
