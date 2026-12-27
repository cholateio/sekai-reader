import type { RecentItem } from '../recent';
import { StaticChibiArt } from '../../art/StaticChibiArt';
import { SpineChibiArt } from '../../art/SpineChibiArt';
import { isLite, onLite } from '../lite';
import { refitComic, renderComic } from '../../render/comic';
import type { UnitFlavor } from '../../render/comic/flavor';
import { h } from '../../render/dom';
import type { Episode } from '../../scenario/types';
import type { Storyboard } from '../../storyboard/types';
import { t } from '../lang';
import type { Manifest } from '../load';
import { prefs } from '../storage';
import { TEXT_PX, textSize, textSizeControl } from '../textsize';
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
  /** The episode being read, as the recent list records it (recent.ts); the drawer's 最近閱讀 works around it. */
  current?: RecentItem;
}

export function applyPrefs(): void {
  document.documentElement.style.setProperty('--reader-size', `${TEXT_PX[textSize()]}px`);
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
    class: 'drawer-item toggle', 'aria-pressed': String(prefs.get('bw', false)), 'aria-label': t().bw,
    onclick: () => {
      const v = !prefs.get('bw', false);
      prefs.set('bw', v);
      bwBtn.setAttribute('aria-pressed', String(v));
      applyPrefs();
    },
  }, h('span', {}, t().bw), h('i', { class: 'switch', 'aria-hidden': 'true' }));
  // A new size reflows the comic: keep the line at the top of the screen where it was (the page grows or shrinks
  // above it otherwise), and redraw the outlines, whose width watcher does not see a change of height.
  const sizeCtl = textSizeControl(() => {
    const top = (document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0) + 1;
    const anchor = [...body.querySelectorAll<HTMLElement>('[data-r]')].find(el => el.getBoundingClientRect().bottom > top);
    const before = anchor?.getBoundingClientRect().top;
    applyPrefs();
    refitComic(body);
    if (anchor && before !== undefined) window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  });
  const list = ctx.main ? t().mainList : t().eventList;
  const header = siteHeader({
    title: ctx.title, sub: ctx.sub, progress: true, reading: ctx.current,
    items: [navLink(ctx.back, list)],
    settings: [bwBtn, sizeCtl],
  });

  // End of the episode: a 「完」 mark, then the next episode as one full-width row (or why there is none).
  const n = ctx.next;
  const nextRow = !n ? h('p', { class: 'end-last' }, ctx.main ? t().mainDone : t().eventDone)
    : h(n.href ? 'a' : 'div', { class: n.href ? 'end-next' : 'end-next na', href: n.href },
      h('small', {}, `${t().nextEp(n.name ?? t().epNo(n.no))}${n.href ? '' : ` · ${t().notYetTag}`}`),
      h('span', { class: 'end-title' }, n.title),
      n.href ? h('i', { class: 'end-arrow', 'aria-hidden': 'true' }, '→') : null);
  const end = h('nav', { class: 'end', 'aria-label': t().epEnd },
    h('p', { class: 'end-mark' }, t().endMark(ctx.name ?? /^第 ?\d+ ?話/.exec(ctx.title)?.[0] ?? t().thisEp)),
    nextRow,
    h('a', { class: 'end-back', href: ctx.back }, t().backTo(list)));

  return [...header, body, end];
}
