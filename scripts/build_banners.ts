// Usage: npx tsx scripts/build_banners.ts
// Converts assets/raw/banner/{bundle}.webp into assets/public/banner/{bundle}.webp (720 wide) and
// assets/public/banner/s/{bundle}.webp (200 wide), and the JP server's assets/raw/jp/banner/ into
// assets/public/banner/jp/ the same way, skipping ones already built, then rewrites the manifest.
// Prints one JSON line {built, changed, failed}: the pipeline deploys when anything was built or the manifest
// changed, and refetches the bundles in `failed` (jp/{bundle} for the JP server's; their raw file could not be decoded and was deleted).
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { writeManifest } from './manifest';

const SIZES = [{ dir: '', width: 720 }, { dir: 's', width: 200 }];
const QUALITY = 80;

export interface BannerBuild { built: number; changed: boolean; failed: string[] }

/** Where each server's banners are read and written; `mark` prefixes the JP server's in `failed`, since bundle names are shared. */
const SERVERS = [{ src: ['banner'], out: ['banner'], mark: '' }, { src: ['jp', 'banner'], out: ['banner', 'jp'], mark: 'jp/' }];

export async function buildBanners(raw: string, pub: string, log: (line: string) => void = console.log): Promise<BannerBuild> {
  let built = 0;
  const failed: string[] = [], bad: string[] = [];
  for (const { src: from, out, mark } of SERVERS) {
    const src = join(raw, ...from);
    const files = existsSync(src) ? readdirSync(src).filter(f => /^[a-z0-9_]+\.webp$/.test(f)).sort() : [];
    for (const f of files) {
      const outs = SIZES.map(s => ({ ...s, path: join(pub, ...out, s.dir, f) }));
      if (outs.every(o => existsSync(o.path))) continue;
      try {
        for (const o of outs) {
          mkdirSync(join(pub, ...out, o.dir), { recursive: true });
          await sharp(join(src, f)).resize({ width: o.width, withoutEnlargement: true }).webp({ quality: QUALITY }).toFile(o.path);
        }
        built++;
      } catch (e) {
        log(`banner ${mark}${f}: ${e instanceof Error ? e.message : String(e)}`);
        for (const o of outs) rmSync(o.path, { force: true });
        failed.push(mark + f.slice(0, -5));
        bad.push(join(src, f));
      }
    }
  }
  const { changed } = writeManifest(pub);
  // Only after the manifest is written: if that throws, the bad raw file stays and the next run reports it again.
  for (const p of bad) rmSync(p, { force: true });
  return { built, changed, failed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  buildBanners('assets/raw', 'assets/public').then(r => { console.log(JSON.stringify(r)); }, err => { console.error(err); process.exit(1); });
}
