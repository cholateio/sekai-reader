// Switching the site language: loads the JP server's catalogue (a chunk only Japanese readers download) and swaps
// it in. Event ids, bundles and episode ids are the same on both servers, so hashes, favourites, recent stories and
// reading positions carry over.
import { h } from '../render/dom';
import { aliasCharacters } from '../data/characters';
import { useIndex, type CatalogIndex } from './catalog';
import { lang, setShown, t, type Lang } from './lang';
import type { Manifest } from './load';
import { prefs } from './storage';

let latest = 0;

/** True when the page is now in `l`. False when the catalogue could not be loaded, or a later call came in while it
 *  was loading (the last choice wins); the page then stays in the language it was in. */
export async function useLang(l: Lang): Promise<boolean> {
  const mine = ++latest;
  if (l === lang()) return true;
  let index: CatalogIndex | null = null;
  if (l === 'jp') {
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

const NAMES: [Lang, string][] = [['tc', '中文'], ['jp', '日本語']];

/** Drawer row 「語言 中文｜日本語」, on every page; nothing until a Japanese episode is deployed. */
export function langControl(): HTMLElement[] {
  if (!offered) return [];
  const btns = NAMES.map(([l, name]) => h('button', {
    class: 'seg-btn', type: 'button', lang: l === 'jp' ? 'ja' : 'zh-Hant', 'aria-pressed': String(l === lang()),
    onclick: async () => {
      const was = lang();
      if (!(await useLang(l))) return;
      prefs.set('lang', l);
      if (was !== l) rerender?.();
    },
  }, name));
  return [h('div', { class: 'drawer-item seg', role: 'group', 'aria-label': t().language }, h('span', {}, t().language), h('span', { class: 'seg-btns' }, btns))];
}
