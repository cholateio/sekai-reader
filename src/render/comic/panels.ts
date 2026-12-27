import type { CharacterArt, ArtSize } from '../../art/CharacterArt';
import { artRequest } from '../../art/CharacterArt';
import { plateCharacter, plateColor, resolveCharacter, SIDE_COLOR } from '../../data/characters';
import type { Episode, Line } from '../../scenario/types';
import { stripParen } from '../../scenario/text';
import type { Panel } from '../../storyboard/types';
import { h } from '../dom';
import { bubble, speakerKey, speakerSide, type Side } from './bubbles';
import { splitSpeaker, type Cast, type Member } from './cast';
import type { UnitFlavor } from './flavor';
import { insertCards } from './insert';
import { shapeFor } from './shape';

export interface PanelCtx {
  ep: Episode;
  lines: Map<number, Line>;
  art: CharacterArt;
  sides: ReturnType<typeof speakerSide>;
  cast: Cast;
  /** Called on every .pn element so later layers (backgrounds) can decorate it. */
  decorate(el: HTMLElement, p: Panel, part?: number): void;
  flavor?: UnitFlavor | null;
}

const colorOf = (name: string) => resolveCharacter(name)?.color ?? SIDE_COLOR;
/** A shout drops its quote marks only when it is one quote: 「嗯！」\n「當然！」 keeps them all. */
const unquote = (s: string) => (/^「[^「」]*」$/.test(s) ? s.slice(1, -1) : s);

/** Tags a figure with where it stands across the panel (comic.css meets a slanted bottom edge there) and whose
 *  it is (bubble tails aim at it, bubbles.ts). */
function placed(el: HTMLElement, who: string, side: Side): HTMLElement {
  el.classList.add(`at-${side}`);
  el.dataset.who = speakerKey(who);
  return el;
}

/** Member m of line x as a figure. A merged line's face and motion belong to one of its speakers, so its members
 *  take only the costume. */
function figure(ctx: PanelCtx, x: Line, m: Member, side: Side, size: ArtSize = 'sm'): HTMLElement {
  const own = m.name === x.who;
  const req = own ? { ...artRequest(x, side), chibi: m.chibi } : { name: m.name, face: '', motion: '', mood: null, side, chibi: m.chibi };
  if (!req.chibi) delete req.chibi;
  return placed(ctx.art.render(req, size), m.name, side);
}

/** All of the line's figures in a row. */
function row(ctx: PanelCtx, line: Line | undefined): HTMLElement[] {
  const ms = line ? ctx.cast.speakers(line).figures : [];
  return ms.map((m, k) => figure(ctx, line!, m, rowSide(k, ms.length)));
}

/** The line's first figure, for panels that show one (namePlates names the rest); null when it has none. */
function chip(ctx: PanelCtx, line: Line | undefined, side: Side, size: ArtSize = 'sm'): HTMLElement | null {
  const m = line && ctx.cast.speakers(line).figures[0];
  return line && m ? figure(ctx, line, m, side, size) : null;
}

/** Where the k-th of n figures in a row stands: the left half faces right, the right half left (to the middle). */
const rowSide = (k: number, n: number): Side => (k < Math.floor(n / 2) ? 'l' : n % 2 && k === (n - 1) / 2 ? 'c' : 'r');

/**
 * Where each speaker of a panel stands: the scene's side (speakerSide), except that when exactly two speakers share
 * one, the one met later in the scene crosses over for this panel only, figure and bubbles together (owner
 * 2026-12-06: two people on one side stacked their bubbles and the upper tail could not reach its speaker). With
 * three or more, two must share a side anyway, so the scene's sides stand. bubbles() and stage() both call this with
 * the same lines, so a figure and its bubbles never part.
 */
function panelSides(ctx: PanelCtx, L: Line[]): (name: string) => Side {
  const scene = (name: string) => ctx.sides.side(name);
  const who = [...new Map(L.filter(x => x.who).map(x => [speakerKey(x.who), x.who])).values()];
  // A merged line (「一歌、咲希」) is two people already, and its figures stand by their own names, not the label's.
  if (who.some(n => splitSpeaker(n).length > 1)) return scene;
  if (who.length !== 2 || scene(who[0]) !== scene(who[1])) return scene;
  const mover = speakerKey(ctx.sides.rank(who[0]) > ctx.sides.rank(who[1]) ? who[0] : who[1]);
  const across: Side = scene(who[0]) === 'l' ? 'r' : 'l';
  return name => (speakerKey(name) === mover ? across : scene(name));
}

