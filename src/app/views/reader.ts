import { StaticChibiArt } from '../../art/StaticChibiArt';
import { SpineChibiArt } from '../../art/SpineChibiArt';
import { isLite, onLite } from '../lite';
import { renderComic } from '../../render/comic';
import type { UnitFlavor } from '../../render/comic/flavor';
import { h } from '../../render/dom';
import type { Episode } from '../../scenario/types';
import type { Storyboard } from '../../storyboard/types';
import type { Manifest } from '../load';
import { prefs } from '../storage';
import { navLink, pageSignal, siteHeader } from './common';

export interface ReaderCtx {
  /** Episode name and title, e.g. 「第 3 話 標題」. */
  title: string;
  /** Episode name alone (「第 3 話」, 「序幕」, 「第 3 章」) for the end mark; defaults to the title's 「第 N 話」. */
  name?: string;
  /** A main-story chapter (spec 2026-12-06): its list is 「主線的話數列表」. */
  main?: boolean;
  sub: string;
  back: string;
  manifest: Manifest;
  /** Neighbouring episodes in the same event; href (a complete `#…`) is null when not available yet.
   *  Only `next` is shown (end of the page); the drawer has no episode stepping (owner, 2026-11-08). */
  prev?: { no: number; name?: string; title: string; href: string | null } | null;
  next: { no: number; name?: string; title: string; href: string | null } | null;
  /** Unit easter egg for the comic; null/undefined for mixed events. */
  unit?: UnitFlavor | null;
}

// Fixed reading size (user, 2026-11-02: smaller text, no Aa control); older stored sizes are ignored.
const READER_SIZE = 14;

export function applyPrefs(): void {
  document.documentElement.style.setProperty('--reader-size', `${READER_SIZE}px`);
  document.body.classList.toggle('bw', prefs.get('bw', false));
}

export function viewReader(ep: Episode, board: Storyboard, ctx: ReaderCtx): HTMLElement[] {
  applyPrefs();
  document.body.classList.add('paper');
  const bg = new Set(ctx.manifest.bg);
  const still = new StaticChibiArt('/sd', ctx.manifest.sd.length ? ctx.manifest.sd : undefined);
  // Spine chibis (spec 2026-11-18) only where the manifest lists deployed sets; spine-webgl loads after first paint.
  const m = ctx.manifest;
  const spine = m.chibis?.length
    ? new SpineChibiArt(still, ep.lines, (kinds, signal) => import('../../art/spine/load').then(l => l.loadPlayer(m, kinds, signal)), pageSignal(), isLite())
    : null;
  // 效能模式 flips in place: the page keeps its scroll position and the drawer stays open.
  if (spine) onLite(on => spine.setFrozen(on), pageSignal());
  const art = spine ?? still;
  const body = renderComic(ep, board, art,
    { bgUrl: id => (bg.has(id) ? `/bg/${id}.webp` : null), unit: ctx.unit ?? null, signal: pageSignal() });

  const bwBtn = h('button', {
    class: 'drawer-item toggle', 'aria-pressed': String(prefs.get('bw', false)), 'aria-label': '黑白',
    onclick: () => {
      const v = !prefs.get('bw', false);
      prefs.set('bw', v);
      bwBtn.setAttribute('aria-pressed', String(v));
      applyPrefs();
    },
  }, h('span', {}, '黑白'), h('i', { class: 'switch', 'aria-hidden': 'true' }));
  const list = ctx.main ? '主線的話數列表' : '這期的話數列表';
  const header = siteHeader({
    title: ctx.title, sub: ctx.sub, progress: true,
    items: [navLink(ctx.back, list)],
    settings: [bwBtn],
  });

  // End of the episode: a 「完」 mark, then the next episode as one full-width row (or why there is none).
  const n = ctx.next;
  const nextRow = !n ? h('p', { class: 'end-last' }, ctx.main ? '這段主線讀完了' : '這期活動讀完了')
    : h(n.href ? 'a' : 'div', { class: n.href ? 'end-next' : 'end-next na', href: n.href },
      h('small', {}, `下一話 · ${n.name ?? `第 ${n.no} 話`}${n.href ? '' : ' · 尚未提供'}`),
      h('span', { class: 'end-title' }, n.title),
      n.href ? h('i', { class: 'end-arrow', 'aria-hidden': 'true' }, '→') : null);
  const end = h('nav', { class: 'end', 'aria-label': '這話結束' },
    h('p', { class: 'end-mark' }, `${ctx.name ?? /^第 \d+ 話/.exec(ctx.title)?.[0] ?? '本話'} 完`),
    nextRow,
    h('a', { class: 'end-back', href: ctx.back }, `回到${list}`));

  return [...header, body, end];
}
