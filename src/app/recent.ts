import { eventById } from './catalog';
import { prefs } from './storage';

export interface RecentItem { sid: string; id: number; no: number; title: string }

// The last three stories read, one entry each (owner, 2026-12-07: 「保留至少三項……只有不同活動才紀錄」; reading one
// event through used to fill the list with its own episodes). An event's entry is its latest episode opened.
export const RECENT_KEEP = 3;
const KEEP = RECENT_KEEP;

const listed = (r: RecentItem) => Boolean(eventById.get(r.id)?.eps.some(x => x[2] === r.sid));

/** Keeps the first (newest) entry of each event: lists written before 2026-12-07 can hold several. */
const onePerEvent = (rs: RecentItem[]): RecentItem[] => rs.filter((r, i) => rs.findIndex(x => x.id === r.id) === i);

function stored(): RecentItem[] {
  const v = prefs.get<unknown>('recent', []);
  return Array.isArray(v) ? v.filter((x): x is RecentItem => !!x && typeof x === 'object' && typeof (x as RecentItem).sid === 'string') : [];
}

/**
 * Moves `item` to the front, replacing any entry of the same event, and keeps the newest KEEP entries. Resume positions are kept
 * only for those entries (owner, 2026-11-07: no progress display), so storage stays bounded at KEEP small keys
 * however much is read.
 */
export function pushRecent(item: RecentItem): void {
  // Entries the index no longer lists are dropped before the cap, so they never cost a valid one its slot.
  const list = onePerEvent([item, ...stored().filter(r => r.id !== item.id && listed(r))]).slice(0, KEEP);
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
  return onePerEvent(stored().filter(listed)).slice(0, KEEP);
}

/** Whether `sid` is one of the episodes whose reading position is kept. */
export const keepsPosition = (sid: string): boolean => recentList().some(r => r.sid === sid);

/**
 * 「清空」 in the drawer (owner, 2026-12-07): forgets the list and the reading positions it kept. `keep` is the
 * episode on screen in the reader: it becomes the whole list (even if other tabs had pushed it out), unseen in the
 * drawer, so the page goes on saving where it is read.
 */
export function clearRecent(keep?: RecentItem): void {
  const list = keep ? [keep] : [];
  const sids = list.map(r => r.sid).join();
  prefs.set('recent', list);
  // Same guards as pushRecent: delete only while storage still holds exactly this list (a failed write, or another
  // tab that pushed since, keeps every position its list needs).
  for (const k of prefs.keys()) {
    if (stored().map(r => r.sid).join() !== sids) return;
    if (k.startsWith('pos:') && k !== `pos:${keep?.sid}`) prefs.remove(k as `pos:${string}`);
  }
}
