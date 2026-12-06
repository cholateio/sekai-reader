import { h } from '../../render/dom';
import { bannerOf, BUILT, EVENTS, eventLabel, isMain, MAINS, UNIT_SHORT, UNITS, unitOf, type EventInfo } from '../catalog';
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
  return h('nav', { class: 'tabs', 'aria-label': '目錄' }, tab('library', '活動'), tab('main', '主線'), tab('fav', '收藏'));
}

/**
 * Rows for a list of stories. A story with nothing readable yet keeps its banner and says 「尚未提供」 inside its
 * own card (owner, 2026-12-06). `later` says where those go: 'first' (the event list: in practice only the running
 * event), 'last' (after the readable ones), or 'keep' (the rows' own order). Each group keeps its order.
 */
function storyRows(rows: EventInfo[], manifest: Manifest, meta: (e: EventInfo) => HTMLElement[], num: (e: EventInfo) => string | null, later: 'first' | 'last' | 'keep'): HTMLElement[] {
  const row = (e: EventInfo, na: boolean) => h('a', { class: na ? 'ev na' : 'ev', href: `#event-${e.id}`, style: `--tone:${e.color || unitOf(e.unit)[1]}` },
    h('i', { class: 'stripe' }),
    thumb(e, manifest),
    h('span', { class: 'main' },
      h('span', { class: 'nm' }, e.name),
      h('span', { class: 'meta' }, meta(e))),
    na ? h('span', { class: 'na-tag' }, '尚未提供') : null,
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
    h('p', { class: 'sub lib-sub' }, `台服主線劇情 · ${MAINS.length} 段 · ${total} 話`),
    h('div', { class: 'list mains' }, MAINS.length
      ? storyRows(MAINS, manifest, mainMeta, () => null, 'last')
      : [h('p', { class: 'empty' }, '主線劇情尚未提供。')]),
    siteFooter(),
  ];
}

const mainMeta = (e: EventInfo): HTMLElement[] => [h('span', {}, `${e.eps.length} 話`)];

/**
 * The empty 收藏 tab: a card that says where the button is (owner, 2026-12-07: 「醒目的提示……收藏按鈕在每個活動的
 * banner 上方」), with a small picture of that line (decorative; the sentence says the same) and a way to the list.
 */
function favHint(): HTMLElement {
  return h('div', { class: 'fav-hint' },
    h('p', { class: 'fav-hint-title' }, '還沒有收藏'),
    h('p', {}, '收藏按鈕在每個活動頁的橫幅上方，「← 活動目錄」那一行的右邊。按下「☆ 收藏」，那期活動就會列在這裡；主線章節也一樣。'),
    h('div', { class: 'fav-hint-demo', 'aria-hidden': 'true' },
      h('span', {}, '← 活動目錄'), h('b', {}, '☆ 收藏')),
    h('a', { class: 'btn', href: '#library' }, '去活動目錄挑一期'));
}

/** The 收藏 tab: favourite events (newest first, as in the event list), then favourite main-story chapters. */
export function viewFavs(manifest: Manifest): HTMLElement[] {
  const ids = new Set(favIds());
  const rows = [...EVENTS, ...MAINS].filter(e => ids.has(e.id));
  return [
    ...siteHeader(),
    tabs('fav'),
    h('p', { class: 'sub lib-sub' }, rows.length ? `收藏 · ${rows.length} 個 · 只存在這台裝置的瀏覽器` : '收藏'),
    h('div', { class: 'list' }, rows.length
      ? storyRows(rows, manifest, e => (isMain(e) ? mainMeta(e) : eventMeta(e)), e => (isMain(e) ? null : `#${e.id}`), 'keep')
      : [favHint()]),
    siteFooter(),
  ];
}

export function viewLibrary(manifest: Manifest, initial: LibraryQuery = EMPTY_QUERY): HTMLElement[] {
  let qy = initial;
  const list = h('div', { class: 'list' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '篩選' });
  const count = h('p', { class: 'lib-count', hidden: true });

  const clearLink = () => h('a', {
    class: 'clear-all', href: '#library',
    onclick: (ev: Event) => { ev.preventDefault(); apply(EMPTY_QUERY); },
  }, '清除篩選');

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
    count.replaceChildren(`符合 ${rows.length} 期 · `, clearLink());
    list.replaceChildren(...(rows.length ? storyRows(rows, manifest, eventMeta, e => `#${e.id}`, 'first')
      : [h('p', { class: 'empty' }, '找不到符合的活動。', h('br'), clearLink())]));
    // No 「全部」 chip: nothing pressed means all units; tapping the pressed chip again clears it.
    const unitChips = Object.entries(UNITS).filter(([k]) => k !== 'piapro').map(([k, [, c]]) => h('button', {
      class: 'chip', 'data-unit': k, 'aria-pressed': String(qy.unit === k),
      onclick: () => apply({ ...qy, unit: qy.unit === k ? 'all' : k }),
    }, h('i', { class: 'dot', style: `background:${c}` }), UNIT_SHORT[k]));
    chips.replaceChildren(...unitChips);
  };

  const search = h('input', {
    class: 'search', type: 'search', placeholder: '搜尋活動、話數、角色', value: qy.q, 'aria-label': '搜尋活動',
    oninput: (ev: Event) => apply({ ...qy, q: (ev.target as HTMLInputElement).value }),
  }) as HTMLInputElement;
  draw();
  return [
    ...siteHeader(),
    tabs('library'),
    h('p', { class: 'sub lib-sub' }, `台服活動劇情 · ${EVENTS.length} 期 · 目錄更新於 ${BUILT}`),
    search, chips, count, list, siteFooter(),
  ];
}
