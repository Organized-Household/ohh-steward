// EAS Update: checks the exported phone bundle before it is published to the
// preview channel. Runs inside `eas env:exec preview`, so it sees the same
// values the export used. A bundle with a missing or wrong Supabase setting
// would open to an error screen on every preview phone, so it is never sent.
// Prints labels only, never a value.
// Usage: node tooling/mobile-update/check-bundle.mjs <export dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

// `config` passed the app's own guard; `bundle` is the exported code as text.
export function checkBundle(bundle, config) {
  return [
    ['app env is preview', config.appEnv === 'preview'],
    ['its Supabase URL', bundle.includes(config.supabaseUrl)],
    ['its publishable key', bundle.includes(config.publishableKey)],
    // The names disappear only when Expo replaced them with values at export time.
    ['app env, URL and key inlined', !/EXPO_PUBLIC_(APP_ENV|SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY)/.test(bundle)],
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: check-bundle.mjs <export dir>');
    process.exit(2);
  }
  const { resolveConfig } = await import(path.join(repoRoot, 'packages/shared/dist/env.js'));
  let config;
  try {
    // The same guard the app runs at start: preview must use the dev project and a publishable key.
    config = resolveConfig({
      appEnv: process.env.EXPO_PUBLIC_APP_ENV,
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      publishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    });
  } catch (error) {
    console.error(`::error::The preview settings were refused (${error.code ?? 'unknown'}); nothing was published.`);
    process.exit(1);
  }
  const bundle = filesUnder(dir)
    .filter((file) => file.endsWith('.js') || file.endsWith('.hbc'))
    .map((file) => readFileSync(file, 'latin1'))
    .join('\n');
  let failed = false;
  for (const [label, ok] of checkBundle(bundle, config)) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) failed = true;
  }
  if (failed) {
    console.error('::error::The exported bundle failed its checks; nothing was published.');
    process.exit(1);
  }
}
