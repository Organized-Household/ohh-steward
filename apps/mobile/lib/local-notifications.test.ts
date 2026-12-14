import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  APPROVALS_ROUTE,
  HOME_ROUTE,
  NOTIFY_TEXT,
  canGetNotifications,
  clearOnSignOut,
  itemsFrom,
  notificationsFor,
  notifyKey,
  oneAtATime,
  readNotifyState,
  routeFor,
  runCheck,
  turnOff,
  turnOn,
  type LocalNotification,
  type Notifier,
  type NotifyItem,
  type Permission,
} from './local-notifications';
import type { AuthStorage } from './secure-storage';

const ME = 'user-parent-1';
const OTHER = 'user-parent-2';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: AuthStorage = {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => {
      data.set(k, v);
    },
    removeItem: async (k) => {
      data.delete(k);
    },
  };
  return { storage, data };
}

function fakeNotifier(permission: Permission = 'granted', answer: Permission = 'granted') {
  const shown: LocalNotification[] = [];
  const badges: number[] = [];
  const dismissed: number[] = [];
  const notifier: Notifier = {
    permission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => answer),
    show: vi.fn(async (n: LocalNotification) => {
      shown.push(n);
    }),
    setBadge: vi.fn(async (n: number) => {
      badges.push(n);
    }),
    dismissAll: vi.fn(async () => {
      dismissed.push(shown.length);
    }),
  };
  return { notifier, shown, badges, dismissed };
}

const request = (id: string, createdAt: string): NotifyItem => ({ kind: 'request', id, createdAt });
const notice = (id: string, createdAt: string): NotifyItem => ({ kind: 'notice', id, createdAt });

const ON_AT = new Date('2026-12-14T09:30:00Z');

/** Turns notifications on for ME at 09:30 and does a first check of what is there. */
async function onAndFirstCheck(items: NotifyItem[] = []) {
  const { storage, data } = memoryStorage();
  const phone = fakeNotifier();
  await expect(turnOn(storage, phone.notifier, ME, ON_AT)).resolves.toBe('on');
  await runCheck({ storage, notifier: phone.notifier, userId: ME, items, badge: items.length });
  return { storage, data, ...phone };
}

