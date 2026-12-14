import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// DIP-S4.2-F1 D-2. A server file can't call a function exported from a 'use client'
// module: Next.js turns those exports into client references, and the page fails
// with a server error at run time. So a server file may import only components
// (capitalised names) and types from a client module.

const APP_DIR = __dirname;
const SOURCE = /\.(ts|tsx)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const isClient = (text: string) => /^\s*['"]use client['"]/.test(text);

function resolveLocal(from: string, spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined;
  const base = resolve(dirname(from), spec);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find(
    (p) => existsSync(p) && statSync(p).isFile(),
  );
}

/** Value names a file imports from a module (type-only names left out). */
function valueImports(text: string): { spec: string; names: string[] }[] {
  const found: { spec: string; names: string[] }[] = [];
  const re = /import\s+(type\s+)?([^'";]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) continue;
    const clause = m[2] ?? '';
    const spec = m[3] ?? '';
    const names: string[] = [];
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of (braces[1] ?? '').split(',')) {
        const item = part.trim();
        if (!item || item.startsWith('type ')) continue;
        names.push(item.split(/\s+as\s+/).pop()!.trim());
      }
    }
    const def = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
    if (def && !def.startsWith('*')) names.push(def);
    found.push({ spec, names });
  }
  return found;
}

function badClientImports(files: string[]): string[] {
  const bad: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (isClient(text)) continue;
    for (const { spec, names } of valueImports(text)) {
      const target = resolveLocal(file, spec);
      if (!target || !isClient(readFileSync(target, 'utf8'))) continue;
      for (const name of names) {
        if (!/^[A-Z]/.test(name)) bad.push(`${file.slice(APP_DIR.length + 1)}: ${name} from ${spec}`);
      }
    }
  }
  return bad;
}

describe('server files import only components from client modules (DIP-S4.2-F1)', () => {
  it('finds no function or value imported from a client module into a server file', () => {
    expect(badClientImports(sourceFiles(APP_DIR))).toEqual([]);
  });

  it('reads import lists the way the guard needs', () => {
    expect(valueImports("import { RegisterContent, initialPlan } from './register-content';")).toEqual([
      { spec: './register-content', names: ['RegisterContent', 'initialPlan'] },
    ]);
    expect(valueImports("import type { PlanId } from '@ohh/shared';")).toEqual([]);
    expect(valueImports("import Page, { type A, b as c } from './x';")).toEqual([{ spec: './x', names: ['c', 'Page'] }]);
  });
});
