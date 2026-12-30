// Switching the site language: loads the JP server's catalogue (a chunk only Japanese readers download) and swaps
// it in. Event ids, bundles and episode ids are the same on both servers, so hashes, favourites, recent stories and
// reading positions carry over.
import { h } from '../render/dom';
import { aliasCharacters } from '../data/characters';
import { useIndex, type CatalogIndex } from './catalog';
import { lang, setShown, t, type Lang } from './lang';
import type { Manifest } from './load';
import { prefs } from './storage';

const JP_FONTS = 'https://fonts.googleapis.com/css2?family=Klee+One:wght@600&family=Kosugi+Maru&family=Noto+Sans+JP:wght@900&display=swap';

/** The Japanese faces app.css names under :lang(ja); only readers who choose Japanese ask for them.
 *  Klee One comes in 600 only, so it also serves normal text: its 400 is much thinner than LXGW WenKai TC. */
function jpFonts(): void {
  if (document.head.querySelector('link[data-jp-fonts]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: JP_FONTS, 'data-jp-fonts': '' }));
}

let latest = 0;

/** True when the page is now in `l`. False when the catalogue could not be loaded, or a later call came in while it
 *  was loading (the last choice wins); the page then stays in the language it was in. */
export async function useLang(l: Lang): Promise<boolean> {
  const mine = ++latest;
  if (l === lang()) return true;
  let index: CatalogIndex | null = null;
  if (l === 'jp') {
    jpFonts();
    try { index = (await import('../../data/jp-event-index.json')).default as unknown as CatalogIndex; } catch { return false; }
    if (mine !== latest) return false;
    aliasCharacters(index.chars);
  }
  setShown(l);
  useIndex(index);
  return true;
}

let offered = false;
let rerender: (() => void) | null = null;
/** The router's side: whether any Japanese episode is deployed (no switch before that), and how to redraw. */
export function offerLang(m: Manifest, redraw: () => void): void {
  offered = Boolean(m.jp?.length);
  rerender = redraw;
}

const NAMES: [Lang, string][] = [['tc', '繁中'], ['jp', '日版']];

/** Drawer row 「版本 繁中｜日版」, on every page; nothing until a Japanese episode is deployed. */
export function langControl(): HTMLElement[] {
  if (!offered) return [];
  const btns = NAMES.map(([l, name]) => h('button', {
    class: 'seg-btn', type: 'button', 'aria-pressed': String(l === lang()),
    onclick: async () => {
      const was = lang();
      if (!(await useLang(l))) return;
      prefs.set('lang', l);
      if (was !== l) rerender?.();
    },
  }, name));
  return [h('div', { class: 'drawer-item seg', role: 'group', 'aria-label': t().language }, h('span', {}, t().language), h('span', { class: 'seg-btns' }, btns))];
}
