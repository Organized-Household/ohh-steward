// Every column the phone and the web app read from a table must be one a signed-in caller may
// select (batch 2 people-columns fix, before S7.4). Child home and the allowance page read
// people.birth_date (now birth_month) and people.auth_user_id, which the column grant leaves out, and the unit
// fakes didn't notice. This test finds every `.from('<table>') … .select(<columns>)` in the app
// code and checks each (table, column) against the list in the pgTAP file below; that file
// checks each listed pair against the real grants. A new read must be added to both.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const SOURCE_DIRS = ['apps/mobile/app', 'apps/mobile/lib', 'apps/mobile/components', 'apps/web/app', 'apps/web/lib'];
const GRANTS_TEST = 'supabase/tests/database/b2_client_reads.test.sql';

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

/** The text of a call's arguments, from just after its "(" to its matching ")". */
function callArgs(source: string, open: number): { text: string; end: number } | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return { text: source.slice(open + 1, i), end: i + 1 };
  }
  return null;
}

/** The first argument of a call (the columns of a select). */
function firstArg(text: string): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (c === ',' && depth === 0) return text.slice(0, i).trim();
  }
  return text.trim();
}

const CONST = /(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['"`])([^'"`$]*)\2\s*(?:as\s+const\s*)?;/g;

/** A file's own string constants, by name. */
function constantsIn(source: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of source.matchAll(CONST)) map.set(m[1] as string, m[3] as string);
  return map;
}

/** A named string constant: the file's own, else one it imports by name from a relative module. */
function resolveName(name: string, path: string, source: string): string | null {
  const own = constantsIn(source).get(name);
  if (own !== undefined) return own;
  for (const m of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'(\.[^']+)'/g)) {
    const names = (m[1] as string).split(',').map((n) => n.trim());
    if (!names.includes(name)) continue;
    for (const ext of ['.ts', '.tsx']) {
      const target = join(dirname(path), `${m[2]}${ext}`);
      try {
        return constantsIn(readFileSync(target, 'utf8')).get(name) ?? null;
      } catch {
        // try the next extension
      }
    }
  }
  return null;
}

/** A select's columns: a plain string, a named constant, or a template made of those. */
function resolveColumns(raw: string, path: string, source: string): string | null {
  const literal = /^(['"])([^'"]*)\1$/.exec(raw);
  if (literal) return literal[2] as string;
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(raw)) return resolveName(raw, path, source);
  const template = /^`([^`]*)`$/.exec(raw);
  if (!template) return null;
  let unresolved = false;
  const text = (template[1] as string).replace(/\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (_, name: string) => {
    const value = resolveName(name, path, source);
    if (value === null) unresolved = true;
    return value ?? '';
  });
  return unresolved || text.includes('${') ? null : text;
}

interface Read {
  file: string;
  table: string;
  columns: string | null;
  raw: string;
}

/** Every `.from('<table>')` chain that selects, with the select's columns resolved where possible. */
function clientReads(): Read[] {
  const files = SOURCE_DIRS.flatMap((d) => sourceFiles(join(ROOT, d)));
  const reads: Read[] = [];
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    const file = relative(ROOT, path);
    for (const m of source.matchAll(/\.from\(\s*'([a-z_]+)'\s*\)/g)) {
      const table = m[1] as string;
      let at = (m.index as number) + m[0].length;
      // Walk the chain: .name(args) .name(args) … until something else follows.
      for (;;) {
        const step = /^\s*\.\s*([A-Za-z_]+)\s*\(/.exec(source.slice(at));
        if (!step) break;
        const open = at + step[0].length - 1;
        const args = callArgs(source, open);
        if (!args) break;
        if (step[1] === 'select') {
          const raw = firstArg(args.text);
          reads.push({ file, table, columns: resolveColumns(raw, path, source), raw });
        }
        at = args.end;
      }
    }
  }
  return reads;
}

/** The (table, column) pairs the pgTAP file checks against the grants. */
function listedPairs(): Set<string> {
  const sql = readFileSync(join(ROOT, GRANTS_TEST), 'utf8');
  const start = sql.indexOf('-- client-reads:start');
  const end = sql.indexOf('-- client-reads:end');
  expect(start, 'the list markers are in the pgTAP file').toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const pairs = new Set<string>();
  for (const m of sql.slice(start, end).matchAll(/\('([a-z_]+)',\s*'([a-z_]+)'\)/g)) pairs.add(`${m[1]}.${m[2]}`);
  return pairs;
}

describe('columns the apps read (batch 2 people-columns fix)', () => {
  const reads = clientReads();

  it('finds the reads, including the people reads of Child home and the allowance page', () => {
    expect(reads.length).toBeGreaterThan(20);
    const people = reads.filter((r) => r.table === 'people').map((r) => r.file);
    expect(people).toContain('apps/mobile/lib/child-home.ts');
    expect(people).toContain('apps/mobile/lib/allowance.ts');
  });

  it('can name every column of every read (no "*", no columns built at run time)', () => {
    const unresolved = reads.filter((r) => r.columns === null || r.columns.includes('*') || r.columns.includes('('));
    expect(unresolved.map((r) => `${r.file}: ${r.table} select(${r.raw})`)).toEqual([]);
  });

  it('reads only columns that the pgTAP grant check lists', () => {
    const listed = listedPairs();
    const used = new Set<string>();
    for (const r of reads) {
      for (const part of (r.columns ?? '').split(',')) {
        const column = part.trim().split(':').pop()?.trim();
        if (column) used.add(`${r.table}.${column}`);
      }
    }
    expect([...used].filter((p) => !listed.has(p)).sort()).toEqual([]);
    // And the list carries no pair the apps no longer read, so it stays the apps' own list.
    expect([...listed].filter((p) => !used.has(p)).sort()).toEqual([]);
  });

  it('never reads a person\'s birth month or sign-in', () => {
    const people = reads.filter((r) => r.table === 'people').flatMap((r) => (r.columns ?? '').split(',').map((c) => c.trim()));
    expect(people).not.toContain('birth_date');
    expect(people).not.toContain('birth_month');
    expect(people).not.toContain('auth_user_id');
  });
});
