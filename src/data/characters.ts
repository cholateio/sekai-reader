import { CHARS, type CharacterInfo } from '../app/catalog';

export type { CharacterInfo };

export const SIDE_COLOR = '#7b8496';

const byName = new Map<string, CharacterInfo>();
for (const c of CHARS) {
  byName.set(c.given, c);
  if (c.first) byName.set(c.first + c.given, c);
}

export function resolveCharacter(name: string): CharacterInfo | null {
  return byName.get(name.trim()) ?? null;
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
