import type { Episode } from '../scenario/types';
import { lang, type Lang } from './lang';

/** banners: event bundles whose home banner is deployed (spec 2026-11-07); absent in older manifests.
 *  jp: deployed Japanese episodes (episodes/jp/). jpBanners: deployed JP-server banners (banner/jp/).
 *  chibis: deployed Spine chibi sets, chibiNoflip: those the game never mirrors (spec 2026-11-18). */
export interface Manifest { bg: string[]; sd: number[]; episodes: string[]; banners?: string[]; jp?: string[]; jpBanners?: string[]; chibis?: string[]; chibiNoflip?: string[] }

/** Deployed banner of an event: `small` is the 200-wide list thumbnail, otherwise the 720-wide backdrop.
 *  The JP server's own banner wins where the manifest view lists it (manifestIn), else the TC one stands in. */
export function bannerUrl(m: Manifest, bundle: string, small = false): string | null {
  if (!SID.test(bundle)) return null;
  const dir = m.jpBanners?.includes(bundle) ? '/banner/jp/' : m.banners?.includes(bundle) ? '/banner/' : null;
  return dir && `${dir}${small ? 's/' : ''}${bundle}.webp`;
}

const SID = /^[a-z0-9_]+$/;

/** The manifest as one language's pages see it: `episodes` are that language's, and only Japanese ones see `jpBanners`. */
export const manifestIn = (m: Manifest, l: Lang): Manifest => (l === 'jp' ? { ...m, episodes: m.jp ?? [] } : { ...m, jpBanners: undefined });

const available = new WeakMap<Manifest, Set<string>>();
/**
 * Whether at least one episode of the event is deployed. An empty episode list means the manifest failed to
 * load; the router then still tries every episode, so everything counts as readable rather than hidden.
 */
export function isReadable(m: Manifest, e: { eps: readonly (readonly [number, string, string, ...unknown[]])[] }): boolean {
  if (!m.episodes.length) return true;
  let set = available.get(m);
  if (!set) available.set(m, set = new Set(m.episodes));
  return e.eps.some(x => set.has(x[2]));
}

export async function loadEpisode(sid: string): Promise<Episode | null> {
  if (!SID.test(sid)) return null;
  try {
    const res = await fetch(lang() === 'jp' ? `/episodes/jp/${sid}.json` : `/episodes/${sid}.json`);
    if (!res.ok) return null;
    const ep = (await res.json()) as Episode;
    return ep && Array.isArray(ep.lines) && Array.isArray(ep.scenes) ? ep : null;
  } catch { return null; }
}

export async function loadManifest(): Promise<Manifest> {
  const empty: Manifest = { bg: [], sd: [], episodes: [], banners: [] };
  try {
    const res = await fetch('/manifest.json');
    if (!res.ok) return empty;
    const m = (await res.json()) as Partial<Manifest>;
    const strings = (l: unknown) => (Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []);
    const chibis = strings(m.chibis);
    const jp = strings(m.jp);
    const jpBanners = strings(m.jpBanners);
    return {
      bg: Array.isArray(m.bg) ? m.bg : [],
      sd: Array.isArray(m.sd) ? m.sd : [],
      episodes: Array.isArray(m.episodes) ? m.episodes : [],
      banners: strings(m.banners),
      ...(jp.length ? { jp } : {}),
      ...(jpBanners.length ? { jpBanners } : {}),
      ...(chibis.length ? { chibis, chibiNoflip: strings(m.chibiNoflip) } : {}),
    };
  } catch { return empty; }
}
