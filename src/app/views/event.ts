import { h } from '../../render/dom';
import { charsOf, eventById, eventLabel, isMain, neighbours, unitOf, vsWorld, type EpRef, type EventInfo, type MainGroup } from '../catalog';
import { isFav, toggleFav } from '../favs';
import { bannerUrl, isReadable, type Manifest } from '../load';
import { libraryLink, navLink, openedFrom, siteFooter, siteHeader, viewMissing } from './common';

const CAST_MAX = 8;

/** Featured characters as colour dots + given names; null when the index has no `chars` for the event. */
export function castRow(e: EventInfo): HTMLElement | null {
  const cs = charsOf(e);
  if (!cs.length) return null;
  return h('span', { class: 'cast' },
    cs.slice(0, CAST_MAX).map(c => h('span', { class: 'c' }, h('i', { class: 'dot', style: `background:${c.color}` }), c.given)),
    cs.length > CAST_MAX ? h('span', { class: 'more-cast' }, `等 ${cs.length} 人`) : null);
}

/** ☆ 收藏 toggle for an event or main-story chapter (favs.ts); the 收藏 tab of the library lists them. */
function favButton(id: number): HTMLElement {
  const btn = h('button', { class: 'chip fav-btn', type: 'button' });
  const show = (on: boolean) => { btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? '★ 已收藏' : '☆ 收藏'; };
  btn.addEventListener('click', () => show(toggleFav(id)));
  show(isFav(id));
  return btn;
}

/** The first line of the head: what the story belongs to, and the favourite toggle at the other end. */
const headTop = (label: string, id: number): HTMLElement => h('div', { class: 'evtop' }, h('p', { class: 'evunit' }, label), favButton(id));

/** Back link above the head: to the 收藏 tab when the page was opened from it. */
const backLink = (text: string, tab: 'library' | 'main'): HTMLElement =>
  (openedFrom() === 'fav' ? libraryLink('back-link', '← 收藏', 'fav') : libraryLink('back-link', text, tab));

/** outline: the event's official outline (outlines.ts), shown under the head; main stories show their own. */
export function viewEvent(id: number, manifest: Manifest, outline = ''): HTMLElement[] {
  const e = eventById.get(id);
  if (!e) return viewMissing('找不到這期活動，回到活動列表重新選擇。');
  if (isMain(e)) return viewMainStory(e, manifest);
  const available = new Set(manifest.episodes);
  const readable = e.eps.filter(x => available.has(x[2]));
  // A readable episode is one link covering the whole cell (long-press / new tab); unavailable cells stay inert
  // and muted, and 「尚未提供」 is said once in the head instead of on every cell.
  const eps = h('ol', { class: 'eps' }, e.eps.map(([no, title, sid]) => {
    const ok = available.has(sid);
    return h('li', {}, h(ok ? 'a' : 'div', { class: ok ? 'ep' : 'ep na', href: ok ? `#read-${e.id}-${no}` : null },
      h('span', { class: 'no' }, no),
      h('span', { class: 't' }, title)));
  }));
  const { prev, next } = neighbours(e.id);
  // A neighbour with nothing to read stays a link (its page lists the titles) but says so up front.
  const na = (x: EventInfo) => (isReadable(manifest, x) ? '' : ' · 尚未提供');
  const drawerLink = (x: EventInfo, label: string) => {
    const a = navLink(`#event-${x.id}`, `${label} #${x.id}`, eventLabel(x) + na(x));
    if (na(x)) a.classList.add('na');
    return a;
  };
  const evLink = (x: typeof prev, label: string, cls: string) => x
    ? h('a', { class: `evnav-link ${cls}${na(x) ? ' na' : ''}`, href: `#event-${x.id}` }, h('small', {}, `${label} #${x.id}${na(x)}`), h('span', {}, eventLabel(x)))
    : h('span', { class: `evnav-empty ${cls}`, 'aria-hidden': 'true' });
  const label = eventLabel(e);
  const [unitName, unitColor] = unitOf(e.unit);
  const banner = bannerUrl(manifest, e.bundle);
  const status = readable.length === e.eps.length ? null
    : readable.length ? `可讀 ${readable.length}/${e.eps.length} 話，其餘尚未提供。` : '這期的漫畫尚未提供，先列出各話標題。';
  return [
    ...siteHeader({
      title: `第 ${e.id} 期`, sub: label,
      items: [prev ? drawerLink(prev, '上一期') : null, next ? drawerLink(next, '下一期') : null]
        .filter((x): x is HTMLAnchorElement => !!x),
    }),
    backLink('← 活動目錄', 'library'),
    h('section', {
      class: banner ? 'evhead has-banner' : 'evhead',
      style: `--tone:${e.color || unitColor}` + (banner ? `;--banner:url("${banner}")` : ''),
    },
      headTop(unitName, e.id),
      h('h1', { class: 'evtitle' }, e.name),
      h('p', { class: 'evmeta' }, h('span', {}, `${e.date} 開始`), h('span', {}, label)),
      castRow(e),
      status ? h('p', { class: 'evstatus' }, status) : null),
    ...(outline ? [h('p', { class: 'outline' }, outline)] : []),
    eps,
    h('nav', { class: 'evnav', 'aria-label': '相鄰活動' }, evLink(prev, '上一期', 'prev'), evLink(next, '下一期', 'next')),
    siteFooter(),
  ];
}

