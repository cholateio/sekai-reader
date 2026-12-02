// Spine chibis (spec 2026-11-18, phase 4): the deployed sets come from manifest.json (`chibis`, written by
// scripts/manifest.ts from assets/public/chibi), the files from /chibi/, the player from a dynamic import.
import type { Manifest } from '../../app/load';
import type { Kind } from '../chibiPose';
import type { ChibiPlayer } from '../SpineChibiArt';

export async function loadPlayer(m: Manifest, kinds: Map<string, Kind>, signal?: AbortSignal): Promise<ChibiPlayer> {
  if (!m.chibis?.length) throw new Error('no chibi sets deployed');
  const { createPlayer, UPPER, HEADROOM } = await import('./player');
  let framing = { upper: UPPER, headroom: HEADROOM };
  if (import.meta.env.DEV) {
    // Framing knobs for trying sizes on the dev server: ?upper=0.75&headroom=0.05 before the #route.
    const q = new URLSearchParams(location.search);
    const num = (k: string, d: number) => { const v = Number(q.get(k)); return q.has(k) && Number.isFinite(v) && v > 0 && v <= 1 ? v : d; };
    framing = { upper: num('upper', UPPER), headroom: num('headroom', HEADROOM) };
  }
  return createPlayer({ base: '/chibi', available: new Set(m.chibis), noflip: new Set(m.chibiNoflip ?? []) }, kinds, framing, signal);
}
