import { eventById } from './catalog';
import { prefs } from './storage';

export interface RecentItem { sid: string; id: number; no: number; title: string }

// Only the episode last read (owner, 2026-12-06: reading one event through filled a list of five with its own
// episodes). Still stored as a list, so what an older version saved is read as is and trimmed on the next push.
const KEEP = 1;

const listed = (r: RecentItem) => Boolean(eventById.get(r.id)?.eps.some(x => x[2] === r.sid));

function stored(): RecentItem[] {
  const v = prefs.get<unknown>('recent', []);
  return Array.isArray(v) ? v.filter((x): x is RecentItem => !!x && typeof x === 'object' && typeof (x as RecentItem).sid === 'string') : [];
}

/**
 * Moves `item` to the front (deduped by sid) and keeps the newest KEEP entries. Resume positions are kept
 * only for those entries (owner, 2026-11-07: no progress display), so storage stays bounded at KEEP small keys
 * however much is read.
 */
export function pushRecent(item: RecentItem): void {
  // Entries the index no longer lists are dropped before the cap, so they never cost a valid one its slot.
  const list = [item, ...stored().filter(r => r.sid !== item.sid && listed(r))].slice(0, KEEP);
  prefs.set('recent', list);
  // A failed write leaves the old list in place; prune only if the new one is what storage now holds.
  if (stored().map(r => r.sid).join() !== list.map(r => r.sid).join()) return;
  const keep = new Set(list.map(r => `pos:${r.sid}`));
  // Re-read before each removal: another tab may have written a newer list since (no cross-tab locking).
  for (const k of prefs.keys()) {
    if (!k.startsWith('pos:') || keep.has(k) || stored().some(r => `pos:${r.sid}` === k)) continue;
    prefs.remove(k as `pos:${string}`);
  }
}

/** Newest first, skipping episodes the current index no longer lists. */
export function recentList(): RecentItem[] {
  return stored().filter(listed).slice(0, KEEP);
}

/** The episode 「繼續閱讀」 opens, if any. */
export const lastRead = (): RecentItem | undefined => recentList()[0];
