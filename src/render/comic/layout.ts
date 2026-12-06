import { h } from '../dom';

type Kind = 'bleed' | 'pn' | 'flat';
const kindOf = (r: Element): Kind =>
  r.classList.contains('pn') ? (r.classList.contains('est') ? 'bleed' : 'pn')
    : r.classList.contains('split') || r.classList.contains('pair') ? 'pn' : 'flat';

// Extra space kept above an est that starts a new scene without a trans card (pacing beat).
const SCENE_GAP = 20;

/**
 * Wraps every .pn in .pw and slants shared borders. Row k's data-edge is its bottom slant; the next row's top
 * uses the same direction. Slants only occur between two framed rows. Seams are sized so the VISIBLE paper
 * between rows is G everywhere: the row gap is G + two ink lines (the .pw drop-shadow), a slanted seam pulls
 * the lower row up by S so its top edge runs parallel to the upper bottom edge, and an est (.pw.bleed, no ink)
 * side gives back one ink width.
 */
export function applyEdges(root: HTMLElement, S = 22, G = 10, INK = 2.5): void {
  root.style.gap = `${G + 2 * INK}px`;
  const rows = [...root.children].filter(r => !r.classList.contains('credit')) as HTMLElement[];
  const kinds = rows.map(kindOf);
  const dirs = rows.slice(0, -1).map((r, k) => {
    const d = Number(r.dataset.edge ?? 0);
    return kindOf(r) === 'pn' && kindOf(rows[k + 1]) === 'pn' && (d === 1 || d === -1) ? d : 0;
  });
  const yTop = (d: number, f: number) => (d === 1 ? S * f : d === -1 ? S * (1 - f) : 0);
  const yBot = (d: number, f: number) => (d === 1 ? S * (1 - f) : d === -1 ? S * f : 0);

  rows.forEach((row, k) => {
    const dt = k ? dirs[k - 1] : 0;
    const db = k < dirs.length ? dirs[k] : 0;
    let parts: [HTMLElement, number, number][];
    if (row.classList.contains('pn')) parts = [[row, 0, 1]];
    else if (row.classList.contains('split') || row.classList.contains('pair')) {
      const n = row.children.length;
      parts = [...row.children].map((c, i) => [c as HTMLElement, i / n, (i + 1) / n]);
    } else return;
    for (const [pn, a, b] of parts) {
      const wrap = h('div', { class: 'pw' + (kindOf(row) === 'bleed' ? ' bleed' : '') });
      if (pn.classList.contains('scene-start')) { pn.classList.remove('scene-start'); wrap.classList.add('scene-start'); }
      pn.replaceWith(wrap);
      wrap.append(pn);
      const tl = yTop(dt, a), tr = yTop(dt, b), bl = yBot(db, a), br = yBot(db, b);
      pn.style.setProperty('clip-path', `polygon(0 ${tl}px, 100% ${tr}px, 100% calc(100% - ${br}px), 0 calc(100% - ${bl}px))`);
      pn.style.setProperty('--st', `${Math.max(tl, tr)}px`);
      pn.style.setProperty('--sb', `${Math.max(bl, br)}px`);
      // Per-corner bottom slant: figures run down to the clipped edge above where they stand (comic.css .at-*).
      pn.style.setProperty('--sbl', `${bl}px`);
      pn.style.setProperty('--sbr', `${br}px`);
      // A pair's halves stack when the comic is narrow for its text size (comic.css @container): then the first
      // half takes the row's whole top slant and the last its whole bottom slant, and the seam between is flat.
      if (row.classList.contains('pair')) {
        const i = parts.findIndex(x => x[0] === pn), last = parts.length - 1;
        const [stl, str] = i === 0 ? [yTop(dt, 0), yTop(dt, 1)] : [0, 0];
        const [sbl, sbr] = i === last ? [yBot(db, 0), yBot(db, 1)] : [0, 0];
        pn.style.setProperty('--clip-s', `polygon(0 ${stl}px, 100% ${str}px, 100% calc(100% - ${sbr}px), 0 calc(100% - ${sbl}px))`);
        pn.style.setProperty('--st-s', `${Math.max(stl, str)}px`);
        pn.style.setProperty('--sb-s', `${Math.max(sbl, sbr)}px`);
        pn.style.setProperty('--sbl-s', `${sbl}px`);
        pn.style.setProperty('--sbr-s', `${sbr}px`);
      }
    }
  });

  const placed = [...root.children].filter(r => !r.classList.contains('credit')) as HTMLElement[];
  placed.forEach((row, k) => {
    if (!k || kinds[k] === 'flat' || kinds[k - 1] === 'flat') return;
    const pull = (dirs[k - 1] ? S : 0) + INK * (Number(kinds[k] === 'bleed') + Number(kinds[k - 1] === 'bleed'));
    const sceneStart = row.classList.contains('scene-start');
    const margin = sceneStart ? SCENE_GAP - pull : -pull;
    row.style.marginTop = margin ? `${margin}px` : '';
  });
}
