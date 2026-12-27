import index from '../../data/tc-event-index.json';
import { t } from './lang';

/** `label`: a main-story chapter's own episode name (序幕, 第1章, ...); events have none. */
export type EpRef = [no: number, title: string, sid: string, label?: string];
export interface EventInfo {
  id: number; name: string; unit: string; type: string; date: string; bundle: string; color?: string; jp?: boolean;
  /** Featured (event-card) character ids; absent in indexes built before 2026-11-06. */
  chars?: number[];
  eps: EpRef[];
  /** Main-story chapters only (spec 2026-12-06): episode groups with their banner name, the unit SEKAI a VIRTUAL
   *  SINGER group is set in, and the official outline. */
  groups?: MainGroup[];
}
export interface MainGroup { banner: string; world: string | null; outline: string }
export interface CharacterInfo { id: number; first: string; given: string; unit: string; color: string }

export interface CatalogIndex { events: EventInfo[]; mains?: EventInfo[]; chars: CharacterInfo[]; built: string }

const TC_INDEX = index as unknown as CatalogIndex;
/** The TC character table whatever the language: src/data/characters.ts keys both languages' names on its entries. */
export const TC_CHARS = TC_INDEX.chars;

// The catalogue of the language shown (lang.ts). useIndex replaces all of it at once, so read these while
// rendering; a copy taken at module load would stay in the first language.
export let EVENTS: EventInfo[];
export let BUILT: string;
export let CHARS: CharacterInfo[];
export let charById: Map<number, CharacterInfo>;
export let UNITS: Record<string, [string, string]>;
/** Main-story chapters (spec 2026-12-06): event-shaped rows named after their unit. An id an event also uses is
 *  dropped, matching the pipeline and the publish gate (scripts/pipeline/state.ts mainsOf). */
export let MAINS: EventInfo[];
export let eventById: Map<number, EventInfo>;
let MAIN_IDS: Set<number>;
// Box number = how many times the banner character (first event card, `chars[0]`) has headlined
// an event of their own unit, oldest first (fan term 「繪名5箱」). Mixed events, World Link and
// cross-unit guest events (banner from another unit, e.g. #172) are not boxes and do not count.
let BOX: Map<number, number>;
// Box events of each unit, oldest first; a box event's 上一期／下一期 is the unit's previous/next box (owner,
// 2026-11-07: 真冬1箱 → 繪名1箱), not the event before/after it in the index.
let UNIT_BOXES: Map<string, EventInfo[]>;

/** null: back to the TC catalogue. Call after setShown: the mixed events' name follows the language. */
export function useIndex(other: CatalogIndex | null): void {
  const ix = other ?? TC_INDEX;
  EVENTS = ix.events;
  BUILT = ix.built;
  CHARS = ix.chars;
  charById = new Map(CHARS.map(c => [c.id, c]));
  UNITS = {
    light_sound: ['Leo/need', '#4455dd'], idol: ['MORE MORE JUMP！', '#88dd44'], street: ['Vivid BAD SQUAD', '#ee1166'],
    theme_park: ['Wonderlands×Showtime', '#ff9900'], school_refusal: ['25時、ナイトコードで。', '#884499'],
    piapro: ['VIRTUAL SINGER', '#33ccbb'], none: [t().unitNone, '#8a93a6'],
  };
  const eventIds = new Set(EVENTS.map(e => e.id));
  MAINS = (ix.mains ?? []).filter(m => !eventIds.has(m.id)).map(m => ({ ...m, name: unitOf(m.unit)[0] }));
  MAIN_IDS = new Set(MAINS.map(m => m.id));
  eventById = new Map([...EVENTS, ...MAINS].map(e => [e.id, e]));
  BOX = new Map();
  UNIT_BOXES = new Map();
  const count = new Map<number, number>();
  for (const e of [...EVENTS].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const banner = e.chars?.[0];
    if (e.unit === 'none' || e.type === 'world_bloom' || banner == null || charById.get(banner)?.unit !== e.unit) continue;
    const n = (count.get(banner) ?? 0) + 1;
    count.set(banner, n);
    BOX.set(e.id, n);
    UNIT_BOXES.set(e.unit, [...(UNIT_BOXES.get(e.unit) ?? []), e]);
  }
}

