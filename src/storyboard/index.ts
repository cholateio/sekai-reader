import type { Episode } from '../scenario/types';
import { autoBoard } from './auto';
import type { Storyboard } from './types';
import { validateStoryboard } from './validate';

export function resolveStoryboard(input: unknown, ep: Episode): Storyboard {
  if (input === null || input === undefined) return autoBoard(ep);
  const res = validateStoryboard(input, ep);
  if (res.ok) return inNamesOf(res.board, ep) ?? autoBoard(ep);
  console.warn(`storyboard for ${ep.sid} rejected, using rules`, res.errors);
  return autoBoard(ep);
}

/** The board with its `cast` in this episode's speaker labels: it may have been written from the same episode in
 *  the other language (Episode.names). Null when it names a cast that cannot be put into this language. A name that
 *  is a speaker label in neither script stays as written: committed boards older than the pipeline's cast gate
 *  (director.ts castErrors) carry a few, and they must keep rendering as they do today. */
function inNamesOf(board: Storyboard, ep: Episode): Storyboard | null {
  const names = ep.names;
  if (names === undefined) return board;
  const own = new Set(ep.lines.map(l => l.who));
  const foreign = (n: string) => !own.has(n) && (names === null || Object.hasOwn(names, n));
  if (!board.panels.some(p => p.cast?.some(foreign))) return board;
  if (names === null) return null;
  return { ...board, panels: board.panels.map(p => (p.cast ? { ...p, cast: p.cast.map(n => (foreign(n) ? names[n] : n)) } : p)) };
}

const SID = /^[a-z0-9_]+$/;

/**
 * Fetches the committed storyboard for one episode (served at /storyboards/{sid}.json by the Vite plugin in
 * vite.config.ts); undefined when there is none, so the caller falls back to the rule-based board. Dialogue
 * is never in a storyboard, only line numbers.
 */
export async function loadStoryboard(sid: string): Promise<unknown> {
  if (!SID.test(sid)) return undefined;
  try {
    const res = await fetch(`/storyboards/${sid}.json`);
    // Pages answers unknown paths with the SPA's index.html (200), so a body that is not JSON also means none.
    return res.ok ? ((await res.json()) as unknown) : undefined;
  } catch { return undefined; }
}
