// Local notifications for parents (S11.1; DIP-S11.1 B-1 (a) to B-5 (a), D-2, D-3). Like FlockPulse:
// no push server and no background task. When Home has read the pending requests and the person's
// unread notices (the database decides what they may see, AC3), this file works out which ones are
// new on this phone for this person, shows one notification each (or one for three or more), and
// sets the app icon's number to the in-app badge. Nothing here reads or writes the server.
// The words never hold a person's, budget's or account's name, an amount or a count (B-2).
import type { MeResult } from './me';
import type { AuthStorage } from './secure-storage';

export const NOTIFY_TEXT = {
  title: 'Steward',
  request: 'A purchase request is waiting',
  notice: 'A budget’s visibility changed',
  several: 'Some things are waiting for you',
} as const;

/** The Settings section's words (B-3). */
export const NOTIFICATIONS_SECTION = {
  heading: 'Notifications',
  about: 'Get a notification on this phone when a purchase request or a visibility notice is waiting for you. Steward checks when you open it or come back to it.',
  on: 'Notifications are on for this phone.',
  off: 'Notifications are off for this phone.',
  turnOn: 'Turn on notifications',
  turnOff: 'Turn off notifications',
  denied: 'Your phone isn’t allowing notifications from Steward. To get them, allow notifications for Steward in your phone’s Settings, then turn them on here.',
  failed: 'Couldn’t change notifications. Try again.',
} as const;

/** Notifications are for parents (the story is "for parents"; B-3 (a)). */
export function canGetNotifications(me: MeResult | null): boolean {
  return me?.status === 'ok' && me.me.role === 'parent';
}

/** Three or more new items at once make one notification. */
export const SEVERAL_AT = 3;

export const NOTIFY_KEY_PREFIX = 'ohh.notify.';
/** The secure-store key for this person on this phone (B-5). */
export function notifyKey(userId: string): string {
  return `${NOTIFY_KEY_PREFIX}${userId}`;
}

export type NotifyKind = 'request' | 'notice';

/** An item Home read: its kind, id and when it was made (the server's time). */
export interface NotifyItem {
  kind: NotifyKind;
  id: string;
  createdAt: string;
}

/** What a notification carries: only its kind, an id and whose it is (never an amount or name). */
export interface NotifyData {
  kind: NotifyKind | 'several';
  id: string | null;
  userId: string;
}

export interface LocalNotification {
  title: string;
  body: string;
  data: NotifyData;
}

/**
 * The record on this phone. Turning on starts `lastSeen` at the phone's time then, so items already
 * waiting aren't shown (B-5: the badge already counts those) but an item made before the first check
 * is. After each check `lastSeen` is the newest item time seen, which is the server's time, so the
 * phone's clock only matters for items made within its error of the moment notifications went on.
 * `started` false (a record from before this rule) makes the next check only take note.
 */
export interface NotifyState {
  userId: string;
  started: boolean;
  lastSeen: string | null;
}

export type Permission = 'granted' | 'denied' | 'undetermined';

/** The phone's notifications, through expo-notifications in lib/notifier.ts; a stand-in in tests. */
export interface Notifier {
  permission(): Promise<Permission>;
  requestPermission(): Promise<Permission>;
  show(notification: LocalNotification): Promise<void>;
  setBadge(count: number): Promise<void>;
  /** Removes Steward's notifications from the phone's list. */
  dismissAll(): Promise<void>;
}

function parseState(raw: string | null, userId: string): NotifyState | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (v.userId !== userId || typeof v.started !== 'boolean') return null;
    if (v.lastSeen !== null && typeof v.lastSeen !== 'string') return null;
    return { userId, started: v.started, lastSeen: v.lastSeen as string | null };
  } catch {
    return null;
  }
}

/** This person's record on this phone; null means off (an unreadable record counts as off). */
export async function readNotifyState(storage: AuthStorage, userId: string): Promise<NotifyState | null> {
  const raw = await storage.getItem(notifyKey(userId)).catch(() => null);
  return parseState(raw, userId);
}

const later = (a: string | null, b: string) => (a === null || Date.parse(b) > Date.parse(a) ? b : a);

/** The items newer than the last check (B-5). Before the first check, none. */
export function newItems(items: readonly NotifyItem[], state: NotifyState): NotifyItem[] {
  if (!state.started) return [];
  const seen = state.lastSeen === null ? null : Date.parse(state.lastSeen);
  return items.filter((i) => {
    const at = Date.parse(i.createdAt);
    return Number.isFinite(at) && (seen === null || at > seen);
  });
}

