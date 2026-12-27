// Who stands in a panel for a line. Only main characters get a figure; anyone else (side characters, 「？？？」,
// crowds) is named on the bubble instead (owner 2026-12-04: the name circles were cramped). A merged speaker
// 「杏、心羽、冬彌、洸太郎」 is split so each main character still appears.
import { resolveCharacter } from '../../data/characters';
import type { Episode, Line } from '../../scenario/types';

export interface Member {
  name: string;
  /** Spine chibi: the line's own, else the costume this character wears nearest this line in the episode. */
  chibi?: string;
}
export interface Speakers { figures: Member[]; named: string[] }

/** TC scripts join speakers with 「、」. Japanese ones use 「・」, which one name may also contain, so that split
 *  counts only when every part is a main character. */
export const splitSpeaker = (who: string): string[] => {
  const parts = (sep: string) => who.split(sep).map(s => s.trim()).filter(Boolean);
  const dotted = parts('・');
  return dotted.length > 1 && dotted.every(n => resolveCharacter(n)) ? dotted : parts('、');
};

export interface Cast {
  speakers(line: Line): Speakers;
  /** A storyboard cast name as a figure near line r, or null when that name gets none; nth picks among the
   *  costumes the character wears in the episode (two of the same character in one row). */
  member(name: string, r: number, nth?: number): Member | null;
}

export function castOf(ep: Episode): Cast {
  // Character id -> [r, chibi] of that character's single-speaker lines, in script order.
  const worn = new Map<number, [number, string][]>();
  for (const l of ep.lines) {
    const id = l.chibi ? resolveCharacter(l.who)?.id : undefined;
    if (id === undefined || !l.chibi) continue;
    const list = worn.get(id) ?? [];
    list.push([l.r, l.chibi]);
    worn.set(id, list);
  }
  /** Distinct costumes of `id` by distance from line r (earlier first on ties); the nth one, wrapping. */
  const near = (id: number, r: number, nth: number): string | undefined => {
    const byDistance = [...(worn.get(id) ?? [])].sort((a, b) => Math.abs(a[0] - r) - Math.abs(b[0] - r) || a[0] - b[0]);
    const distinct = [...new Set(byDistance.map(x => x[1]))];
    return distinct.length ? distinct[nth % distinct.length] : undefined;
  };
  const member = (name: string, r: number, nth = 0): Member | null => {
    const c = resolveCharacter(name);
    if (!c) return null;
    const chibi = near(c.id, r, nth);
    return chibi ? { name, chibi } : { name };
  };
  return {
    member,
    speakers(line) {
      if (!line.who) return { figures: [], named: [] };
      if (resolveCharacter(line.who)) {
        const m = member(line.who, line.r)!;
        return { figures: [line.chibi ? { name: line.who, chibi: line.chibi } : m], named: [] };
      }
      const figures: Member[] = [], named: string[] = [], seen = new Map<string, number>();
      for (const name of splitSpeaker(line.who)) {
        // 「鏡音連、鏡音連」: two of the same character, so each takes a different costume when the episode has one.
        const nth = seen.get(name) ?? 0;
        seen.set(name, nth + 1);
        const m = member(name, line.r, nth);
        if (m) figures.push(m);
        else named.push(name);
      }
      // Nothing resolved (「？？？」, a crowd): name the speaker exactly as the script spells it.
      return figures.length ? { figures, named } : { figures: [], named: [line.who] };
    },
  };
}
