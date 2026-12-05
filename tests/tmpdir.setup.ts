// Every vitest run gets its own TMPDIR (inherited by the forked workers and, through CHILD_ENV, the scripts the
// pipeline spawns) and removes it at the end, so the mkdtempSync dirs never pile up in /tmp. The Python unittest
// step after vitest is outside this and cleans its TemporaryDirectory in tearDown.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default function setup(): () => void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sekai-reader-test-'));
  process.env.TMPDIR = dir;
  return () => fs.rmSync(dir, { recursive: true, force: true });
}
