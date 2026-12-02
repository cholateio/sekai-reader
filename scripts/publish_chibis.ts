// Usage: npx tsx scripts/publish_chibis.ts
// Spine chibis (spec 2026-11-18, phase 4): copies the fetched raw files (assets/raw/chibi/) into assets/public/chibi/
// and rewrites the manifest, whose `chibis` lists the sets the reader may ask for. No requests; the pipeline runs it
// every fetch phase and deploys when anything was copied or the manifest changed.
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { completeSets, SET_FILES, SKELETON, writeManifest } from './manifest';

export interface ChibiPublish { copied: number; changed: boolean; sets: number }

export function publishChibis(raw = 'assets/raw', pub = 'assets/public', catalogue?: string): ChibiPublish {
  const src = join(raw, 'chibi'), out = join(pub, 'chibi');
  // Staged beside assets/public, not inside it: a run killed mid-copy leaves no partial file to sync or deploy.
  const tmp = join(dirname(pub), '.chibi-tmp');
  let copied = 0;
  const put = (rel: string) => {
    const dest = join(out, rel);
    if (existsSync(dest)) return;
    mkdirSync(dirname(dest), { recursive: true });
    mkdirSync(tmp, { recursive: true });
    const staged = join(tmp, String(copied));
    copyFileSync(join(src, rel), staged);
    renameSync(staged, dest);
    copied++;
  };
  const sets = completeSets(src);
  if (sets.length) {
    put(SKELETON);
    for (const n of sets) for (const f of SET_FILES) put(join(n, f));
  }
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(pub, { recursive: true });
  const { changed } = writeManifest(pub, catalogue);
  return { copied, changed, sets: sets.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { console.log(JSON.stringify(publishChibis())); } catch (err) { console.error(err); process.exit(1); }
}
