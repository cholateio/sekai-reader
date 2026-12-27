// The episode JSON both build_episode.ts and rebuild_episodes.ts write. The pipeline's rebuild key hashes this file,
// src/scenario/ and data/chibi-index.json (EPISODE_PATHS in pipeline/run.ts), so changing any of them rebuilds
// every published episode once.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDefaultJapaneseParser } from 'budoux';
import { parseChibiCatalogue, type ChibiCatalogue } from '../src/scenario/chibi';
import { parseScenario, type Lang } from '../src/scenario/parse';
import type { Episode, RawScenario } from '../src/scenario/types';

export const CHIBI_INDEX = 'data/chibi-index.json';

/** Throws on a missing, malformed or empty catalogue: building without it would strip every chibi silently. */
export function loadChibis(path = CHIBI_INDEX): ChibiCatalogue {
  if (!existsSync(path)) throw new Error(`missing chibi catalogue ${path}`);
  const c = parseChibiCatalogue(readFileSync(path, 'utf8'));
  if (!c) throw new Error(`invalid or empty chibi catalogue ${path}`);
  return c;
}

const japanese = loadDefaultJapaneseParser();

/** Offsets where a phrase starts, per written line of `body`: iOS has no `word-break: auto-phrase`, so the reader
 *  cannot find Japanese phrases itself. The start of the body and of each written line are not listed. */
export function phraseStarts(body: string): number[] {
  const out: number[] = [];
  let at = 0;
  for (const row of body.split('\n')) {
    let o = at;
    for (const phrase of japanese.parse(row).slice(0, -1)) out.push(o += phrase.length);
    at += row.length + 1;
  }
  return out;
}

export function episodeOf(rawText: string, chibis: ChibiCatalogue, lang: Lang = 'tc'): Episode {
  const ep = parseScenario(JSON.parse(rawText) as RawScenario, chibis, lang);
  if (lang === 'jp') for (const l of ep.lines) {
    const br = phraseStarts(l.body);
    if (br.length) l.br = br;
  }
  return ep;
}

/** Speaker labels of `from` -> the same lines' labels in `to` (the same episode in the other language), so a
 *  storyboard whose `cast` was written from one script can be shown with the other. Null unless the two scripts
 *  have the same lines in the same order and the labels pair off one to one (a line unnamed on one side only, or
 *  two labels sharing one counterpart, is no pairing). */
export function speakerNames(from: Episode, to: Episode): Record<string, string> | null {
  if (from.lines.length !== to.lines.length) return null;
  const names: Record<string, string> = {};
  const back = new Map<string, string>();
  for (const [i, l] of from.lines.entries()) {
    const o = to.lines[i];
    if (o.r !== l.r || !l.who !== !o.who) return null;
    if (!l.who) continue;
    if (Object.hasOwn(names, l.who) ? names[l.who] !== o.who : back.has(o.who)) return null;
    names[l.who] = o.who;
    back.set(o.who, l.who);
  }
  return names;
}

export const rawPath = (raw: string, sid: string, lang: Lang) => join(raw, ...(lang === 'jp' ? ['jp'] : []), `${sid}.asset`);
export const episodePath = (pub: string, sid: string, lang: Lang) => join(pub, 'episodes', ...(lang === 'jp' ? ['jp'] : []), `${sid}.json`);

/** The published episode of one language. One storyboard serves both and names its `cast` in whichever script came
 *  first, so when the other language's script is here too the episode carries that script's speaker labels. */
export function publishedEpisode(raw: string, sid: string, chibis: ChibiCatalogue, lang: Lang): Episode {
  const ep = episodeOf(readFileSync(rawPath(raw, sid, lang), 'utf8'), chibis, lang);
  const other: Lang = lang === 'jp' ? 'tc' : 'jp';
  if (existsSync(rawPath(raw, sid, other))) ep.names = speakerNames(episodeOf(readFileSync(rawPath(raw, sid, other), 'utf8'), chibis, other), ep);
  return ep;
}
