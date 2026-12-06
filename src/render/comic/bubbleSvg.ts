import type { BubbleShape } from '../../storyboard/types';

export type Tail = 'l' | 'r' | 'c' | 'none';
/** w/h = text box size; pad = how far the SVG canvas extends past the text box on every side. */
export interface BubbleGeom { w: number; h: number; pad: number }
/** The speaker's figure in canvas coordinates; a tail then points at it instead of at a fixed corner. `room` caps how
 *  far the tip may drop below the bubble (the next stacked bubble starts there). */
export interface Aim { x: number; y: number; room?: number }
export interface DrawOpts { seed: number; stroke: string; radius: number; double?: boolean; aim?: Aim }

const NS = 'http://www.w3.org/2000/svg';
const INK_W = 2.5;
const TAIL_DROP = 12;
/** Longest aimed tail: stacked bubbles sit close, so a longer one would run under the next bubble. */
export const TAIL_MAX = 34;
const PHONE_FILL = '#eef1f6';
const DEFAULT_RADIUS = 18;

// Paths use absolute coordinates only so every "x,y" pair in `d` is a real canvas point.
const n1 = (v: number) => Math.round(v * 10) / 10;
const pt = (x: number, y: number) => `${n1(x)},${n1(y)}`;

function frame(g: BubbleGeom) {
  const x0 = g.pad - 3, y0 = g.pad - 3, x1 = g.w + g.pad + 3, y1 = g.h + g.pad + 3;
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

export function seeded(seed: number): () => number {
  let s = Math.abs(Math.floor(seed)) % 233280;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}

export function roundPath(g: BubbleGeom, radius: number): string {
  const { x0, y0, x1, y1 } = frame(g);
  const r = Math.min(radius, (y1 - y0) / 2, (x1 - x0) / 2);
  const A = (x: number, y: number) => `A${n1(r)},${n1(r)} 0 0 1 ${pt(x, y)}`;
  return `M${pt(x0 + r, y0)}L${pt(x1 - r, y0)}${A(x1, y0 + r)}L${pt(x1, y1 - r)}${A(x1 - r, y1)}`
    + `L${pt(x0 + r, y1)}${A(x0, y1 - r)}L${pt(x0, y0 + r)}${A(x0 + r, y0)}Z`;
}

export function cutPath(g: BubbleGeom): string {
  const { x0, y0, x1, y1 } = frame(g);
  const r = Math.min(18, (y1 - y0) / 2), teeth = 6, th = (y1 - y0) / teeth;
  let d = `M${pt(x0 + r, y0)}L${pt(x1 - 8, y0)}`;
  for (let k = 1; k <= teeth; k++) d += `L${pt(k % 2 ? x1 : x1 - 8, y0 + th * k)}`;
  d += `L${pt(x0 + r, y1)}A${n1(r)},${n1(r)} 0 0 1 ${pt(x0, y1 - r)}L${pt(x0, y0 + r)}A${n1(r)},${n1(r)} 0 0 1 ${pt(x0 + r, y0)}Z`;
  return d;
}

export function wobblePath(g: BubbleGeom, rnd: () => number): string {
  const { x0, y0, x1, y1 } = frame(g);
  const w = x1 - x0, h = y1 - y0, per = 2 * (w + h), n = 44, pts: string[] = [];
  for (let k = 0; k < n; k++) {
    const s = (per * k) / n;
    let x: number, y: number;
    if (s < w) { x = x0 + s; y = y0; } else if (s < w + h) { x = x1; y = y0 + s - w; }
    else if (s < 2 * w + h) { x = x1 - (s - w - h); y = y1; } else { x = x0; y = y1 - (s - 2 * w - h); }
    pts.push(pt(x + (rnd() - 0.5) * 5, y + (rnd() - 0.5) * 5));
  }
  return `M${pts.join('L')}Z`;
}

/**
 * Spiky outline that always contains the text box: valley points sit on the frame rectangle (corners included)
 * and every spike points outward from its side by 6–11px, so long lines can never poke out of the star.
 */
export function shoutPath(g: BubbleGeom, rnd: () => number): string {
  const { x0, y0, x1, y1 } = frame(g);
  const across = Math.max(2, Math.round((x1 - x0) / 30)), down = Math.max(1, Math.round((y1 - y0) / 30));
  const sides: { from: [number, number]; to: [number, number]; n: number; normal: [number, number] }[] = [
    { from: [x0, y0], to: [x1, y0], n: across, normal: [0, -1] },
    { from: [x1, y0], to: [x1, y1], n: down, normal: [1, 0] },
    { from: [x1, y1], to: [x0, y1], n: across, normal: [0, 1] },
    { from: [x0, y1], to: [x0, y0], n: down, normal: [-1, 0] },
  ];
  const pts: string[] = [];
  for (const { from, to, n, normal } of sides) {
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5 + (rnd() - 0.5) * 0.4) / n, len = 6 + rnd() * 5;
      pts.push(pt(from[0] + (to[0] - from[0]) * t + normal[0] * len, from[1] + (to[1] - from[1]) * t + normal[1] * len));
      const e = (k + 1) / n;
      pts.push(pt(from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e));
    }
  }
  return `M${pts.join('L')}Z`;
}

