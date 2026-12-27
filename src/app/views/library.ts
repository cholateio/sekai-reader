import { h } from '../../render/dom';
import { bannerOf, BUILT, EVENTS, eventLabel, isMain, MAINS, UNITS, unitOf, unitShort, type EventInfo } from '../catalog';
import { lang, t } from '../lang';
import { EMPTY_QUERY, filterEvents, isFiltered, toHash, type LibraryQuery } from '../filter';
import { favIds } from '../favs';
import { bannerUrl, isReadable, type Manifest } from '../load';
import { siteFooter, siteHeader } from './common';

/** Second row of a library entry: date · box label. No reading progress (owner, 2026-11-07). */
export function eventMeta(e: EventInfo): HTMLElement[] {
  return [e.date, eventLabel(e)].map(x => h('span', {}, x));
}

// Every row keeps the same box (a tinted block when there is no banner) so titles stay aligned.
// 128 CSS px is wider than the 200 px small file covers at 2x/3x, so phones pick the 720 px one.
function thumb(e: EventInfo, manifest: Manifest): HTMLElement {
  const name = bannerOf(e);
  const src = name ? bannerUrl(manifest, name, true) : null;
  const big = name ? bannerUrl(manifest, name) : null;
  return h('span', { class: 'thumb', 'aria-hidden': 'true' },
    src ? h('img', { src, srcset: `${src} 200w, ${big} 720w`, sizes: '128px', alt: '', loading: 'lazy', decoding: 'async', width: '128', height: '64' }) : null);
}

type Tab = 'library' | 'main' | 'fav';

/** 活動｜主線｜收藏 (owner, 2026-12-06): plain links, so each tab has its own URL and history entry. */
function tabs(current: Tab): HTMLElement {
  const tab = (k: Tab, label: string) =>
    h('a', { class: 'tab', href: `#${k}`, 'aria-current': k === current ? 'page' : null }, label);
  return h('nav', { class: 'tabs', 'aria-label': t().tabsLabel }, tab('library', t().tabEvents), tab('main', t().tabMains), tab('fav', t().favs));
}

/**
 * Rows for a list of stories. A story with nothing readable yet keeps its banner and says 「尚未提供」 inside its
 * own card (owner, 2026-12-06). `later` says where those go: 'first' (the event list: in practice only the running
 * event), 'last' (after the readable ones), or 'keep' (the rows' own order: also the Japanese event list, where most
 * events are still being filled in and would bury the readable ones). Each group keeps its order.
 */
function storyRows(rows: EventInfo[], manifest: Manifest, meta: (e: EventInfo) => HTMLElement[], num: (e: EventInfo) => string | null, later: 'first' | 'last' | 'keep'): HTMLElement[] {
  const row = (e: EventInfo, na: boolean) => h('a', { class: na ? 'ev na' : 'ev', href: `#event-${e.id}`, style: `--tone:${e.color || unitOf(e.unit)[1]}` },
    h('i', { class: 'stripe' }),
    thumb(e, manifest),
    h('span', { class: 'main' },
      h('span', { class: 'nm' }, e.name),
      h('span', { class: 'meta' }, meta(e))),
    na ? h('span', { class: 'na-tag' }, t().notYetTag) : null,
    h('span', { class: 'num' }, num(e)));
  const na = (e: EventInfo) => !isReadable(manifest, e);
  if (later === 'keep') return rows.map(e => row(e, na(e)));
  const r = rows.filter(e => !na(e)).map(e => row(e, false)), l = rows.filter(na).map(e => row(e, true));
  return later === 'first' ? [...l, ...r] : [...r, ...l];
}

