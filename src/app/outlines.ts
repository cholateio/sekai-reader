// Official event outlines (data/tc-event-outlines.json, written by scripts/build_index.py). A separate chunk that
// only an event page loads, so the outlines do not grow the main script every visitor downloads (spec 2026-12-06).

let table: Promise<Record<string, string>> | null = null;

/** The event's official outline, or '' when it has none or the chunk fails to load (the page shows without it). */
export function eventOutline(id: number): Promise<string> {
  table ??= import('../../data/tc-event-outlines.json')
    .then(m => m.default as Record<string, string>)
    .catch(() => { table = null; return {}; });
  return table.then(t => t[String(id)] ?? '');
}
