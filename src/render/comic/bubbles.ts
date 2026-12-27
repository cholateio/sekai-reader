import { resolveCharacter, voiceOf } from '../../data/characters';
import type { Line } from '../../scenario/types';
import type { BubbleShape } from '../../storyboard/types';
import { h } from '../dom';
import { drawBubble, TAIL_MAX, type Aim, type Tail } from './bubbleSvg';

export type Side = 'l' | 'r' | 'c';

/** One key per character however the script spells the name; bubbles and figures carry it as data-who. A voice
 *  (「繪名的聲音」) shares its character's key, so it keeps her side and a tail aims at her figure if she is shown. */
export const speakerKey = (name: string): string => {
  const n = voiceOf(name);
  return String(resolveCharacter(n)?.id ?? n);
};

/** side: where a speaker stands in the scene, left and right by first appearance. rank: that first-appearance order
 *  (assigning a side if the speaker has none yet). reset at a scene change. */
export function speakerSide(): { side(name: string): Side; rank(name: string): number; reset(): void } {
  let order = new Map<string, number>();
  const rank = (name: string): number => {
    const key = speakerKey(name);
    let k = order.get(key);
    if (k === undefined) { k = order.size; order.set(key, k); }
    return k;
  };
  return {
    side: (name: string): Side => (!name ? 'c' : rank(name) % 2 ? 'r' : 'l'),
    rank,
    reset() { order = new Map(); },
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const PAD = 16;
const INK = '#14161b';
const TAILLESS: ReadonlySet<BubbleShape> = new Set(['box', 'cut', 'shout']);

/**
 * Text lives in normal DOM (.bt); the outline is an SVG (.bo) behind it, drawn later by fitBubbles once the
 * text box has a size. Tests count data-r, so the SVG must never carry text.
 */
/** aimAt: whose figure the tail aims at (the line's speaker by default; one member of a merged speaker). */
export function bubble(line: Line, side: Side, shape: BubbleShape, extra = '', text: string = line.body, aimAt: string = line.who): HTMLElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'bo');
  svg.setAttribute('aria-hidden', 'true');
  return h('div', {
    class: `bb bb-${shape} ${side}${extra}`, 'data-r': line.r, 'data-seed': line.r,
    'data-tail': TAILLESS.has(shape) ? 'none' : side, 'data-who': aimAt ? speakerKey(aimAt) : null,
  }, svg, phrased(line, text) ?? h('span', { class: 'bt' }, text));
}

/** The text with a break opportunity at each phrase start and nowhere else (.bt.ph in comic.css). `text` is the
 *  body or a part of it (quote marks or thought parens dropped); anything else is left to wrap as usual. */
function phrased(line: Line, text: string): HTMLElement | null {
  const at = line.br?.length ? line.body.indexOf(text) : -1;
  if (at < 0) return null;
  const kids: (string | HTMLElement)[] = [];
  let from = 0;
  for (const o of line.br!) {
    const cut = o - at;
    if (cut <= from || cut >= text.length) continue;
    kids.push(text.slice(from, cut), h('wbr'));
    from = cut;
  }
  return h('span', { class: 'bt ph' }, kids, text.slice(from));
}

export interface FitOpts { stroke?: string; roundRadius?: number }

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Panels whose figure stands beside the bubbles, not under them: their tails keep the fixed side. */
const BESIDE = '.closeup, .beat';

/**
 * The speaker's figure in the same panel (or the same inset), as a point near its head in the bubble's SVG canvas
 * coordinates, so the tail tells who is talking when a panel shows several people. Undefined without one.
 */
