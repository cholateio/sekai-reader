import index from '../../data/tc-event-index.json';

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

export const EVENTS = index.events as unknown as EventInfo[];
export const BUILT = index.built as string;
export const CHARS = index.chars as CharacterInfo[];
export const charById = new Map(CHARS.map(c => [c.id, c]));

export const UNITS: Record<string, [string, string]> = {
  light_sound: ['Leo/need', '#4455dd'], idol: ['MORE MORE JUMP！', '#88dd44'], street: ['Vivid BAD SQUAD', '#ee1166'],
  theme_park: ['Wonderlands×Showtime', '#ff9900'], school_refusal: ['25時、ナイトコードで。', '#884499'],
  piapro: ['VIRTUAL SINGER', '#33ccbb'], none: ['混合活動', '#8a93a6'],
};
export const unitOf = (u: string) => UNITS[u] ?? UNITS.none;
export const UNIT_SHORT: Record<string, string> = {
  light_sound: 'L/n', idol: 'MMJ', street: 'VBS', theme_park: 'WxS', school_refusal: '25時', piapro: 'VS', none: '混活',
};

// Main-story chapters (spec 2026-12-06): event-shaped rows named after their unit. An id an event also uses is
// dropped, matching the pipeline and the publish gate (scripts/pipeline/state.ts mainsOf).
const EVENT_IDS = new Set(EVENTS.map(e => e.id));
export const MAINS: EventInfo[] = ((index as { mains?: unknown[] }).mains as EventInfo[] | undefined ?? [])
  .filter(m => !EVENT_IDS.has(m.id)).map(m => ({ ...m, name: unitOf(m.unit)[0] }));
const MAIN_IDS = new Set(MAINS.map(m => m.id));
export const isMain = (e: { id: number }) => MAIN_IDS.has(e.id);
export const eventById = new Map([...EVENTS, ...MAINS].map(e => [e.id, e]));
/** The banner a story's list row and page show: an event's home banner, a main-story chapter's first group banner. */
export const bannerOf = (e: EventInfo): string | null => (isMain(e) ? e.groups?.[0]?.banner ?? null : e.bundle);

// VIRTUAL SINGER's chapter visits each unit's SEKAI four episodes at a time; the scenario id names the unit.
const VS_WORLD: Record<string, string> = { leo: 'light_sound', mmj: 'idol', street: 'street', wonder: 'theme_park', nightcode: 'school_refusal' };
/** The unit whose SEKAI a VIRTUAL SINGER main-story episode is set in, or null. */
export const vsWorld = (sid: string): string | null => VS_WORLD[/^vs([a-z]+)_\d/.exec(sid)?.[1] ?? ''] ?? null;

/** 「第 3 話」 for an event episode; a main-story episode's own name (「序幕」「第 3 章」, VS ones led by the unit). */
export function epName(e: EventInfo, ep: EpRef): string {
  if (!isMain(e)) return `第 ${ep[0]} 話`;
  const label = (ep[3] || '').replace(/^第(\d+)章$/, '第 $1 章') || `第 ${ep[0]} 話`;
  const world = vsWorld(ep[2]);
  return world ? `${UNIT_SHORT[world]} ${label}` : label;
}
/** Episode name plus its title, without saying 「序幕」 twice. */
export const epHeading = (e: EventInfo, ep: EpRef): string => {
  const name = epName(e, ep);
  return ep[1] && !name.endsWith(ep[1]) ? `${name} ${ep[1]}` : name;
};

// Box number = how many times the banner character (first event card, `chars[0]`) has headlined
// an event of their own unit, oldest first (fan term 「繪名5箱」). Mixed events, World Link and
// cross-unit guest events (banner from another unit, e.g. #172) are not boxes and do not count.
const BOX = new Map<number, number>();
{
  const count = new Map<number, number>();
  for (const e of [...EVENTS].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const banner = e.chars?.[0];
    if (e.unit === 'none' || e.type === 'world_bloom' || banner == null || charById.get(banner)?.unit !== e.unit) continue;
    const n = (count.get(banner) ?? 0) + 1;
    count.set(banner, n);
    BOX.set(e.id, n);
  }
}
export function boxNo(e: EventInfo): number | null {
  // Re-check the fields so a modified copy of an event (tests, future overrides) does not inherit the id's box.
  return e.unit === 'none' || e.type === 'world_bloom' || e.chars?.[0] == null ? null : (BOX.get(e.id) ?? null);
}
export function eventLabel(e: EventInfo): string {
  if (isMain(e)) return '主線劇情';
  if (e.type === 'world_bloom') return 'World Link';
  if (e.unit === 'none') return '混活';
  const n = boxNo(e);
  const c = e.chars?.[0] != null ? charById.get(e.chars[0]) : undefined;
  return n == null || !c ? (UNIT_SHORT[e.unit] ?? e.unit) : `${c.given}${n}箱`;
}
/** What readers call the event: `繪名5箱`, or `混活 #63` / `World Link #180` when there is no box. */
export function eventShort(e: EventInfo): string {
  if (isMain(e)) return `${UNIT_SHORT[e.unit] ?? e.unit} 主線`;
  return boxNo(e) == null ? `${eventLabel(e)} #${e.id}` : eventLabel(e);
}
export function charsOf(e: EventInfo): CharacterInfo[] {
  return (e.chars ?? []).map(id => charById.get(id)).filter((c): c is CharacterInfo => !!c);
}
// Box events of each unit, oldest first; a box event's 上一期／下一期 is the unit's previous/next box (owner,
// 2026-11-07: 真冬1箱 → 繪名1箱), not the event before/after it in the index.
const UNIT_BOXES = new Map<string, EventInfo[]>();
for (const e of [...EVENTS].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
  if (BOX.has(e.id)) UNIT_BOXES.set(e.unit, [...(UNIT_BOXES.get(e.unit) ?? []), e]);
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
