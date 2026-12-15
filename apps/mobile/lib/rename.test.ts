// STEW-155 Edit a person's name (DIP-STEW-155 D-2, D-4, D-5). Who sees Edit name, what is sent,
// how refusals read, and that People and Preferences use it. The database is the real gate
// (supabase/tests/database/stew155_rename_person.test.sql).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RpcClient } from './idle-settings';
import { canEditOwnName, canRename, cleanName, loadMyName, NAME_MAX, RENAME_MESSAGES, renamePerson } from './rename';

const ME = 'aaaaaaaa-0000-4000-8000-000000000001';
const owner = { personId: ME, role: 'parent' as const, isOwner: true };
const parent = { personId: ME, role: 'parent' as const, isOwner: false };
const row = (over: Partial<{ id: string; role: 'parent' | 'child' | 'other_adult'; isOwner: boolean }> = {}) => ({
  id: 'p-other',
  role: 'child' as const,
  isOwner: false,
  ...over,
});

function rpcAnswering(answer: { data: unknown; error: { code?: string } | null } | Error) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const client: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return { client, calls };
}

describe('canRename (D-4, mirrors rename_person)', () => {
  it('the owner renames anyone', () => {
    for (const r of [row(), row({ role: 'other_adult' }), row({ role: 'parent' }), row({ id: ME, role: 'parent', isOwner: true })])
      expect(canRename(owner, r)).toBe(true);
  });
  it('a second parent renames children, other adults and themselves', () => {
    expect(canRename(parent, row())).toBe(true);
    expect(canRename(parent, row({ role: 'other_adult' }))).toBe(true);
    expect(canRename(parent, row({ id: ME, role: 'parent' }))).toBe(true);
  });
  it('a second parent never renames the owner or another parent (AC2)', () => {
    expect(canRename(parent, row({ role: 'parent', isOwner: true }))).toBe(false);
    expect(canRename(parent, row({ role: 'parent' }))).toBe(false);
  });
  it('nobody but a parent gets the button on People', () => {
    expect(canRename(null, row())).toBe(false);
    expect(canRename({ personId: ME, role: 'child', isOwner: false }, row({ id: ME }))).toBe(false);
    expect(canRename({ personId: ME, role: 'other_adult', isOwner: false }, row())).toBe(false);
  });
});

describe('cleanName (D-2)', () => {
  it('trims and keeps 1 to 60 characters', () => {
    expect(cleanName('  Leo  ')).toBe('Leo');
    expect(cleanName('x'.repeat(NAME_MAX))).toBe('x'.repeat(NAME_MAX));
    expect(NAME_MAX).toBe(60);
  });
  it('refuses empty, blank and too long names', () => {
    for (const typed of ['', '   ', 'x'.repeat(NAME_MAX + 1)]) expect(cleanName(typed)).toBeNull();
  });
  it('counts an emoji as one character, like the database', () => {
    expect(cleanName('😀'.repeat(NAME_MAX))).not.toBeNull();
  });
});

describe('renamePerson', () => {
  it('sends the trimmed name to rename_person and reports the stored name', async () => {
    const { client, calls } = rpcAnswering({ data: 'Leo', error: null });
    expect(await renamePerson(client, 'p-1', '  Leo ')).toEqual({ ok: true, name: 'Leo', message: RENAME_MESSAGES.saved });
    expect(calls).toEqual([{ fn: 'rename_person', args: { p_person: 'p-1', p_name: 'Leo' } }]);
  });
  it('does not call the database for a name it would refuse', async () => {
    const { client, calls } = rpcAnswering({ data: 'x', error: null });
    expect(await renamePerson(client, 'p-1', '  ')).toEqual({ ok: false, message: RENAME_MESSAGES.invalid });
    expect(calls).toHaveLength(0);
  });
  it('words each refusal', async () => {
    expect(await renamePerson(rpcAnswering({ data: null, error: { code: '42501' } }).client, 'p', 'A')).toEqual({ ok: false, message: RENAME_MESSAGES.notAllowed });
    expect(await renamePerson(rpcAnswering({ data: null, error: { code: '22023' } }).client, 'p', 'A')).toEqual({ ok: false, message: RENAME_MESSAGES.invalid });
    expect(await renamePerson(rpcAnswering({ data: null, error: { code: 'XX000' } }).client, 'p', 'A')).toEqual({ ok: false, message: RENAME_MESSAGES.failed });
    expect(await renamePerson(rpcAnswering(new Error('offline')).client, 'p', 'A')).toEqual({ ok: false, message: RENAME_MESSAGES.failed });
    expect(await renamePerson(rpcAnswering({ data: null, error: null }).client, 'p', 'A')).toEqual({ ok: false, message: RENAME_MESSAGES.failed });
  });
});

describe('Your name in Preferences (D-5)', () => {
  it('reads the caller from my_person', async () => {
    const { client, calls } = rpcAnswering({ data: [{ person_id: ME, display_name: 'Rana', is_minor: true, role: 'child' }], error: null });
    expect(await loadMyName(client)).toEqual({ personId: ME, displayName: 'Rana', isMinor: true });
    expect(calls[0]?.fn).toBe('my_person');
  });
  it('gives null on an error, no row or a junk row', async () => {
    expect(await loadMyName(rpcAnswering({ data: null, error: { code: 'x' } }).client)).toBeNull();
    expect(await loadMyName(rpcAnswering({ data: [], error: null }).client)).toBeNull();
    expect(await loadMyName(rpcAnswering({ data: [{ person_id: 1 }], error: null }).client)).toBeNull();
    expect(await loadMyName(rpcAnswering(new Error('x')).client)).toBeNull();
  });
  it('shows for everyone signed in, children included (owner, Dec 15)', () => {
    expect(canEditOwnName({ personId: ME, displayName: 'Rana', isMinor: true })).toBe(true);
    expect(canEditOwnName({ personId: ME, displayName: 'Rana', isMinor: false })).toBe(true);
    expect(canEditOwnName(null)).toBe(false);
  });
});

describe('the screens use it', () => {
  const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
  it('People shows Edit name by canRename and saves through renamePerson', () => {
    const src = read('app/(app)/people.tsx');
    expect(src).toContain('canRename(renameViewer, person)');
    expect(src).toContain('RENAME_TEXT.editName');
    expect(src).toContain('renamePerson(rpc, person.id, newName)');
  });
  it('Preferences renders NameSection inside ShellPage, which saves through renamePerson and touches no username', () => {
    const settings = read('app/(app)/settings.tsx');
    expect(settings).toMatch(/<ShellPage title="Preferences"[^>]*>\s*<NameSection \/>/);
    const section = read('components/NameSection.tsx');
    expect(section).toContain('renamePerson(client, person.personId, name)');
    expect(section).not.toMatch(/username/i);
  });
  it('the migration and the phone agree on the longest name', () => {
    const sql = readFileSync(join(__dirname, '../../../supabase/migrations/20261215120100_rename_person.sql'), 'utf8');
    expect(sql).toContain(`char_length(v_name) > ${NAME_MAX}`);
    expect(sql).not.toMatch(/username\s*=/);
  });
});
