import { h } from '../../render/dom';
import { epName, eventById, eventShort, isMain, type EventInfo } from '../catalog';
import { clearRecent, RECENT_KEEP, recentList, type RecentItem } from '../recent';
import { t } from '../lang';
import { langControl } from '../language';
import { liteToggle } from '../lite';
import { darkToggle } from '../theme';

export const go = (hash: string) => { location.hash = hash; };

/** Route (hash without `#`) this history entry was opened from; the router records it as `state.from`. */
export function openedFrom(): string {
  const st: unknown = history.state;
  const f = st && typeof st === 'object' ? (st as { from?: unknown }).from : undefined;
  return typeof f === 'string' ? f : '';
}

/**
 * Link to the library. When this entry was opened straight from the library, a plain click steps back in
 * history instead, so the library comes back with its filters and scroll position (saved in that entry).
 * Modified clicks (new tab/window) keep the real link.
 */
export function libraryLink(cls: string, text: string, tab: 'library' | 'main' | 'fav' = 'library'): HTMLElement {
  return h('a', {
    class: cls, href: `#${tab}`,
    onclick: (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const from = openedFrom();
      if (tab === 'library' ? /^library(\?|$)/.test(from) : from === tab) { e.preventDefault(); history.back(); }
    },
  }, text);
}

let pageCtrl = new AbortController();
/** Aborted when the router replaces the page; pass it to document/window listeners a view adds. */
export const pageSignal = (): AbortSignal => pageCtrl.signal;
export function leavePage(): void {
  pageCtrl.abort();
  pageCtrl = new AbortController();
}

/** Drawer navigation row; `href` is a complete `#…` hash. */
export function navLink(href: string, label: string, extra?: HTMLElement | string | null): HTMLAnchorElement {
  return h('a', { class: 'drawer-item', href }, h('span', {}, label), extra ? h('small', {}, extra) : null) as HTMLAnchorElement;
}

/**
 * 「最近閱讀」: the last three events read, each at its latest episode (recent.ts). In the reader `current` is the
 * story on screen: the drawer is built before the router records this episode, so it shows the list as it is about
 * to be (that story takes the first slot and is left out, two others follow), not the list as stored now.
 */
function recentLinks(current?: RecentItem): HTMLElement[] {
  const rows = current == null ? recentList() : recentList().filter(r => r.id !== current.id).slice(0, RECENT_KEEP - 1);
  return rows.map(r => {
    const ev = eventById.get(r.id);
    const ep = ev?.eps.find(x => x[0] === r.no);
    // Readers remember 「繪名5箱」, not event or episode titles; no progress figures (owner, 2026-11-07).
    return navLink(`#read-${r.id}-${r.no}`, ev && ep ? `${eventShort(ev)} ${epName(ev, ep)}` : `${ev ? eventShort(ev) : t().eventNo(r.id)} ${t().epNo(r.no)}`);
  });
}

/** A drawer group: a rule, its title, its rows; nothing at all when it has no rows. */
// Line icons for the drawer's group titles (owner, 2026-12-07): 24-unit paths, drawn in the title's colour.
const ICONS = {
  recent: ['M12 7v5l3 2', 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M14 5v4h4V5z', 'M8 15v4h4v-4z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1 -1 1H5a1 1 0 0 1 -1 -1V7a1 1 0 0 1 1 -1h5'],
} as const;

function icon(name: keyof typeof ICONS): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'drawer-icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  for (const d of ICONS[name]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** A group title: icon and text (the text in a span: tests and 「清空」 sit beside it). */
const groupTitle = (name: keyof typeof ICONS, title: string, action?: HTMLElement | null): HTMLElement =>
  h('p', { class: 'drawer-label' }, h('span', { class: 'drawer-label-t' }, icon(name) as unknown as HTMLElement, h('span', {}, title)), action ?? null);

const group = (name: keyof typeof ICONS, title: string, rows: HTMLElement[]): HTMLElement[] =>
  (rows.length ? [h('hr', { class: 'drawer-sep' }), groupTitle(name, title), ...rows] : []);

/**
 * Asks before a destructive drawer action: one question, 取消 and the action (owner, 2026-12-07: 「簡單就好不要廢話」).
 * Focus starts on 取消; Esc or a tap outside cancels; focus goes back to the button that opened it.
 */
function confirmBox(question: string, action: string, onYes: () => void, opener: HTMLElement): void {
  const no = h('button', { class: 'btn', type: 'button' }, t().cancel);
  const yes = h('button', { class: 'btn btn-strong', type: 'button' }, action);
  const scrim = h('div', { class: 'confirm-scrim' },
    h('div', { class: 'confirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': question },
      h('p', { class: 'confirm-q' }, question),
      h('div', { class: 'confirm-btns' }, no, yes)));
  const close = () => { scrim.remove(); opener.focus(); };
  no.addEventListener('click', close);
  yes.addEventListener('click', () => { close(); onYes(); });
  scrim.addEventListener('click', e => { if (e.target === scrim) close(); });
  // Esc closes only this box, not the drawer under it (its listener is on document).
  scrim.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    // Keep Tab inside the two buttons.
    if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === no ? yes : no).focus(); }
  });
  pageSignal().addEventListener('abort', () => scrim.remove(), { once: true });
  document.body.append(scrim);
  no.focus();
}

