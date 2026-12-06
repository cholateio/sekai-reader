import { eventById } from './catalog';
import { prefs } from './storage';

// Favourites (owner, 2026-12-06): event ids, main-story chapters included (ids 9000+), newest first. Kept in
// this browser only; there is no account. Stored as `sekai-reader:fav`, a JSON array of those ids; the owner asked
// that a later release never empty it (2026-12-07), so the key, the format and the id scheme stay (AGENTS.md
// Constraints). Ids the index does not list today are kept in storage, only hidden.
function stored(): number[] {
  const v = prefs.get<unknown>('fav', []);
  return Array.isArray(v) ? [...new Set(v.filter((x): x is number => Number.isInteger(x)))] : [];
}

/** Favourite ids the current index still lists. */
export const favIds = (): number[] => stored().filter(id => eventById.has(id));

export const isFav = (id: number): boolean => stored().includes(id);

/** Returns the state storage now holds, so a failed write leaves the button as it was. */
export function toggleFav(id: number): boolean {
  const cur = stored();
  prefs.set('fav', cur.includes(id) ? cur.filter(x => x !== id) : [id, ...cur]);
  return isFav(id);
}
