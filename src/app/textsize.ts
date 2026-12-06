import { h } from '../render/dom';
import { prefs } from './storage';

// Comic text size (owner 2026-12-06, reversing the fixed 14px of 2026-11-02): 小 13 / 中 14 / 大 16 px. Every comic
// size is in em of --reader-size, and the narrow-panel layouts switch on container width in em (comic.css), so one
// rule covers both a larger size and a narrower screen. 17px was measured and left out: at 360px a fifth of the
// bubbles ran to four lines or more.
export type TextSize = 's' | 'm' | 'l';
export const TEXT_PX: Record<TextSize, number> = { s: 13, m: 14, l: 16 };
const LABEL: Record<TextSize, string> = { s: '小', m: '中', l: '大' };

// This session's choice, so the control still works when storage is blocked (writes are best-effort).
let chosen: TextSize | null = null;

export function textSize(): TextSize {
  const v = chosen ?? prefs.get<unknown>('textsize', 'm');
  return v === 's' || v === 'l' ? v : 'm';
}

/** Reader drawer row 「字級 小｜中｜大」; onChange runs after the choice is stored. */
export function textSizeControl(onChange: (s: TextSize) => void): HTMLElement {
  const order: TextSize[] = ['s', 'm', 'l'];
  const btns = order.map(s => h('button', {
    class: 'seg-btn', 'aria-pressed': String(s === textSize()),
    onclick: () => {
      if (s === textSize()) return;
      chosen = s;
      prefs.set('textsize', s);
      btns.forEach((b, i) => b.setAttribute('aria-pressed', String(order[i] === s)));
      onChange(s);
    },
  }, LABEL[s]));
  return h('div', { class: 'drawer-item seg', role: 'group', 'aria-label': '漫畫字級' }, h('span', {}, '字級'), h('span', { class: 'seg-btns' }, btns));
}

/** Tests only: forget this session's choice. */
export function resetTextSizeChoice(): void { chosen = null; }
