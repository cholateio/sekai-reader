import type { CharacterArt } from '../../art/CharacterArt';
import type { Episode } from '../../scenario/types';
import type { Cam, Panel, Storyboard } from '../../storyboard/types';
import { h } from '../dom';
import { fitBubbles, fitPlates, speakerSide, type FitOpts } from './bubbles';
import { backgroundLayer, camFor, panelBg } from './background';
import type { UnitFlavor } from './flavor';
import { applyEdges } from './layout';
import { castOf } from './cast';
import { buildPanel, type PanelCtx } from './panels';
import './comic.css';

export interface ComicOptions {
  bgUrl: (id: string) => string | null; unit?: UnitFlavor | null;
  /** The page's lifetime (pageSignal): aborting it stops the font and resize watchers so a left comic can be freed. */
  signal?: AbortSignal;
}

export function renderComic(ep: Episode, board: Storyboard, art: CharacterArt, opts: ComicOptions): HTMLElement {
  const out = h('div', { class: 'comic' });
  const ctx: PanelCtx = {
    ep, art, lines: new Map(ep.lines.map(l => [l.r, l])), sides: speakerSide(), cast: castOf(ep),
    decorate: () => {},
    flavor: opts.unit ?? null,
  };
  if (opts.unit) {
    out.classList.add('has-unit');
    out.style.setProperty('--unit', opts.unit.accent);
  }
  let rows = 0;
  let afterTrans = false;
  let lastBg: string | null = ep.firstBg;
  let shot = 0;
  for (const p of board.panels) {
    if (p.t === 'trans') ctx.sides.reset();
    const sceneStart = p.t === 'est' && rows > 0 && !afterTrans;
    if (sceneStart) ctx.sides.reset();
    if (p.t === 'est') shot = 0;
    const bgId = panelBg(p, ep, lastBg);
    lastBg = bgId ?? lastBg;
    const url = bgId ? opts.bgUrl(bgId) : null;
    const cam = camFor(p, shot);
    ctx.decorate = (el, _p, part) => decorate(el, url, part === undefined ? cam : splitCam(part, p.cam), p, part !== undefined);
    const el = buildPanel(p, ctx);
    if (opts.unit && GLYPH_PANELS.has(p.t)) el.append(h('span', { class: 'glyph', 'aria-hidden': 'true' }, opts.unit.glyph));
    el.dataset.edge = String(p.edge ?? 0);
    if (sceneStart) el.classList.add('scene-start');
    out.append(el);
    rows++;
    shot++;
    afterTrans = p.t === 'trans';
  }
  applyEdges(out);
  const fit = opts.unit ? { roundRadius: opts.unit.roundRadius } : {};
  watchBubbles(out, fit, opts.signal);
  REFIT.set(out, () => relayout(out, fit));
  return out;
}

const REFIT = new WeakMap<HTMLElement, () => void>();

/** Redraws a rendered comic's bubble outlines now, after a change the width watcher cannot see (the text size). */
export function refitComic(root: HTMLElement): void {
  REFIT.get(root)?.();
}

// Bubble outlines need real layout sizes, which only exist once the comic is mounted; redraw after
// web fonts load and whenever the comic's width changes.
/**
 * Rounds every framed panel's (and transition card's) height up to a whole pixel. Text makes heights fractional
 * (line-height 1.55) and the fractions add up down the page: a row then starts between device pixels and both
 * edges of its seam blur, so the 10px of paper between rows reads as 9 (check_layout seams). All heights are read
 * before any is written (one layout); earlier snaps are cleared first so a new width or text size measures afresh.
 */
function snapRows(root: HTMLElement): void {
  const pns = [...root.querySelectorAll<HTMLElement>(':scope > .trans, .pw > .pn')];
  for (const p of pns) p.style.minHeight = '';
  const hs = pns.map(p => p.getBoundingClientRect().height);
  pns.forEach((p, i) => { if (hs[i] % 1 > 0.01) p.style.minHeight = `${Math.ceil(hs[i])}px`; });
}

/** Everything that changes wrapping first (plate widths), then whole-pixel heights, then outlines from that layout. */
function relayout(root: HTMLElement, opts: FitOpts): void {
  fitPlates(root);
  snapRows(root);
  fitBubbles(root, opts);
}

function watchBubbles(root: HTMLElement, opts: FitOpts, signal?: AbortSignal): void {
  const fit = () => relayout(root, opts);
  fit();
  const fonts = document.fonts;
  if (fonts) {
    fonts.ready.then(fit).catch(() => {});
    // The font stylesheet is not render-blocking (index.html), so faces can arrive after `ready` settles.
    // A global listener would keep the comic alive, so it is only added with a page signal to remove it.
    if (signal && !signal.aborted) fonts.addEventListener?.('loadingdone', () => { if (root.isConnected) fit(); }, { signal });
  }
  if (typeof ResizeObserver !== 'undefined') {
    let lastWidth = -1;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width ?? 0;
      if (w !== lastWidth) { lastWidth = w; fit(); }
    });
    ro.observe(root);
    signal?.addEventListener('abort', () => ro.disconnect(), { once: true });
  }
}

const GLYPH_PANELS = new Set(['est', 'shout', 'impact']);

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
// part 0/1 = left/right half of split and pair panels; part 2 = the small inset frame.
const splitCam = (part: number, cam?: Cam): Cam => part === 2
  ? { focus: cam?.focus ?? [0.75, 0.6], zoom: 2, blur: 2 }
  : cam
    ? { ...cam, focus: [clamp01(cam.focus[0] + (part ? 0.25 : -0.25)), cam.focus[1]] }
    : { focus: [part ? 0.78 : 0.22, 0.6], zoom: 1.6, blur: 2 };

// Full-panel effect layers per panel type (spec: 加重表現); they sit between the background and the content.
const FX_LAYER: Partial<Record<Panel['t'], string>> = {
  pop: 'fx-speed', impact: 'fx-focus', reveal: 'fx-flash', shout: 'fx-flash', mono: 'fx-wash',
};

/** Sub-frames (split/pair halves, the inset) get the background and tone, but not the panel-type effect layer. */
function decorate(el: HTMLElement, url: string | null, cam: Cam | null, p: Panel, sub: boolean): void {
  const layers: HTMLElement[] = [];
  if (url && cam) {
    el.classList.add('has-bg');
    const bgl = backgroundLayer(url, cam);
    if (p.t === 'impact' && !sub) bgl.classList.add('dark');
    layers.push(bgl);
    if (el.classList.contains('closeup') || el.classList.contains('pop')) layers.push(h('div', { class: 'tint', 'aria-hidden': 'true' }));
  } else if (p.t !== 'impact' || sub) {
    el.classList.add('paper');
  }
  const fx = !sub && FX_LAYER[p.t];
  if (fx) layers.push(h('div', { class: `fxl ${fx}`, 'aria-hidden': 'true' }));
  if (p.tone === 'serious') layers.push(h('div', { class: 'fxl fx-vignette', 'aria-hidden': 'true' }));
  el.prepend(...layers);
}