function aimOf(bb: HTMLElement): Aim | undefined {
  const who = bb.dataset.who;
  if (!who || bb.dataset.tail === 'none' || bb.closest(BESIDE)) return undefined;
  const inset = bb.closest('.inset'), box = inset ?? bb.closest('.pn');
  if (!box) return undefined;
  const fig = [...box.querySelectorAll<HTMLElement>('.cc')].find(c => c.dataset.who === who && c.closest('.inset') === inset);
  if (!fig) return undefined;
  const b = bb.getBoundingClientRect(), f = fig.getBoundingClientRect();
  if (!b.width || !f.width) return undefined;
  // Frames are drawn 3px outside their boxes (bubbleSvg frame()): this frame ends at b.bottom + 3 and the next
  // stacked one starts at next.top - 3; 2px more keeps the tip clear of that outline's stroke.
  // Only a bubble that is under the tail caps it. The tail's footprint mirrors aimedTail (bubbleSvg.ts): it leaves
  // the frame's bottom edge at most 23px in from a corner and runs at most TAIL_MAX along the line to the head;
  // 12px more covers its base and stroke.
  const next = bb.nextElementSibling?.classList.contains('bb') ? bb.nextElementSibling.getBoundingClientRect() : null;
  const fx = f.left + f.width / 2, fy = f.top + f.height * 0.2;
  const s = Math.min(Math.max(b.left + 23, fx), Math.max(b.left + 23, b.right - 23));
  const d = Math.hypot(fx - s, fy - (b.bottom + 3)) || 1;
  const e = s + ((fx - s) / d) * Math.min(TAIL_MAX, Math.max(0, d - 6));
  const under = !!next && next.height > 0 && next.left - 3 < Math.max(s, e) + 12 && next.right + 3 > Math.min(s, e) - 12;
  const room = under ? Math.max(0, next!.top - 3 - (b.bottom + 3) - 2) : undefined;
  return { x: round1(fx - b.left + PAD), y: round1(f.top + f.height * 0.2 - b.top + PAD), room };
}

/**
 * A name plate wider than its bubble stuck out past it and was cut by the frame (「年幼的一歌」 on 「嗯！」): the
 * bubble is at least as wide as its plate plus the 12px the plate sits in from each end. All widths are read
 * before any is written, so this costs one layout, not one per bubble. It changes wrapping, so the comic runs it
 * before measuring panel heights (index.ts snapRows).
 */
export function fitPlates(root: ParentNode): void {
  const plates = [...root.querySelectorAll<HTMLElement>('.bb > .np')].map(np => [np.parentElement!, np.offsetWidth] as const);
  for (const [bb, w] of plates) if (w) bb.style.minWidth = `min(${w + 24}px, 100%)`;
}

/** (Re)draws every bubble outline under `root` from its current layout size; zero-size bubbles are skipped. */
export function fitBubbles(root: ParentNode, opts: FitOpts = {}): void {
  fitPlates(root);
  for (const bb of root.querySelectorAll<HTMLElement>('.bb')) {
    const svg = bb.querySelector<SVGSVGElement>('svg.bo');
    if (!svg) continue;
    // offset* is the untransformed layout size: the impact entry animation scales bubbles while they scroll in,
    // and getBoundingClientRect would report the shrunken box. jsdom has no layout, so fall back to the rect.
    const rect = bb.getBoundingClientRect();
    const width = bb.offsetWidth || rect.width, height = bb.offsetHeight || rect.height;
    if (!width || !height) continue;
    const w = round1(width), hgt = round1(height);
    svg.setAttribute('viewBox', `0 0 ${round1(w + 2 * PAD)} ${round1(hgt + 2 * PAD)}`);
    svg.setAttribute('width', String(round1(w + 2 * PAD)));
    svg.setAttribute('height', String(round1(hgt + 2 * PAD)));
    svg.style.left = svg.style.top = `-${PAD}px`;
    const shape = ([...bb.classList].find(c => c.startsWith('bb-'))?.slice(3) ?? 'round') as BubbleShape;
    drawBubble(svg, shape, (bb.dataset.tail ?? 'none') as Tail, { w, h: hgt, pad: PAD }, {
      seed: Number(bb.dataset.seed ?? 0), stroke: opts.stroke ?? INK, radius: opts.roundRadius ?? 18,
      double: bb.classList.contains('huge'), aim: aimOf(bb),
    });
  }
}
