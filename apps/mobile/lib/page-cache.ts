// STEW-156: the last data each page read, kept in memory for the person signed in, so a page opened
// again shows it at once and reloads quietly, with no loading state. Nothing is written to the phone.
// The store holds one person's data at a time and is emptied at sign-out and at the Face ID lock
// (DIP-S11.10: nothing read before the lock shows before fresh reads). Each emptying starts a new
// epoch, and a read that began in an earlier epoch is never stored or shown.

const pages = new Map<string, unknown>();
let owner: string | null = null;
let epoch = 0;

/** The current epoch: take it before a read starts, and pass it to writePage when the read ends. */
export function pageEpoch(): number {
  return epoch;
}

/** Empties the store (sign-out, lock) and starts a new epoch. */
export function clearPages(): void {
  pages.clear();
  owner = null;
  epoch += 1;
}

/** Another person: their store starts empty. (A sign-out already started a new epoch.) */
function startFor(userId: string): void {
  if (owner === userId) return;
  pages.clear();
  owner = userId;
}

/** The last data stored for this page and person, or null. Another person's data is emptied first. */
export function readPage<T>(userId: string | null, key: string): T | null {
  if (userId === null) return null;
  if (owner !== userId) startFor(userId);
  return pages.has(key) ? (pages.get(key) as T) : null;
}

/** Stores a page's data for this person, unless the read began before the store was last emptied. */
export function writePage<T>(userId: string | null, key: string, value: T, startedIn: number): boolean {
  if (userId === null || startedIn !== epoch) return false;
  startFor(userId);
  pages.set(key, value);
  return true;
}

/** A read worth keeping: anything but a failed read ('error', or a state whose status is 'error'). */
export function isGoodRead(value: unknown): boolean {
  if (value === null || value === undefined || value === 'error') return false;
  if (typeof value === 'object' && 'status' in value && (value as { status: unknown }).status === 'error') return false;
  return true;
}

/**
 * What a page shows after a read. A visible reload (pull to refresh, Try again, a save on the page)
 * shows whatever came back. A quiet reload that failed keeps what is already shown for the same page
 * and says nothing; with nothing shown yet, it shows the failure so the page isn't stuck loading.
 */
export function nextShown<T>(
  current: { key: string; value: T } | null,
  key: string,
  result: T,
  quiet: boolean,
): { key: string; value: T } | null {
  if (quiet && !isGoodRead(result) && current !== null && current.key === key && isGoodRead(current.value)) return current;
  return { key, value: result };
}