function stage(ctx: PanelCtx, L: Line[]): HTMLElement | null {
  const sideOf = panelSides(ctx, L);
  const firsts = new Map<string, [Line, Member]>();
  for (const x of L) for (const m of ctx.cast.speakers(x).figures) {
    const key = `${speakerKey(m.name)}|${m.chibi ?? ''}`;
    if (!firsts.has(key)) firsts.set(key, [x, m]);
  }
  if (!firsts.size) return null;
  const byside = (s: Side) => [...firsts.values()].filter(([, m]) => sideOf(m.name) === s).map(([x, m]) => figure(ctx, x, m, s));
  return h('div', { class: 'stage' }, h('span', { class: 'side' }, byside('l')), h('span', { class: 'side' }, byside('r')));
}

/** Each bubble's speakers (in script order) and which of them have a figure at all; namePlates reads it once the
 *  panel is assembled and knows who it actually shows. */
const SPEAKERS = new WeakMap<HTMLElement, { names: string[]; figs: Set<string> }>();

/** A bubble for line `x` of panel `p`, with the shape from the rules (or the board's override). */
function bub(ctx: PanelCtx, p: Panel, x: Line, side: Side, extra = '', text?: string): HTMLElement {
  const { figures, named } = ctx.cast.speakers(x);
  const el = bubble(x, side, shapeFor(x, p, (p.l ?? []).indexOf(x.r), ctx.flavor), extra, text, figures[0]?.name);
  const names = figures.length || named.length ? [...new Set([...figures.map(m => m.name), ...named])] : [];
  SPEAKERS.set(el, { names, figs: new Set(figures.map(m => m.name)) });
  return el;
}

/** A speaker's run of stacked bubbles keeps one tail, on the last (owner 2026-12-06): an upper tail could only stub
 *  into the bubble below. A run is the whole speaker label (「一歌、真堂」 then 「一歌、咲希」 are two speakers),
 *  not data-who, which is only the figure a tail aims at. */
function oneTailPerRun(L: Line[], els: HTMLElement[]): HTMLElement[] {
  els.forEach((el, k) => {
    const next = L[k + 1];
    if (L[k].who && next && speakerKey(next.who) === speakerKey(L[k].who)) el.dataset.tail = 'none';
  });
  return els;
}

function bubbles(ctx: PanelCtx, p: Panel, L: Line[], extra = '', side?: Side): HTMLElement {
  const sideOf = panelSides(ctx, L);
  const els = L.map(x => bub(ctx, p, x, side ?? sideOf(x.who), extra));
  // Not where the figure stands beside the bubbles (a fixed side): each tail reaches it there.
  return h('div', { class: 'bubbles' }, side ? els : oneTailPerRun(L, els));
}

/**
 * Names every speaker a bubble's panel (or inset) does not show as a figure on a plate on that bubble: side
 * characters, 「？？？」, and main characters a one-figure panel had no room for. The plate is not data-r: the line
 * is the bubble text. A run of bubbles by the same speakers keeps only the first plate.
 */
function namePlates(box: HTMLElement) {
  let prev: { el: Element; who: string } | null = null;
  for (const bb of box.querySelectorAll<HTMLElement>('.bb')) {
    const info = SPEAKERS.get(bb);
    if (!info?.names.length) continue;
    const inset = bb.closest('.inset');
    const shown = new Set([...box.querySelectorAll<HTMLElement>('.cc')].filter(c => c.closest('.inset') === inset).map(c => c.dataset.who));
    // Monologue panels draw no figures, so every thinker there is named (owner 2026-12-05: anonymous clouds).
    const text = info.names.filter(n => !(info.figs.has(n) && shown.has(speakerKey(n)))).join('、');
    // Same plate is not enough: 「一歌、真堂」 then 「咲希、真堂」 both name 真堂 but are different speakers.
    const who = info.names.join('、');
    const run = prev?.el === bb.previousElementSibling && prev?.who === who;
    prev = { el: bb, who };
    if (!text || run) continue;
    bb.classList.add('named');
    const np = h('span', { class: 'np' }, text);
    // A main character's plate takes their colour, softened; merged and side speakers keep the grey of comic.css.
    // 「年幼的一歌」 and 「繪名的聲音」 take that character's colour too (plateCharacter).
    const color = plateCharacter(text)?.color;
    if (color) { np.classList.add('own'); np.style.setProperty('--plate', plateColor(color)); }
    bb.prepend(np);   // first, so a screen reader says who before what
  }
}