export function cloudCircles(g: BubbleGeom, rnd: () => number): { cx: number; cy: number; r: number }[] {
  const { x0, y0, x1, y1 } = frame(g);
  // Puffs run along a rectangle 6px inside the frame (not an inscribed ellipse) so the white body under them
  // covers the text box corners; the 6px inset keeps outer puffs within the canvas padding.
  const l = x0 + 6, t = y0 + 6, w = x1 - x0 - 12, h = y1 - y0 - 12, per = 2 * (w + h);
  const n = Math.max(10, Math.round((g.w / 2 + g.h / 2) / 7));
  return Array.from({ length: n }, (_, k) => {
    const s = (per * k) / n;
    let x: number, y: number;
    if (s < w) { x = l + s; y = t; } else if (s < w + h) { x = l + w; y = t + s - w; }
    else if (s < 2 * w + h) { x = l + w - (s - w - h); y = t + h; } else { x = l; y = t + h - (s - 2 * w - h); }
    return { cx: n1(x), cy: n1(y), r: n1(11 + rnd() * 6) };
  });
}

/**
 * Where an aimed tail leaves the bottom edge (bx) and its unit direction, or null when the figure is not below the
 * bubble (a close-up figure beside it): the fixed corner tail is used then.
 */
export function aimedTail(g: BubbleGeom, aim: Aim | undefined): { bx: number; ux: number; uy: number; len: number } | null {
  const { x0, x1, y1 } = frame(g);
  if (!aim || aim.y < y1 + TAIL_DROP) return null;
  const lo = x0 + 26, hi = Math.max(lo, x1 - 26);
  const bx = Math.min(hi, Math.max(lo, aim.x));
  const dx = aim.x - bx, dy = aim.y - y1, d = Math.hypot(dx, dy), uy = dy / d;
  // Painted points drop by at least half their distance (dropOf), so the room caps the length at that slope.
  const len = Math.min(TAIL_MAX, d - 6, (aim.room ?? Infinity) / Math.max(uy, MIN_SLOPE));
  return { bx, ux: dx / d, uy, len: Math.max(TAIL_DROP, len) };
}

const MIN_SLOPE = 0.5;
/** How far below the frame a point `k` along an aimed tail is painted: never flatter than MIN_SLOPE. */
function dropOf(uy: number, k: number): number {
  return k * Math.max(uy, MIN_SLOPE);
}

export function tailPath(tail: Tail, g: BubbleGeom, aim?: Aim): string | null {
  const { x0, x1, y1, cx } = frame(g);
  const tip = y1 + TAIL_DROP, base = y1 - 2;
  const a = tail === 'none' ? null : aimedTail(g, aim);
  if (a) {
    // A flat tail reads as part of the outline, so the tip always drops at least TAIL_DROP below the edge.
    const tx = a.bx + a.ux * a.len, ty = Math.max(y1 + dropOf(a.uy, a.len), tip);
    return `M${pt(a.bx - 9, base)}L${pt(tx, ty)}L${pt(a.bx + 9, base)}`;
  }
  if (tail === 'l') return `M${pt(x0 + 22, base)}L${pt(x0 + 12, tip)}L${pt(x0 + 40, base)}`;
  if (tail === 'r') return `M${pt(x1 - 40, base)}L${pt(x1 - 12, tip)}L${pt(x1 - 22, base)}`;
  if (tail === 'c') return `M${pt(cx - 10, base)}L${pt(cx, tip)}L${pt(cx + 10, base)}`;
  return null;
}