describe('TC-11.1-1: a new request or notice makes a notification that opens it', () => {
  it('items already waiting when notifications went on aren’t shown; the badge counts them', async () => {
    const { shown, badges } = await onAndFirstCheck([request('r0', '2026-12-14T09:00:00Z')]);
    expect(shown).toEqual([]);
    expect(badges).toEqual([1]);
  });

  it('an item made after turning on but before the first check is shown', async () => {
    const { shown } = await onAndFirstCheck([request('r0', '2026-12-14T09:00:00Z'), request('r1', '2026-12-14T09:45:00Z')]);
    expect(shown.map((n) => n.data.id)).toEqual(['r1']);
  });

  it('a record from before turning on started from now only takes note at its next check', async () => {
    const { storage } = memoryStorage({ [notifyKey(ME)]: JSON.stringify({ userId: ME, started: false, lastSeen: null }) });
    const { notifier, shown } = fakeNotifier();
    await runCheck({ storage, notifier, userId: ME, items: [request('r1', '2026-12-14T10:00:00Z')], badge: 1 });
    expect(shown).toEqual([]);
    await runCheck({ storage, notifier, userId: ME, items: [request('r1', '2026-12-14T10:00:00Z'), request('r2', '2026-12-14T11:00:00Z')], badge: 2 });
    expect(shown.map((n) => n.data.id)).toEqual(['r2']);
  });

  it('a new request and a new notice each make one notification with general words', async () => {
    const { storage, notifier, shown } = await onAndFirstCheck([request('r0', '2026-12-14T09:00:00Z')]);
    const items = [request('r0', '2026-12-14T09:00:00Z'), request('r2', '2026-12-14T11:00:00Z'), notice('n1', '2026-12-14T11:05:00Z')];
    await expect(runCheck({ storage, notifier, userId: ME, items, badge: 3 })).resolves.toBe('checked');
    expect(shown).toEqual([
      { title: 'Steward', body: NOTIFY_TEXT.request, data: { kind: 'request', id: 'r2', userId: ME } },
      { title: 'Steward', body: NOTIFY_TEXT.notice, data: { kind: 'notice', id: 'n1', userId: ME } },
    ]);
  });

  it('the same items make no second notification', async () => {
    const { storage, notifier, shown } = await onAndFirstCheck();
    const items = [request('r1', '2026-12-14T10:00:00Z')];
    await runCheck({ storage, notifier, userId: ME, items, badge: 1 });
    await runCheck({ storage, notifier, userId: ME, items, badge: 1 });
    expect(shown).toHaveLength(1);
  });

  it('three or more new items make one combined notification', async () => {
    const { storage, notifier, shown } = await onAndFirstCheck();
    const items = [
      request('r1', '2026-12-14T10:00:00Z'),
      request('r2', '2026-12-14T10:01:00Z'),
      notice('n1', '2026-12-14T10:02:00Z'),
    ];
    await runCheck({ storage, notifier, userId: ME, items, badge: 3 });
    expect(shown).toEqual([{ title: 'Steward', body: NOTIFY_TEXT.several, data: { kind: 'several', id: null, userId: ME } }]);
  });

  it('sets the app icon number to the in-app badge at each check', async () => {
    const { storage, notifier, badges } = await onAndFirstCheck();
    await runCheck({ storage, notifier, userId: ME, items: [request('r1', '2026-12-14T10:00:00Z')], badge: 4 });
    expect(badges.at(-1)).toBe(4);
  });

  it('uses the server’s times, so an older item showing up late is not news', async () => {
    const { storage, notifier, shown } = await onAndFirstCheck([request('r2', '2026-12-14T12:00:00Z')]);
    await runCheck({
      storage,
      notifier,
      userId: ME,
      items: [request('r1', '2026-12-14T10:00:00Z'), request('r2', '2026-12-14T12:00:00Z')],
      badge: 2,
    });
    expect(shown.map((n) => n.data.id)).toEqual(['r2']);
  });

  it('shows items after an empty first check', async () => {
    const { storage, notifier, shown } = await onAndFirstCheck([]);
    await runCheck({ storage, notifier, userId: ME, items: [notice('n1', '2026-12-14T10:00:00Z')], badge: 1 });
    expect(shown.map((n) => n.data.id)).toEqual(['n1']);
  });

  it('keeps each person’s record apart on the same phone', async () => {
    const { storage, data, notifier, shown } = await onAndFirstCheck();
    expect([...data.keys()]).toEqual([notifyKey(ME)]);
    // Another person signs in here: they never turned notifications on, so nothing shows for them.
    await expect(runCheck({ storage, notifier, userId: OTHER, items: [request('r9', '2026-12-14T10:00:00Z')], badge: 1 })).resolves.toBe(
      'off',
    );
    expect(shown).toEqual([]);
  });

  it('a record copied from another person counts as off', async () => {
    const { storage } = memoryStorage({ [notifyKey(ME)]: JSON.stringify({ userId: OTHER, started: true, lastSeen: null }) });
    await expect(readNotifyState(storage, ME)).resolves.toBeNull();
    const { storage: bad } = memoryStorage({ [notifyKey(ME)]: 'not json' });
    await expect(readNotifyState(bad, ME)).resolves.toBeNull();
  });

  it('a request opens Approvals; a notice or several open Home', () => {
    expect(routeFor({ kind: 'request', id: 'r1', userId: ME }, ME)).toBe(APPROVALS_ROUTE);
    expect(routeFor({ kind: 'notice', id: 'n1', userId: ME }, ME)).toBe(HOME_ROUTE);
    expect(routeFor({ kind: 'several', id: null, userId: ME }, ME)).toBe(HOME_ROUTE);
  });

  it('a tap opens nothing for another person, after sign-out, or with data the app didn’t write', () => {
    expect(routeFor({ kind: 'request', id: 'r1', userId: ME }, OTHER)).toBeNull();
    expect(routeFor({ kind: 'request', id: 'r1', userId: ME }, null)).toBeNull();
    expect(routeFor({ kind: 'url', id: 'https://example.invalid', userId: ME }, ME)).toBeNull();
    expect(routeFor(null, ME)).toBeNull();
    expect(routeFor('request', ME)).toBeNull();
  });
});

