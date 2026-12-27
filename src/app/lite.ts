import { h } from '../render/dom';
import { t } from './lang';
import { prefs } from './storage';

// 效能模式 (owner 2026-12-06: a Pixel heats up after a few episodes; the animated chibis are the load): the Spine
// chibis are drawn once in their pose and held instead of animating (SpineChibiArt.setFrozen).

// The choice made this session, so the switch still works when storage is blocked (writes are best-effort).
let chosen: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();

export function isLite(): boolean {
  return chosen ?? prefs.get<unknown>('lite', false) === true;
}

/** Called when the switch flips, until `signal` (the page's lifetime) aborts. */
export function onLite(cb: (on: boolean) => void, signal: AbortSignal): void {
  if (signal.aborted) return;
  listeners.add(cb);
  signal.addEventListener('abort', () => listeners.delete(cb), { once: true });
}

/** Drawer switch shown on every page (below 深色模式). */
export function liteToggle(): HTMLElement {
  const btn = h('button', {
    class: 'drawer-item toggle', 'aria-pressed': String(isLite()), 'aria-label': t().lite,
    onclick: () => {
      const v = !isLite();
      chosen = v;
      prefs.set('lite', v);
      btn.setAttribute('aria-pressed', String(v));
      for (const cb of [...listeners]) cb(v);
    },
  }, h('span', {}, t().lite, h('small', { class: 'hint' }, t().liteHint)), h('i', { class: 'switch', 'aria-hidden': 'true' }));
  return btn;
}

/** Tests only: forget this session's choice. */
export function resetLiteChoice(): void { chosen = null; }
