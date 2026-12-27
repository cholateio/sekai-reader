// Official event outlines (data/{tc,jp}-event-outlines.json, written by scripts/build_index.py). A separate chunk that
// only an event page loads, so the outlines do not grow the main script every visitor downloads (spec 2026-12-06).

import { lang, type Lang } from './lang';

const tables: Partial<Record<Lang, Promise<Record<string, string>>>> = {};
const LOAD: Record<Lang, () => Promise<{ default: unknown }>> = {
  tc: () => import('../../data/tc-event-outlines.json'),
  jp: () => import('../../data/jp-event-outlines.json'),
};

/** The event's official outline, or '' when it has none or the chunk fails to load (the page shows without it). */
export function eventOutline(id: number): Promise<string> {
  const l = lang();
  const table = tables[l] ??= LOAD[l]().then(m => m.default as Record<string, string>)
    .catch((): Record<string, string> => { delete tables[l]; return {}; });
  return table.then(o => o[String(id)] ?? '');
}
