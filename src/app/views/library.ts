import { h } from '../../render/dom';
import { bannerOf, BUILT, EVENTS, eventLabel, MAINS, UNIT_SHORT, UNITS, unitOf, type EventInfo } from '../catalog';
import { EMPTY_QUERY, filterEvents, isFiltered, toHash, type LibraryQuery } from '../filter';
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

/** 活動｜主線 (owner, 2026-12-06): plain links, so each tab has its own URL and history entry. */
function tabs(current: 'library' | 'main'): HTMLElement {
  const tab = (k: 'library' | 'main', label: string) =>
    h('a', { class: 'tab', href: `#${k}`, 'aria-current': k === current ? 'page' : null }, label);
  return h('nav', { class: 'tabs', 'aria-label': '目錄' }, tab('library', '活動'), tab('main', '主線'));
}

/** Rows for a list of stories: readable ones first, the rest after a 「尚未提供」 heading as muted rows. */
function storyRows(rows: EventInfo[], manifest: Manifest, unit: string, meta: (e: EventInfo) => HTMLElement[], num: (e: EventInfo) => string | null): HTMLElement[] {
  const ready = rows.filter(e => isReadable(manifest, e));
  const later = rows.filter(e => !isReadable(manifest, e));
  const row = (e: EventInfo, na: boolean) => h('a', { class: na ? 'ev na' : 'ev', href: `#event-${e.id}`, style: `--tone:${e.color || unitOf(e.unit)[1]}` },
    h('i', { class: 'stripe' }),
    na ? null : thumb(e, manifest),
    h('span', { class: 'main' },
      h('span', { class: 'nm' }, e.name),
      h('span', { class: 'meta' }, meta(e))),
    h('span', { class: 'num' }, num(e)));
  return [
    ...ready.map(e => row(e, false)),
    later.length ? h('p', { class: 'lib-later' }, `尚未提供 · ${later.length} ${unit}`) : null,
    ...later.map(e => row(e, true)),
  ].filter((x): x is HTMLElement => !!x);
}

/** The 主線 tab: one row per main-story chapter, in the index's order (five bands, then VIRTUAL SINGER). */
export function viewMains(manifest: Manifest): HTMLElement[] {
  const total = MAINS.reduce((n, e) => n + e.eps.length, 0);
  return [
    ...siteHeader(),
    tabs('main'),
    h('p', { class: 'sub lib-sub' }, `台服主線劇情 · ${MAINS.length} 段 · ${total} 話`),
    h('div', { class: 'list mains' }, MAINS.length
      ? storyRows(MAINS, manifest, '段', e => [h('span', {}, `${e.eps.length} 話`)], () => null)
      : [h('p', { class: 'empty' }, '主線劇情尚未提供。')]),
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
    // Events with nothing to read yet go last, under their own heading, as compact muted rows (owner,
    // 2026-11-15: the first screen used to be five empty boxes); the order inside each group is unchanged.
    list.replaceChildren(...(rows.length ? storyRows(rows, manifest, '期', eventMeta, e => `#${e.id}`)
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
