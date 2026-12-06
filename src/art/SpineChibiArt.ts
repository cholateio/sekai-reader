// Spine chibis (spec 2026-11-18). Every figure renders as the static image, hidden (class WAIT, comic.css) so the
// reader never sees it turn into the animation (owner 2026-12-04); once the page has painted, the player module
// (and with it spine-webgl and the 2.3 MB skeleton) loads and swaps each image for an animated canvas of the same
// box. Anything missing (no chibi, no WebGL, a load error) shows the static image instead; reduced motion never hides it.
import { resolveCharacter } from '../data/characters';
import type { Line } from '../scenario/types';
import type { ArtRequest, ArtSize, CharacterArt } from './CharacterArt';
import { episodeKinds, type Kind } from './chibiPose';

/** req.chibi: the set to play, or just `v2_sd_NN` when only the character is known (the player then picks one of
 *  that character's deployed sets). */
export interface ChibiTarget { host: HTMLElement; img: HTMLImageElement; req: ArtRequest & { chibi: string }; size: ArtSize }
/** On a figure's host while its static image waits for the animation. */
export const WAIT = 'wait';
/** attach ignores a target whose chibi set is not available; dispose frees the WebGL context (idempotent);
 *  release puts every animated figure back to its static image first, then disposes. */
export interface ChibiPlayer { attach(t: ChibiTarget): void; dispose(): void; release(): void }
export interface ChibiSource {
  /** URL prefix the chibi files are served under (`/chibi`). */
  base: string;
  /** Sets whose atlas and texture are both deployed. */
  available: ReadonlySet<string>;
  /** Chibis the game never mirrors (catalogue `noflip`). */
  noflip: ReadonlySet<string>;
}
/** Loads the chibi source (the manifest's deployed sets) and the player module. */
export type PlayerLoader = (kinds: Map<string, Kind>, signal?: AbortSignal) => Promise<ChibiPlayer>;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class SpineChibiArt implements CharacterArt {
  private readonly kinds: Map<string, Kind>;
  private readonly pending: ChibiTarget[] = [];
  /** Every figure that could animate, so 效能模式 can be switched off again on the same page. */
  private readonly targets: ChibiTarget[] = [];
  private player: ChibiPlayer | null = null;
  private loading = false;
  private failed = false;

  /** signal: the page's lifetime; on abort the player is disposed, since iOS caps live WebGL contexts per page. */
  /** still: 效能模式, figures stay static images and nothing of the player is loaded until setStill(false). */
  constructor(private readonly fallback: CharacterArt, lines: Line[], private readonly load: PlayerLoader, private readonly signal?: AbortSignal, private still = false) {
    this.kinds = episodeKinds(lines);
    signal?.addEventListener('abort', () => { this.player?.dispose(); this.player = null; this.failed = true; this.pending.length = 0; }, { once: true });
  }

  render(req: ArtRequest, size: ArtSize): HTMLElement {
    const host = this.fallback.render(req, size);
    const img = host.querySelector<HTMLImageElement>('img.sd');
    // Only figures that already reserve the image box are upgraded, so the swap never moves the layout.
    const id = resolveCharacter(req.name)?.id;
    const chibi = req.chibi ?? (id ? `v2_sd_${String(id).padStart(2, '0')}` : undefined);
    if (this.failed || this.signal?.aborted || !img || !chibi || reducedMotion()) return host;
    const t: ChibiTarget = { host, img, req: { ...req, chibi }, size };
    this.targets.push(t);
    if (this.still) return host;
    host.classList.add(WAIT);
    if (this.player) this.player.attach(t);
    else { this.pending.push(t); this.start(); }
    return host;
  }

  /** Turns 效能模式 on (static images, player freed) or off (figures still on the page animate again). */
  setStill(still: boolean): void {
    if (still === this.still || this.failed || this.signal?.aborted) return;
    this.still = still;
    if (still) {
      this.player?.release();
      this.player = null;
      for (const t of this.pending.splice(0)) t.host.classList.remove(WAIT);
      return;
    }
    for (const t of this.targets) {
      if (!t.host.isConnected) continue;
      t.host.classList.add(WAIT);
      this.pending.push(t);
    }
    if (this.pending.length) this.start();
  }

  private start() {
    if (this.loading) return;
    this.loading = true;
    // After the first paint: the reader shows the static page at once and the player loads behind it.
    const go = () => {
      if (this.signal?.aborted) return;
      this.load(this.kinds, this.signal).then(p => {
        this.loading = false;
        // Left, or switched to 效能模式, while the player loaded: free it at once.
        if (this.signal?.aborted || this.still) { p.dispose(); return; }
        this.player = p;
        for (const t of this.pending.splice(0)) p.attach(t);
      }, err => {
        this.loading = false;
        this.failed = true;
        for (const t of this.pending.splice(0)) t.host.classList.remove(WAIT);
        if (!this.signal?.aborted) console.warn('chibi player unavailable, keeping static images', err);
      });
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0));
    else setTimeout(go, 0);
  }
}
