// Shared by build_episode.ts and build_banners.ts: manifest.json lists what assets/public holds, so the
// reader never requests a file that is not deployed.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** jp: Japanese episodes (episodes/jp/), jpBanners: JP-server banners (banner/jp/); each present only once one is built.
 *  chibis/chibiNoflip appear only once a chibi set is deployed, so a site without them keeps the older shape. */
export interface ManifestFile { episodes: string[]; bg: string[]; sd: number[]; banners: string[]; jp?: string[]; jpBanners?: string[]; chibis?: string[]; chibiNoflip?: string[] }

const names = (dir: string, re: RegExp) =>
  existsSync(dir) ? readdirSync(dir).map(f => re.exec(f)?.[1]).filter((x): x is string => !!x).sort() : [];

export const SKELETON = 'v2_sd_main.skel';
/** A chibi set folder as the catalogue names it (build_index.py); mirrored by the publish gate's allow list. */
export const CHIBI_SET = /^v2_sd_\d{2}[a-z]+_[a-z0-9_]+$/;
export const SET_FILES = ['sekai_atlas.atlas.txt', 'sekai_atlas.png'];

/** Sets under `dir` with both files on disk; none without the shared skeleton, which every set needs. */
export function completeSets(dir: string): string[] {
  if (!existsSync(join(dir, SKELETON))) return [];
  return readdirSync(dir).filter(n => CHIBI_SET.test(n) && SET_FILES.every(f => existsSync(join(dir, n, f)))).sort();
}

function noflip(catalogue: string): string[] {
  try {
    const l = (JSON.parse(readFileSync(catalogue, 'utf8')) as { noflip?: unknown }).noflip;
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

/** Rewrites manifest.json atomically; changed = its content differs from what was there.
 *  catalogue: data/chibi-index.json, read only for its `noflip` list (the catalogue itself is never deployed). */
export function writeManifest(pub: string, catalogue = 'data/chibi-index.json'): ManifestFile & { changed: boolean } {
  // A banner is listed only when both sizes exist (list thumbnail and event-page backdrop).
  const banners = (dir: string) => {
    const small = new Set(names(join(dir, 's'), /^([a-z0-9_]+)\.webp$/));
    return names(dir, /^([a-z0-9_]+)\.webp$/).filter(b => small.has(b));
  };
  const m: ManifestFile = {
    episodes: names(join(pub, 'episodes'), /^(.+)\.json$/),
    bg: names(join(pub, 'bg'), /^(.+)\.webp$/),
    sd: names(join(pub, 'sd'), /^chr_sd_(\d+)_01\.webp$/).map(Number).sort((a, b) => a - b),
    banners: banners(join(pub, 'banner')),
  };
  const jp = names(join(pub, 'episodes', 'jp'), /^([a-z0-9_]+)\.json$/);
  if (jp.length) m.jp = jp;
  const jpBanners = banners(join(pub, 'banner', 'jp'));
  if (jpBanners.length) m.jpBanners = jpBanners;
  const chibis = completeSets(join(pub, 'chibi'));
  if (chibis.length) {
    m.chibis = chibis;
    m.chibiNoflip = noflip(catalogue).filter(n => chibis.includes(n)).sort();
  }
  const path = join(pub, 'manifest.json');
  const text = JSON.stringify(m);
  const changed = !existsSync(path) || readFileSync(path, 'utf8') !== text;
  if (changed) {
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  }
  return Object.assign(m, { changed });
}
