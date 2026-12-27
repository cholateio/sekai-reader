const STORE = 'sekai-reader:';

// Only reader preferences live in localStorage; episode content never does (spec: no localStorage scripts).
// `fav` is the reader's own collection, not a setting (AGENTS.md Constraints): its key and format never change, and
// nothing here can delete it; only `pos:*` keys are ever removed (recent.ts).
type PrefKey = 'bw' | 'dark' | 'lite' | 'textsize' | 'lang' | 'recent' | 'fav' | `pos:${string}`;
const ALLOWED = /^(bw|dark|lite|textsize|lang|recent|fav|pos:[a-z0-9_]+)$/;

export const prefs = {
  get<T>(k: PrefKey, d: T): T {
    try {
      const v = localStorage.getItem(STORE + k);
      return v == null ? d : (JSON.parse(v) as T);
    } catch { return d; }
  },
  remove(k: `pos:${string}`): void {
    if (!k.startsWith('pos:')) throw new Error(`only reading positions are removed, not ${k}`);
    try { localStorage.removeItem(STORE + k); } catch { /* storage unavailable */ }
  },
  /** Stored pref keys (without the site prefix). */
  keys(): string[] {
    try {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(STORE)) out.push(k.slice(STORE.length)); }
      return out;
    } catch { return []; }
  },
  set(k: PrefKey, v: unknown): void {
    if (!ALLOWED.test(k)) throw new Error(`unknown pref key ${k}`);
    try { localStorage.setItem(STORE + k, JSON.stringify(v)); } catch { /* storage unavailable: prefs are best-effort */ }
  },
};