/** The state after a check: started, and the newest item time seen so far. */
export function afterCheck(items: readonly NotifyItem[], state: NotifyState): NotifyState {
  let lastSeen = state.lastSeen;
  for (const i of items) if (Number.isFinite(Date.parse(i.createdAt))) lastSeen = later(lastSeen, i.createdAt);
  return { userId: state.userId, started: true, lastSeen };
}

/** One notification per item, or one for three or more (B-2). */
export function notificationsFor(items: readonly NotifyItem[], userId: string): LocalNotification[] {
  if (items.length >= SEVERAL_AT) {
    return [{ title: NOTIFY_TEXT.title, body: NOTIFY_TEXT.several, data: { kind: 'several', id: null, userId } }];
  }
  return items.map((i) => ({
    title: NOTIFY_TEXT.title,
    body: i.kind === 'request' ? NOTIFY_TEXT.request : NOTIFY_TEXT.notice,
    data: { kind: i.kind, id: i.id, userId },
  }));
}

export const APPROVALS_ROUTE = '/approvals';
export const HOME_ROUTE = '/home';

/**
 * Where a tapped notification opens (D-3): a request opens Approvals, a notice or several open Home.
 * A notification for another person, or with data the app didn't write, opens nothing.
 */
export function routeFor(data: unknown, userId: string | null): string | null {
  if (typeof data !== 'object' || data === null || userId === null) return null;
  const d = data as Record<string, unknown>;
  if (d.userId !== userId) return null;
  if (d.kind === 'request') return APPROVALS_ROUTE;
  if (d.kind === 'notice' || d.kind === 'several') return HOME_ROUTE;
  return null;
}

export type CheckResult = 'off' | 'not-allowed' | 'checked';

/**
 * One check after Home's reads (D-3). Off, or the phone not allowing notifications: nothing is
 * shown and the icon number isn't set (AC2). Otherwise new items are shown, the icon number is set
 * to the in-app badge (B-4), and the record moves on.
 */
export async function runCheck(args: {
  storage: AuthStorage;
  notifier: Notifier;
  userId: string;
  items: readonly NotifyItem[];
  badge: number;
}): Promise<CheckResult> {
  const { storage, notifier, userId, items, badge } = args;
  const state = await readNotifyState(storage, userId);
  if (state === null) return 'off';
  if ((await notifier.permission()) !== 'granted') return 'not-allowed';
  const fresh = newItems(items, state);
  for (const n of notificationsFor(fresh, userId)) await notifier.show(n);
  await notifier.setBadge(badge);
  await storage.setItem(notifyKey(userId), JSON.stringify(afterCheck(items, state)));
  return 'checked';
}

export type TurnOnResult = 'on' | 'denied' | 'failed';

/** Turning on asks the phone; on a yes the record starts from now (B-3, B-5). */
export async function turnOn(
  storage: AuthStorage,
  notifier: Notifier,
  userId: string,
  now: Date = new Date(),
): Promise<TurnOnResult> {
  try {
    const current = await notifier.permission();
    const allowed = current === 'granted' ? current : await notifier.requestPermission();
    if (allowed !== 'granted') return 'denied';
    const state: NotifyState = { userId, started: true, lastSeen: now.toISOString() };
    await storage.setItem(notifyKey(userId), JSON.stringify(state));
    return 'on';
  } catch {
    return 'failed';
  }
}

/** Turning off removes the record and clears the icon number (B-3, B-4). */
export async function turnOff(storage: AuthStorage, notifier: Notifier, userId: string): Promise<boolean> {
  try {
    await storage.removeItem(notifyKey(userId));
    await notifier.setBadge(0).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sign-out clears the icon number (B-4) and removes Steward's notifications from the phone's list,
 * so they don't stay on a shared phone or tablet. The person's choice stays for their next sign-in.
 */
export async function clearOnSignOut(notifier: Notifier): Promise<void> {
  await notifier.setBadge(0).catch(() => undefined);
  await notifier.dismissAll().catch(() => undefined);
}

/** The items Home read, as this file takes them: pending requests and visibility notices only. */
export function itemsFrom(
  requests: readonly { id: string; createdAt: string }[],
  notices: readonly { id: string; kind: string; createdAt: string }[],
): NotifyItem[] {
  return [
    ...requests.map((r) => ({ kind: 'request' as const, id: r.id, createdAt: r.createdAt })),
    ...notices.filter((n) => n.kind === 'visibility_changed').map((n) => ({ kind: 'notice' as const, id: n.id, createdAt: n.createdAt })),
  ];
}

/** Runs one call at a time, so two reads finishing together can't both show the same item. */
export function oneAtATime<A extends unknown[]>(fn: (...args: A) => Promise<unknown>): (...args: A) => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  return (...args: A) => {
    chain = chain.then(() => fn(...args)).then(
      () => undefined,
      () => undefined,
    );
    return chain;
  };
}
