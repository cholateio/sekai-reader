// Publish boundary for the AGENTS.md constraint on running events. Vite copies all of assets/public into dist, so
// the whole tree is checked against the layout the build scripts write; an episode must be a closed event's
// top-level episodes/{sid}.json whose content says the same sid; a main-story chapter's episode (`mains`, spec
// 2026-12-06: the guideline allows main stories) needs no close time. Japanese episodes live in episodes/jp/ and are judged the same way by the JP server's index
// alone (spec 2026-12-26): neither server's close time unlocks the other's script. Any other path fails the build instead of shipping.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import { isClosed, mainsOf, type IndexFile } from './pipeline/state';

const ALLOWED = [
  /^manifest\.json$/, /^bg\/[A-Za-z0-9_]+\.webp$/, /^sd\/chr_sd_\d+_01\.webp$/,
  /^banner\/[a-z0-9_]+\.webp$/, /^banner\/s\/[a-z0-9_]+\.webp$/,
  // Spine chibis (spec 2026-11-18, phase 4), as scripts/publish_chibis.ts lays them out.
  /^chibi\/v2_sd_main\.skel$/, /^chibi\/v2_sd_\d{2}[a-z]+_[a-z0-9_]+\/sekai_atlas\.(atlas\.txt|png)$/,
];
const EPISODE = /^episodes\/(jp\/)?([a-z0-9_]+)\.json$/;

/** Which episode ids may be public now, by one server's index. */
function openSids(index: IndexFile, now: Date): Set<string> {
  return new Set([...index.events.filter(e => isClosed(e, now)), ...mainsOf(index)].flatMap(e => e.eps.map(([, , sid]) => sid)));
}

/** An index opens only the episodes of the server it is marked for; a missing or wrong mark opens none. */
export function unpublishable(publicDir: string, index: IndexFile, now: Date, jp?: IndexFile | null): string[] {
  if (!fs.existsSync(publicDir)) return [];
  const open = index.server === 'tc' ? openSids(index, now) : new Set<string>();
  const openJp = jp?.server === 'jp' ? openSids(jp, now) : new Set<string>();
  const bad: string[] = [];
  const walk = (rel: string) => {
    for (const f of fs.readdirSync(path.join(publicDir, rel))) {
      const r = rel ? `${rel}/${f}` : f;
      const abs = path.join(publicDir, r);
      if (fs.statSync(abs).isDirectory()) { walk(r); continue; }
      const m = EPISODE.exec(r);
      if (!m) { if (!ALLOWED.some(re => re.test(r))) bad.push(r); continue; }
      let sid: unknown;
      try { sid = (JSON.parse(fs.readFileSync(abs, 'utf8')) as { sid?: unknown }).sid; } catch { sid = undefined; }
      if (!(m[1] ? openJp : open).has(m[2]) || sid !== m[2]) bad.push(r);
    }
  };
  walk('');
  return bad.sort();
}

const JP_INDEX = path.join('data', 'jp-event-index.json');
const readIndex = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) as IndexFile : null);

/** Runs in every production build (npm run build, check:layout, a bare vite build) before anything reaches dist. */
export function publishableGate(publicDir = path.join('assets', 'public'), indexPath = path.join('data', 'tc-event-index.json'), jpIndexPath = JP_INDEX): Plugin {
  return {
    name: 'sekai-publishable',
    apply: 'build',
    buildStart() {
      const index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as IndexFile;
      const bad = unpublishable(publicDir, index, new Date(), readIndex(jpIndexPath));
      if (bad.length) this.error(`not publishable (running or unknown event, sid mismatch, or unexpected path): ${bad.join(', ')}`);
    },
  };
}

function main(): number {
  const index = JSON.parse(fs.readFileSync('data/tc-event-index.json', 'utf8')) as IndexFile;
  const bad = unpublishable(path.join('assets', 'public'), index, new Date(), readIndex(JP_INDEX));
  if (bad.length) {
    console.error(`not publishable (running or unknown event, sid mismatch, or unexpected path): ${bad.join(', ')}`);
    console.error('remove them from assets/public (and the R2 public/ copy) or wait for the event to close');
    return 1;
  }
  console.log('publishable: assets/public matches the expected layout and every episode belongs to a closed event or a main story');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main());