export const unitOf = (u: string) => UNITS[u] ?? UNITS.none;
export const unitShort = (u: string): string => t().unitShort[u] ?? u;
export const isMain = (e: { id: number }) => MAIN_IDS.has(e.id);
/** The banner a story's list row and page show: an event's home banner, a main-story chapter's first group banner. */
export const bannerOf = (e: EventInfo): string | null => (isMain(e) ? e.groups?.[0]?.banner ?? null : e.bundle);
useIndex(null);

// VIRTUAL SINGER's chapter visits each unit's SEKAI four episodes at a time; the scenario id names the unit.
const VS_WORLD: Record<string, string> = { leo: 'light_sound', mmj: 'idol', street: 'street', wonder: 'theme_park', nightcode: 'school_refusal' };
/** The unit whose SEKAI a VIRTUAL SINGER main-story episode is set in, or null. */
export const vsWorld = (sid: string): string | null => VS_WORLD[/^vs([a-z]+)_\d/.exec(sid)?.[1] ?? ''] ?? null;

/** 「第 3 話」 for an event episode; a main-story episode's own name (「序幕」「第 3 章」, VS ones led by the unit). */
export function epName(e: EventInfo, ep: EpRef): string {
  if (!isMain(e)) return t().epNo(ep[0]);
  const label = (ep[3] || '').replace(/^第(\d+)章$/, '第 $1 章') || t().epNo(ep[0]);
  const world = vsWorld(ep[2]);
  return world ? `${unitShort(world)} ${label}` : label;
}
/** Episode name plus its title, without saying 「序幕」 twice. */
export const epHeading = (e: EventInfo, ep: EpRef): string => {
  const name = epName(e, ep);
  return ep[1] && !name.endsWith(ep[1]) ? `${name} ${ep[1]}` : name;
};

export function boxNo(e: EventInfo): number | null {
  // Re-check the fields so a modified copy of an event (tests, future overrides) does not inherit the id's box.
  return e.unit === 'none' || e.type === 'world_bloom' || e.chars?.[0] == null ? null : (BOX.get(e.id) ?? null);
}
export function eventLabel(e: EventInfo): string {
  if (isMain(e)) return t().mainStory;
  if (e.type === 'world_bloom') return 'World Link';
  if (e.unit === 'none') return unitShort('none');
  const n = boxNo(e);
  const c = e.chars?.[0] != null ? charById.get(e.chars[0]) : undefined;
  return n == null || !c ? unitShort(e.unit) : t().box(c.given, n);
}
/** What readers call the event: `繪名5箱`, or `混活 #63` / `World Link #180` when there is no box. */
export function eventShort(e: EventInfo): string {
  if (isMain(e)) return t().mainShort(unitShort(e.unit));
  return boxNo(e) == null ? `${eventLabel(e)} #${e.id}` : eventLabel(e);
}
export function charsOf(e: EventInfo): CharacterInfo[] {
  return (e.chars ?? []).map(id => charById.get(id)).filter((c): c is CharacterInfo => !!c);
}
/** `prev` is older, `next` is newer. Box events step through their unit's boxes; other events use index order. */
export function neighbours(id: number): { prev: EventInfo | null; next: EventInfo | null } {
  const e = eventById.get(id);
  if (e && BOX.has(id)) {
    const chain = UNIT_BOXES.get(e.unit)!;
    const k = chain.indexOf(e);
    return { prev: chain[k - 1] ?? null, next: chain[k + 1] ?? null };
  }
  const i = EVENTS.findIndex(x => x.id === id);
  if (i < 0) return { prev: null, next: null };
  return { prev: EVENTS[i + 1] ?? null, next: EVENTS[i - 1] ?? null };
}
