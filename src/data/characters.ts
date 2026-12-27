import { TC_CHARS, type CharacterInfo } from '../app/catalog';

export type { CharacterInfo };

export const SIDE_COLOR = '#7b8496';

const byName = new Map<string, CharacterInfo>();
for (const c of TC_CHARS) {
  byName.set(c.given, c);
  if (c.first) byName.set(c.first + c.given, c);
}

/** Another language's names for the same characters (spec 2026-12-26): both spellings find one entry. */
export function aliasCharacters(chars: readonly { id: number; first: string; given: string }[]): void {
  const byId = new Map(TC_CHARS.map(c => [c.id, c]));
  for (const a of chars) {
    const c = byId.get(a.id);
    if (!c) continue;
    byName.set(a.given, c);
    if (a.first) byName.set(a.first + a.given, c);
  }
}

export function resolveCharacter(name: string): CharacterInfo | null {
  return byName.get(name.trim()) ?? null;
}

/** The speaker behind an off-panel voice: 「繪名的聲音」 → 繪名, 「未來的歌聲」 → 未來; other names unchanged. Only for
 *  plate colour and speaker side: cast.ts asks resolveCharacter, so a voice never gets a figure. */
export const voiceOf = (name: string): string => name.trim().replace(/(?:的(?:聲音|歌聲)|の(?:声|歌声))$/, '');

/** The main character a plate names: the speaker, the one behind a voice, or the 「…的＋name」 form (「年幼的一歌」). */
export function plateCharacter(name: string): CharacterInfo | null {
  const n = voiceOf(name);
  return resolveCharacter(n) ?? resolveCharacter(/[的の]([^的の、]+)$/.exec(n)?.[1] ?? '');
}

export function inkFor(hex: string): '#1b2130' | '#ffffff' {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? '#1b2130' : '#ffffff';
}

/** Name-plate fill for a character colour: 35% towards white, so the saturated ones do not glare and the dark
 *  plate text of comic.css (.np.own) keeps at least 4.5:1 on all 26 (tests/characters.test.ts). */
export function plateColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v: number) => Math.round(v + (255 - v) * 0.35).toString(16).padStart(2, '0');
  return `#${mix((n >> 16) & 255)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}
