// Usage: npm run build:episode <sid> [--lang jp]
// --lang jp: reads assets/raw/jp/{sid}.asset and writes episodes/jp/{sid}.json; its backgrounds and character images
// are the shared ones.
// Reads assets/raw/{sid}.asset (+ raw bg/sd images) and writes reader-ready files into assets/public/ (Vite publicDir).
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { episodePath, loadChibis, publishedEpisode, rawPath } from './episode_json';
import { writeManifest } from './manifest';
import type { Lang } from '../src/scenario/parse';

const RAW = 'assets/raw';
const PUB = 'assets/public';
const BG_LONG_EDGE = 1280;
const BG_QUALITY = 82;

async function main(): Promise<number> {
  const sid = process.argv[2];
  const rest = process.argv.slice(3).join(' ');
  if (!sid || !/^[a-z0-9_]+$/.test(sid) || (rest !== '' && rest !== '--lang jp')) { console.error('usage: build_episode <sid> [--lang jp]'); return 2; }
  const lang: Lang = rest === '--lang jp' ? 'jp' : 'tc';
  const other: Lang = lang === 'jp' ? 'tc' : 'jp';
  const src = rawPath(RAW, sid, lang), dest = episodePath(PUB, sid, lang);
  if (!existsSync(src)) { console.error(`missing ${src}`); return 1; }
  for (const d of [dirname(dest), join(PUB, 'bg'), join(PUB, 'sd')]) mkdirSync(d, { recursive: true });

  const chibis = loadChibis();
  const ep = publishedEpisode(RAW, sid, chibis, lang);
  if (ep.names === null) console.log(`episode ${sid}: speaker labels do not map onto the ${other} script`);
  // The one built earlier gains this script's speaker labels. Only a published file is rewritten, never created:
  // the other language has its own close time.
  const twin = episodePath(PUB, sid, other);
  if (existsSync(twin) && existsSync(rawPath(RAW, sid, other))) writeFileSync(twin, JSON.stringify(publishedEpisode(RAW, sid, chibis, other)));
  writeFileSync(dest, JSON.stringify(ep));
  console.log(`episode ${sid}: ${ep.lines.length} lines, ${ep.scenes.length} scenes, ${ep.lines.filter(l => l.chibi).length} with a chibi`);

  const needed = new Set<string>();
  for (const id of [ep.firstBg, ...ep.lines.map(l => l.bg), ...ep.scenes.map(s => s.bg)]) if (id) needed.add(id);
  const missing: string[] = [];
  for (const id of needed) {
    const raw = join(RAW, 'bg', `${id}.webp`);
    // fetch_episode marks backgrounds the mirror lacks; those panels render plain (not in the manifest).
    if (!existsSync(raw)) { if (existsSync(join(RAW, 'bg', `${id}.missing`))) console.log(`bg ${id}: missing on the mirror, plain panels`); else missing.push(id); continue; }
    const out = join(PUB, 'bg', `${id}.webp`);
    const info = await sharp(raw)
      .resize({ width: BG_LONG_EDGE, height: BG_LONG_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: BG_QUALITY })
      .toFile(out);
    console.log(`bg ${id}: ${info.width}x${info.height}, ${Math.round(info.size / 1024)} KB`);
  }

  const sdDir = join(RAW, 'sd');
  if (existsSync(sdDir)) for (const f of readdirSync(sdDir)) {
    if (/^chr_sd_\d+_01\.webp$/.test(f)) copyFileSync(join(sdDir, f), join(PUB, 'sd', f));
  }

  const manifest = writeManifest(PUB);
  console.log(`manifest: episodes=${manifest.episodes.join(',')} jp=${manifest.jp?.length ?? 0} bg=${manifest.bg.join(',')} sd=${manifest.sd.join(',')} banners=${manifest.banners.length}`);

  if (missing.length) { console.error(`missing backgrounds: ${missing.join(', ')}`); return 1; }
  return 0;
}

main().then(code => process.exit(code), err => { console.error(err); process.exit(1); });