/** The number column of a main-story episode: 序 for the prologue, the chapter number otherwise. */
const chapterMark = (ep: EpRef): string => (ep[3] === '序幕' ? '序' : /^第(\d+)章$/.exec(ep[3] ?? '')?.[1] ?? String(ep[0]));

/** A main-story chapter (spec 2026-12-06): the event page's layout without dates or neighbours. Each episode group
 *  shows its banner as a picture (it carries large lettering, so it is not used as a faded backdrop) and the
 *  official outline: a band's single group right under the head, VIRTUAL SINGER's five per unit SEKAI. */
function viewMainStory(e: EventInfo, manifest: Manifest): HTMLElement[] {
  const available = new Set(manifest.episodes);
  const readable = e.eps.filter(x => available.has(x[2]));
  const list = (eps: EpRef[]) => h('ol', { class: 'eps' }, eps.map(ep => {
    const ok = available.has(ep[2]);
    return h('li', {}, h(ok ? 'a' : 'div', { class: ok ? 'ep' : 'ep na', href: ok ? `#read-${e.id}-${ep[0]}` : null },
      h('span', { class: 'no' }, chapterMark(ep)),
      h('span', { class: 't' }, ep[1])));
  }));
  const groups: [string | null, EpRef[]][] = [];
  for (const ep of e.eps) {
    const world = vsWorld(ep[2]);
    if (groups.at(-1)?.[0] !== world) groups.push([world, []]);
    groups.at(-1)![1].push(ep);
  }
  const [unitName, unitColor] = unitOf(e.unit);
  const status = readable.length === e.eps.length ? null
    : readable.length ? `可讀 ${readable.length}/${e.eps.length} 話，其餘尚未提供。` : '這段主線的漫畫尚未提供，先列出各話標題。';
  const meta = new Map((e.groups ?? []).map(g => [g.world, g]));
  const intro = (g: MainGroup | undefined): HTMLElement[] => {
    const src = g ? bannerUrl(manifest, g.banner) : null;
    return [
      src ? h('img', { class: 'group-banner', src, alt: '', width: '488', height: '208', loading: 'lazy', decoding: 'async' }) : null,
      g?.outline ? h('p', { class: 'outline' }, g.outline) : null,
    ].filter((x): x is HTMLElement => !!x);
  };
  return [
    ...siteHeader({ title: '主線劇情', sub: unitName }),
    backLink('← 主線劇情', 'main'),
    h('section', { class: 'evhead', style: `--tone:${e.color || unitColor}` },
      headTop('主線劇情', e.id),
      h('h1', { class: 'evtitle' }, e.name),
      h('p', { class: 'evmeta' }, h('span', {}, `${e.eps.length} 話`)),
      castRow(e),
      status ? h('p', { class: 'evstatus' }, status) : null),
    ...groups.flatMap(([world, eps]) => world
      ? [h('h2', { class: 'eps-group' }, unitOf(world)[0]), ...intro(meta.get(world)), list(eps)]
      : [...intro(meta.get(null)), list(eps)]),
    siteFooter(),
  ];
}