describe('TC-11.1-2: with notifications off or not allowed, only the in-app badge shows', () => {
  it('off: nothing is shown and the icon number isn’t set', async () => {
    const { storage } = memoryStorage();
    const { notifier, shown, badges } = fakeNotifier();
    await expect(runCheck({ storage, notifier, userId: ME, items: [request('r1', '2026-12-14T10:00:00Z')], badge: 1 })).resolves.toBe('off');
    expect(shown).toEqual([]);
    expect(badges).toEqual([]);
  });

  it('turned on, then the phone’s permission taken away: nothing is shown', async () => {
    const { storage } = await onAndFirstCheck();
    const later = fakeNotifier('denied');
    await expect(
      runCheck({ storage, notifier: later.notifier, userId: ME, items: [request('r1', '2026-12-14T10:00:00Z')], badge: 1 }),
    ).resolves.toBe('not-allowed');
    expect(later.shown).toEqual([]);
    expect(later.badges).toEqual([]);
  });

  it('turning on asks the phone, and a no leaves it off', async () => {
    const { storage, data } = memoryStorage();
    const { notifier } = fakeNotifier('undetermined', 'denied');
    await expect(turnOn(storage, notifier, ME)).resolves.toBe('denied');
    expect(notifier.requestPermission).toHaveBeenCalledTimes(1);
    expect(data.size).toBe(0);
  });

  it('turning on doesn’t ask again when the phone already allows it', async () => {
    const { storage } = memoryStorage();
    const { notifier } = fakeNotifier('granted');
    await expect(turnOn(storage, notifier, ME)).resolves.toBe('on');
    expect(notifier.requestPermission).not.toHaveBeenCalled();
  });

  it('turning on says so when the phone fails', async () => {
    const { storage } = memoryStorage();
    const { notifier } = fakeNotifier();
    notifier.permission = vi.fn(async () => {
      throw new Error('no module');
    });
    await expect(turnOn(storage, notifier, ME)).resolves.toBe('failed');
  });

  it('turning off removes the record and clears the icon number', async () => {
    const { storage, data, notifier, badges } = await onAndFirstCheck();
    await expect(turnOff(storage, notifier, ME)).resolves.toBe(true);
    expect(data.size).toBe(0);
    expect(badges.at(-1)).toBe(0);
  });

  it('sign-out clears the icon number and removes the notifications, even if the phone fails', async () => {
    const { notifier, badges, dismissed } = fakeNotifier();
    await clearOnSignOut(notifier);
    expect(badges).toEqual([0]);
    expect(dismissed).toHaveLength(1);
    notifier.setBadge = vi.fn(async () => {
      throw new Error('no module');
    });
    await expect(clearOnSignOut(notifier)).resolves.toBeUndefined();
    expect(dismissed).toHaveLength(2);
    notifier.dismissAll = vi.fn(async () => {
      throw new Error('no module');
    });
    await expect(clearOnSignOut(notifier)).resolves.toBeUndefined();
  });

  it('only parents get the Settings section', () => {
    const me = (role: string) => ({ status: 'ok', me: { role } }) as unknown as Parameters<typeof canGetNotifications>[0];
    expect(canGetNotifications(me('parent'))).toBe(true);
    expect(canGetNotifications(me('child'))).toBe(false);
    expect(canGetNotifications(me('adult'))).toBe(false);
    expect(canGetNotifications(null)).toBe(false);
  });
});

describe('TC-11.1-3: only what the database returned, and nothing private in a notification', () => {
  it('takes only the items Home read: pending requests and visibility notices', () => {
    const items = itemsFrom(
      [{ id: 'r1', createdAt: '2026-12-14T10:00:00Z' }],
      [
        { id: 'n1', kind: 'visibility_changed', createdAt: '2026-12-14T10:01:00Z' },
        { id: 'n2', kind: 'over_daily_limit', createdAt: '2026-12-14T10:02:00Z' },
      ],
    );
    expect(items).toEqual([request('r1', '2026-12-14T10:00:00Z'), notice('n1', '2026-12-14T10:01:00Z')]);
  });

  it('never puts a name, amount, budget, account or count in the words or data', () => {
    const all = [...notificationsFor([request('r1', 't'), notice('n1', 't')], ME), ...notificationsFor([request('a', 't'), request('b', 't'), request('c', 't')], ME)];
    for (const n of all) {
      expect(n.title).toBe('Steward');
      expect(Object.values(NOTIFY_TEXT)).toContain(n.body);
      expect(n.body).not.toMatch(/\d/);
      expect(Object.keys(n.data).sort()).toEqual(['id', 'kind', 'userId']);
    }
  });

  it('the notification code never reads the server or asks for a push token', () => {
    const notifier = readFileSync(resolve(__dirname, 'notifier.ts'), 'utf8');
    const logic = readFileSync(resolve(__dirname, 'local-notifications.ts'), 'utf8');
    expect(notifier).not.toMatch(/PushToken|getExpoPushTokenAsync|getDevicePushTokenAsync/);
    expect(logic).not.toMatch(/\.from\(|\.rpc\(|fetch\(/);
  });
});

describe('oneAtATime', () => {
  it('runs calls in turn, and a failure doesn’t stop the next', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const run = oneAtATime(async (name: string) => {
      order.push(`start ${name}`);
      if (name === 'a') await new Promise<void>((r) => (release = r));
      if (name === 'b') throw new Error('b failed');
      order.push(`end ${name}`);
    });
    const a = run('a');
    const b = run('b');
    const c = run('c');
    await Promise.resolve();
    expect(order).toEqual(['start a']);
    release();
    await Promise.all([a, b, c]);
    expect(order).toEqual(['start a', 'end a', 'start b', 'start c', 'end c']);
  });
});

// DIP-S11.1-F1: local notifications only (owner's choice). The plugin must not add the iPhone push
// entitlement, which the ad-hoc provisioning profile doesn't have.
describe('local notifications only on iPhone (DIP-S11.1-F1)', () => {
  it('app.json turns off remote notifications in the expo-notifications plugin', () => {
    const app = JSON.parse(readFileSync(resolve(__dirname, '../app.json'), 'utf8')) as { expo: { plugins: unknown[] } };
    const entry = app.expo.plugins.find((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-notifications');
    expect(entry).toEqual(['expo-notifications', { enableRemoteNotifications: false }]);
  });
});