/** The 主線 tab: one row per main-story chapter, in the index's order (five bands, then VIRTUAL SINGER). */
export function viewMains(manifest: Manifest): HTMLElement[] {
  const total = MAINS.reduce((n, e) => n + e.eps.length, 0);
  return [
    ...siteHeader(),
    tabs('main'),
    h('p', { class: 'sub lib-sub' }, t().mainsSub(MAINS.length, total)),
    h('div', { class: 'list mains' }, MAINS.length
      ? storyRows(MAINS, manifest, mainMeta, () => null, 'last')
      : [h('p', { class: 'empty' }, t().mainsNotYet)]),
    siteFooter(),
  ];
}

const mainMeta = (e: EventInfo): HTMLElement[] => [h('span', {}, t().epCount(e.eps.length))];

/** The 收藏 tab: favourite events (newest first, as in the event list), then favourite main-story chapters. */
export function viewFavs(manifest: Manifest): HTMLElement[] {
  const ids = new Set(favIds());
  const rows = [...EVENTS, ...MAINS].filter(e => ids.has(e.id));
  return [
    ...siteHeader(),
    tabs('fav'),
    h('p', { class: 'sub lib-sub' }, rows.length ? t().favsSub(rows.length) : t().favs),
    h('div', { class: 'list' }, rows.length
      ? storyRows(rows, manifest, e => (isMain(e) ? mainMeta(e) : eventMeta(e)), e => (isMain(e) ? null : `#${e.id}`), 'keep')
      // One plain line in the text colour (owner, 2026-12-07: a simple hint, not a card).
      : [h('p', { class: 'empty fav-hint' }, t().favsEmpty)]),
    siteFooter(),
  ];
}

export function viewLibrary(manifest: Manifest, initial: LibraryQuery = EMPTY_QUERY): HTMLElement[] {
  let qy = initial;
  const list = h('div', { class: 'list' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t().filter });
  const count = h('p', { class: 'lib-count', hidden: true });

  const clearLink = () => h('a', {
    class: 'clear-all', href: '#library',
    onclick: (ev: Event) => { ev.preventDefault(); apply(EMPTY_QUERY); },
  }, t().clearFilter);

  // Filter changes rewrite the hash in place (no history entry, no hashchange) so Back leaves the library.
  const apply = (next: LibraryQuery) => {
    qy = next;
    // Keep the entry's state (the router's saved list position lives there), updated to where we are now.
    const st: unknown = history.state;
    history.replaceState({ ...(st && typeof st === 'object' ? st : {}), y: scrollY }, '', `#${toHash(qy)}`);
    search.value = qy.q;
    draw();
  };

  const draw = () => {
    const rows = filterEvents(EVENTS, qy);
    count.hidden = !isFiltered(qy);
    count.replaceChildren(t().matches(rows.length), clearLink());
    list.replaceChildren(...(rows.length ? storyRows(rows, manifest, eventMeta, e => `#${e.id}`, lang() === 'jp' ? 'keep' : 'first')
      : [h('p', { class: 'empty' }, t().noMatch, h('br'), clearLink())]));
    // No 「全部」 chip: nothing pressed means all units; tapping the pressed chip again clears it.
    const unitChips = Object.entries(UNITS).filter(([k]) => k !== 'piapro').map(([k, [, c]]) => h('button', {
      class: 'chip', 'data-unit': k, 'aria-pressed': String(qy.unit === k),
      onclick: () => apply({ ...qy, unit: qy.unit === k ? 'all' : k }),
    }, h('i', { class: 'dot', style: `background:${c}` }), unitShort(k)));
    chips.replaceChildren(...unitChips);
  };

  const search = h('input', {
    class: 'search', type: 'search', placeholder: t().searchHint, value: qy.q, 'aria-label': t().search,
    oninput: (ev: Event) => apply({ ...qy, q: (ev.target as HTMLInputElement).value }),
  }) as HTMLInputElement;
  draw();
  return [
    ...siteHeader(),
    tabs('library'),
    h('p', { class: 'sub lib-sub' }, t().librarySub(EVENTS.length, BUILT)),
    search, chips, count, list, siteFooter(),
  ];
}