/** Redraws the bubble outline into `svg`, replacing whatever was there. The body element carries data-role="body". */
export function drawBubble(svg: SVGSVGElement, shape: BubbleShape, tail: Tail, g: BubbleGeom, opts: DrawOpts): void {
  svg.replaceChildren();
  const add = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.appendChild(el);
    return el;
  };
  const rnd = seeded(opts.seed);
  const ink = { stroke: opts.stroke, 'stroke-width': INK_W, 'stroke-linejoin': 'round' };
  const t = shape === 'box' || shape === 'cut' ? null : tailPath(tail, g, opts.aim);

  if (shape === 'cloud') {
    const { cx, x0, y0, x1, y1 } = frame(g);
    const cs = cloudCircles(g, rnd);
    for (const c of cs) add('circle', { cx: c.cx, cy: c.cy, r: c.r, fill: '#fff', ...ink });
    add('rect', { x: n1(x0 + 2), y: n1(y0 + 2), width: n1(x1 - x0 - 4), height: n1(y1 - y0 - 4), rx: 14, fill: '#fff', 'data-role': 'body' });
    for (const c of cs) add('circle', { cx: c.cx, cy: c.cy, r: n1(c.r - 1.3), fill: '#fff' });
    const a = tail === 'none' ? null : aimedTail(g, opts.aim);
    if (a) {
      // The far dot's painted bottom (centre drop + radius 3 + stroke 1) stays within the capped drop.
      const s = Math.max(a.uy, MIN_SLOPE), far = Math.max(5, a.len - 4 / s);
      for (const [k, r] of [[5, 5], [far, 3]] as const) {
        add('circle', { cx: n1(a.bx + a.ux * k), cy: n1(y1 + dropOf(a.uy, k)), r, fill: '#fff', ...ink, 'stroke-width': 2 });
      }
    } else if (tail !== 'none') {
      const tx = tail === 'r' ? x1 - 30 : tail === 'c' ? cx : x0 + 30, dir = tail === 'r' ? 1 : tail === 'c' ? 0 : -1;
      add('circle', { cx: n1(tx), cy: n1(y1 + 4), r: 5, fill: '#fff', ...ink, 'stroke-width': 2 });
      add('circle', { cx: n1(tx + dir * 10), cy: n1(y1 + 12), r: 3, fill: '#fff', ...ink, 'stroke-width': 2 });
    }
    return;
  }

  let d: string;
  const body: Record<string, string | number> = { fill: '#fff', ...ink, 'data-role': 'body' };
  if (shape === 'shout') {
    d = shoutPath(g, rnd);
    Object.assign(body, { 'stroke-width': 3, 'stroke-linejoin': 'miter' });
    if (opts.double) add('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 7, 'stroke-linejoin': 'miter' });
  } else if (shape === 'wobble') {
    d = wobblePath(g, rnd);
    body['stroke-linejoin'] = 'miter';
  } else if (shape === 'cut') {
    d = cutPath(g);
  } else {
    // opts.radius is the unit's round-bubble style; other rounded shapes keep their own radius.
    d = roundPath(g, shape === 'box' ? 2 : shape === 'phone' ? 8 : shape === 'round' ? opts.radius : DEFAULT_RADIUS);
    if (shape === 'phone') body.fill = PHONE_FILL;
    if (shape === 'whisper') Object.assign(body, { 'stroke-width': 2, 'stroke-dasharray': '7 5' });
  }
  const tailInk: Record<string, string | number> = shape === 'whisper' ? { 'stroke-width': 2, 'stroke-dasharray': '7 5' } : {};
  if (t) add('path', { d: t, fill: body.fill, ...ink, ...tailInk });
  add('path', { d, ...body });
  if (t) add('path', { d: t, fill: body.fill, stroke: 'none' });
  if (shape === 'phone') {
    const { x1, y0 } = frame(g);
    add('rect', { x: n1(x1 - 22), y: n1(y0 - 6), width: 14, height: 10, rx: 2, fill: opts.stroke });
  }
}