export function buildPanel(p: Panel, ctx: PanelCtx): HTMLElement {
  const L = (p.l ?? []).map(r => ctx.lines.get(r)).filter((x): x is Line => !!x);
  const caps = (p.caps ?? []).map(i => ctx.ep.scenes[i]).filter(Boolean);
  const tone = p.tone === 'serious' ? ' serious' : '';
  const pn = (cls: string, ...kids: Parameters<typeof h>[2][]) => {
    const el = h('div', { class: `pn ${cls}`.trim() }, ...kids);
    namePlates(el);
    ctx.decorate(el, p);
    return el;
  };
  const t = p.t === 'split' && L.length < 2 ? 'talk' : p.t;

  switch (t) {
    case 'trans':
      return h('div', { class: 'trans' }, caps.map(c => c.text).join('　'));
    case 'est': {
      const time = caps.find(c => c.time)?.time;
      return pn(`est ${p.tone ?? ''}`,
        caps.map(c => h('span', { class: 'cap' }, c.text)), time ? h('span', { class: 'cap' }, time) : null,
        p.sfx ? h('span', { class: 'sfx', 'aria-hidden': 'true' }, p.sfx) : null,
        L.length ? bubbles(ctx, p, L) : null, stage(ctx, L));
    }
    case 'insert':
      return pn('insert-pn', h('div', { class: 'fxl fx-wash', 'aria-hidden': 'true' }), insertCards(L));
    case 'close': {
      // The close-up figure always sits on the left of the grid, so tails point left.
      const fig = chip(ctx, L[0], 'l', 'lg');
      const el = pn(`closeup${fig ? '' : ' nofig'}${tone}`, fig, bubbles(ctx, p, L, '', 'l'));
      el.style.setProperty('--hue', colorOf(L[0]?.who ?? ''));
      // The marks sit on the figure's cheek; without a figure they would land on the bubble text.
      if (p.fx === 'blush' && fig) el.append(h('span', { class: 'fx blush', 'aria-hidden': 'true' }, '///'));
      return el;
    }
    case 'pop': {
      const el = pn('pop', bubbles(ctx, p, L, ' big'), stage(ctx, L));
      el.style.setProperty('--hue', colorOf(L[0]?.who ?? ''));
      if (p.fx === 'sparkle') el.append(h('span', { class: 'fx sparkle', 'aria-hidden': 'true' }, '✦ ✧ ✦'));
      return el;
    }
    case 'beat': {
      // Full-width short panel: figure on the speaker's side, bubble next to it, tone fills the far side.
      const sp = L[0] && ctx.sides.side(L[0].who) === 'r' ? 'r' : 'l';
      return pn(`beat beat-${sp}`, h('div', { class: `fxl fx-tone-${sp === 'l' ? 'r' : 'l'}`, 'aria-hidden': 'true' }),
        chip(ctx, L[0], sp), bubbles(ctx, p, L, '', sp));
    }
    case 'pair':
      return h('div', { class: 'pair' }, L.map((x, k) => {
        const side: Side = k ? 'r' : 'l';
        const el = h('div', { class: `pn half half-${side}` }, h('div', { class: 'bubbles' }, bub(ctx, p, x, side)),
          h('div', { class: `stage stage-${side}` }, chip(ctx, x, side)));
        namePlates(el);
        ctx.decorate(el, p, k);
        return el;
      }));
    case 'inset': {
      if (L.length < 2) return pn(`talk${tone}`, bubbles(ctx, p, L), stage(ctx, L));
      const big = L.slice(0, -1), last = L[L.length - 1];
      const small = h('div', { class: 'inset' }, bub(ctx, p, last, 'c'), h('div', { class: 'center' }, chip(ctx, last, 'c')));
      ctx.decorate(small, p, 2);
      // Two grid columns (comic.css): the inset is in flow so the panel grows to hold it and nothing sits under it.
      const main = h('div', { class: 'inset-main' }, caps.map(c => h('span', { class: 'cap' }, c.text)), bubbles(ctx, p, big), stage(ctx, big));
      return pn(`inset-pn${tone}`, main, small);
    }
    case 'split':
      return h('div', { class: 'split' }, L.map((x, k) => {
        const el = h('div', { class: 'pn half' }, bub(ctx, p, x, 'c'), h('div', { class: 'center' }, chip(ctx, x, 'c', 'md')));
        namePlates(el);
        ctx.decorate(el, p, k);
        return el;
      }));
    case 'impact':
      return pn('impact', p.sfx ? h('span', { class: 'sfx', 'aria-hidden': 'true' }, p.sfx) : null,
        // Every figure of the line: 「鏡音連、鏡音連」 is two of him meeting.
        oneTailPerRun(L, L.map(x => bub(ctx, p, x, 'c', ' huge'))), h('div', { class: 'center cast' }, row(ctx, L[0])));
    case 'reveal': {
      const x = L[0];
      const m = x ? (p.big === 'num' ? x.body.match(/\d[\d,]{2,}/) : p.big === 'quote' ? x.body.match(/「([^」]+)」/) ?? x.body.match(/『([^』]+)』/) : null) : null;
      const big = m ? (m[1] ?? m[0]) : '';
      return pn('reveal', big ? h('div', { class: 'bigtxt', 'aria-hidden': 'true' }, big) : null,
        oneTailPerRun(L, L.map(y => bub(ctx, p, y, 'c', ' small'))), chip(ctx, x, 'c'));
    }
    case 'shout': {
      const r = L[0]?.r ?? 0;
      // Board casts can merge names too (「笑夢、穗波」).
      const names = p.cast?.length ? p.cast.flatMap(splitSpeaker) : [...new Set(L.flatMap(x => x.who ? splitSpeaker(x.who) : []))];
      // Figures only for names that get one; the rest are named on the bubbles.
      const members = names.map((n, k) => ctx.cast.member(n, r, names.slice(0, k).filter(o => o === n).length)).filter((m): m is Member => !!m);
      const none = { r, who: '' } as Line;
      return pn('shout-pn', h('div', { class: 'shout-wrap' },
        oneTailPerRun(L, L.map(x => bub(ctx, p, x, 'c', ' huge', unquote(x.body))))),
        // A row of figures: the left half faces right, the right half faces left (towards the middle).
        h('div', { class: 'cast' }, members.map((m, k) => figure(ctx, none, m, rowSide(k, members.length)))));
    }
    case 'mono': {
      // No figures here, so a tail would point at nobody: the plate names the thinker (owner 2026-12-06: one
      // thinker's tails pointing left then right read as two people). One thinker's run keeps its side, the side
      // flips only when the thinker changes (narration never counts), and a panel of one thinker is centred.
      const thinkers = new Set(L.filter(x => x.who).map(x => speakerKey(x.who)));
      let side: Side = thinkers.size < 2 ? 'c' : 'l', last = '';
      return pn('mono', h('div', { class: 'bubbles' }, L.map(x => {
        const key = x.who ? speakerKey(x.who) : '';
        if (key && thinkers.size > 1) {
          if (last && key !== last) side = side === 'l' ? 'r' : 'l';
          last = key;
        }
        const el = bub(ctx, p, x, side, '', x.who ? stripParen(x.body) : x.body);
        el.dataset.tail = 'none';
        return el;
      })));
    }
    case 'sfx':
      return pn(`sfx-pn${tone}`, h('span', { class: 'sfx ink', 'aria-hidden': 'true' }, p.sfx ?? ''),
        L.length ? bubbles(ctx, p, L) : null, stage(ctx, L));
    default:
      return pn(`talk${p.wide ? ' wide' : ''}${tone}`, bubbles(ctx, p, L), stage(ctx, L));
  }
}
