// S1.3 AC3: each EAS profile reads its own Supabase project. Exports the phone
// bundle for the development and production profiles with invented test values
// and proves each bundle carries only its own project. Not secrets: the keys are
// invented and the dev URL is public by design.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { resolveConfig } = await import(path.join(repoRoot, 'packages/shared/dist/env.js'));
const eas = JSON.parse(readFileSync(path.join(repoRoot, 'apps/mobile/eas.json'), 'utf8'));

const PROFILES = {
  development: { url: 'https://poqvothxwmjbtitqtbgh.supabase.co', key: 'sb_publishable_ci_dev' },
  production: { url: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co', key: 'sb_publishable_ci_prod' },
};

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

const tmp = mkdtempSync(path.join(tmpdir(), 'mobile-profiles-'));
let failed = false;
try {
  for (const [profile, values] of Object.entries(PROFILES)) {
    const appEnv = eas.build?.[profile]?.env?.EXPO_PUBLIC_APP_ENV;
    if (appEnv !== profile) throw new Error(`eas.json profile ${profile} does not set EXPO_PUBLIC_APP_ENV to ${profile}`);

    // The same guard the app runs: refuse a profile pointed at the wrong project.
    try {
      resolveConfig({ appEnv, supabaseUrl: values.url, publishableKey: values.key });
    } catch (error) {
      console.error(`FAIL ${profile}: configuration refused (${error.code ?? 'unknown'})`);
      failed = true;
      continue;
    }

    const outDir = path.join(tmp, profile);
    execFileSync(
      'pnpm',
      ['--filter', '@ohh/mobile', 'exec', 'expo', 'export', '--platform', 'android', '--no-bytecode', '--clear', '--output-dir', outDir],
      {
        cwd: repoRoot,
        stdio: ['ignore', 'ignore', 'inherit'],
        env: {
          ...process.env,
          EXPO_NO_TELEMETRY: '1',
          EXPO_PUBLIC_APP_ENV: appEnv,
          EXPO_PUBLIC_SUPABASE_URL: values.url,
          EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: values.key,
        },
      },
    );

    const bundle = filesUnder(outDir)
      .filter((file) => file.endsWith('.js'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    const other = Object.entries(PROFILES).find(([name]) => name !== profile)[1];
    const checks = [
      ['its own Supabase URL', bundle.includes(values.url)],
      ['its own publishable key', bundle.includes(values.key)],
      // 'development' and 'production' also appear in the shared code, so prove the
      // three names were replaced at build time instead of searching for the value.
      ['app env, URL and key inlined at build time', !/EXPO_PUBLIC_(APP_ENV|SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY)/.test(bundle)],
      ["no other profile's Supabase URL", !bundle.includes(other.url)],
      ["no other profile's key", !bundle.includes(other.key)],
    ];
    for (const [label, ok] of checks) {
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${profile}: ${label}`);
      if (!ok) failed = true;
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (failed) {
  console.error('Mobile profile check failed.');
  process.exit(1);
}
console.log('Mobile profile check passed.');