/**
 * 最近閱讀: its title is always there (owner, 2026-12-07: 「清空後『最近閱讀』的小標要留」); 「清空」 sits at the right of
 * the title while there is something to clear, asks first, then takes the rows and itself away.
 */
function recentGroup(current?: RecentItem): HTMLElement[] {
  const rows = recentLinks(current);
  const clear = rows.length ? h('button', { class: 'drawer-clear', type: 'button' }, t().clear) : null;
  const nodes = [h('hr', { class: 'drawer-sep' }), groupTitle('recent', t().recent, clear), ...rows];
  clear?.addEventListener('click', () => confirmBox(t().clearAsk, t().clear, () => {
    clearRecent(current);
    for (const n of [...rows, clear]) n.remove();
  }, clear));
  return nodes;
}

/** Other fan sites, opened in a new tab without sending this site as the referrer (owner, 2026-12-05). */
const EXTERNAL: [string, () => string][] = [['https://sekai-archive.vercel.app/', () => t().rankTool]];

function externalSection(): HTMLElement[] {
  return EXTERNAL.map(([href, label]) =>
    h('a', { class: 'drawer-item', href, target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, label()), h('small', { 'aria-hidden': 'true' }, '↗')));
}

export interface HeaderOpts {
  /** Shown in the header bar and at the top of the drawer. */
  title?: string;
  sub?: string;
  /** Page-specific navigation entries (links from `navLink`), listed below the always-present 首頁 entry. */
  items?: HTMLElement[];
  /** Settings (toggles) shown below the navigation, after a divider. */
  settings?: HTMLElement[];
  /** Adds the reading-progress hairline along the header's bottom edge (reader only). */
  progress?: boolean;
  /** The reader: the episode on screen. Its story is left out of 「最近閱讀」, and 「清空」 keeps it so the page
   *  still saves its position. */
  reading?: RecentItem;
}

/**
 * The one site-wide header (fixed at the top): brand, current page title, and the menu button that opens the
 * drawer. Every view starts with it so all pages share the same chrome.
 */
export function siteHeader(o: HeaderOpts = {}): HTMLElement[] {
  const scrim = h('div', { class: 'scrim', hidden: true });
  const menu = h('button', { class: 'iconbtn menu', 'aria-label': t().menu, 'aria-expanded': 'false', 'aria-controls': 'site-drawer' }, '☰');
  const close = () => setOpen(false);
  const drawer = h('nav', { class: 'drawer', id: 'site-drawer', 'aria-label': t().menu, hidden: true },
    o.title ? h('div', { class: 'drawer-head' }, h('b', {}, o.title), o.sub ? h('span', {}, o.sub) : null) : null,
    h('a', { class: 'drawer-item', 'data-go': 'library', href: '#library' }, t().home),
    o.items ?? [],
    // Each later group opens with a rule and its title (owner, 2026-12-06: 「最近閱讀」「設定」「外部連結」 stay).
    recentGroup(o.reading),
    group('settings', t().settings, [...(o.settings ?? []), darkToggle(), liteToggle(), ...langControl()]),
    group('external', t().external, externalSection()));
  const setOpen = (open: boolean) => {
    drawer.hidden = scrim.hidden = !open;
    menu.setAttribute('aria-expanded', String(open));
  };
  menu.addEventListener('click', () => setOpen(drawer.hidden));
  scrim.addEventListener('click', close);
  // Any navigation out of the drawer closes it; toggles (settings) stay open.
  drawer.addEventListener('click', e => { if ((e.target as HTMLElement).closest('a, [data-go]')) close(); });
  document.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }, { signal: pageSignal() });
  const header = h('header', { class: 'site-header' },
    h('div', { class: 'site-header-in' },
      h('a', { class: 'brand', href: '#library' }, t().site),
      h('span', { class: 'page-title' }, o.title ?? ''),
      menu),
    o.progress ? h('div', { class: 'progress', 'aria-hidden': 'true' }, h('i')) : null);
  return [header, scrim, drawer];
}

/** Copyright notice (owner, 2026-11-04; contact sentence removed 2026-11-07): no e-mail, no takedown promise.
 *  Moesekai asks to be credited (owner, 2026-12-23); its name only, as no page may carry a pjsk.moe URL. */
export function siteFooter(): HTMLElement {
  return h('footer', { class: 'site-footer' }, t().footer);
}

/** The episode list a story's pages link back to: 「這期的話數列表」, or 「主線的話數列表」 for a main-story chapter. */
export const listLabel = (e: EventInfo | undefined): string => (e && isMain(e) ? t().mainList : t().eventList);

export function viewMissing(message: string, back?: string, backLabel = t().eventList): HTMLElement[] {
  const items = back ? [navLink(back, backLabel)] : [];
  return [
    ...siteHeader({ items }),
    h('p', { class: 'empty' }, message),
    h('p', { class: 'missing-actions' },
      back ? h('a', { class: 'btn', href: back }, t().backTo(backLabel)) : null,
      libraryLink('btn', t().backToLibrary)),
  ];
}
