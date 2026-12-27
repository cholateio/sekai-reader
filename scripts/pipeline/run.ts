// Usage: tsx scripts/pipeline/run.ts <plan|fetch|direct|mark-deployed> [--event N] [--direct N]
// env: BACKFILL (on|off), JAPANESE (on|off), CHIBIS (on|off), DIRECT_DAILY_USD (default 20), ANTHROPIC_API_KEY (absent: no storyboard API calls).
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { parseScenario, type Lang } from '../../src/scenario/parse';
import type { RawScenario } from '../../src/scenario/types';
import { validateStoryboard } from '../../src/storyboard/validate';
import { collectBatches, PROMPT_VERSION, reconcile, requeueForPrompt, submitDue, type DirectorDeps } from './director';
import {
  authorizeDirect, BANNER_MAX, bannerLane, isRunning, jpBannerLane, mainBannerLane, recordJpBanner, recordMainBanner, chibiDue, chibiLane, dayOf, dueEpisodes, loadState, pickEvent, recordBanner, recordChibi, recordChibiLane, recordChibiSkel, recordFetch, saveState, seedState,
  spentToday, syncIndex, syncJp,
  type FetchStatus, type IndexFile, type PipelineState,
} from './state';

export interface BannersResult {
  status: 'done' | 'error'; requests: number; error?: string;
  events: { id: number; status: 'done' | 'missing' | 'error' }[];
  /** Main-story banners by name (spec 2026-12-06); absent when none were asked. */
  mains?: { name: string; status: 'done' | 'missing' | 'error' }[];
}
export interface ChibisResult {
  status: 'done' | 'error'; requests: number; error?: string;
  skel: 'done' | 'missing' | 'error' | null;
  chibis: { name: string; status: 'done' | 'missing' | 'error' }[];
}
/** reported: the child printed a valid result line (else it may have replaced some files before dying);
 *  ok: reported and no episode failed. */
export interface RebuildResult { ok: boolean; reported: boolean; checked: number; changed: number; skipped: string[]; failed: string[] }
export interface FetchResult { status: FetchStatus; requests: number; sids: string[]; error?: string; removed?: string[] }
export interface RunDeps {
  statePath: string; indexPath: string; boardsDir: string;
  /** Bucket-relative paths the workflow's sync-up step deletes from R2 (rclone copy never deletes). */
  r2DeletePath?: string;
  /** The JP server's index; read only while env.japanese is on. */
  jpIndexPath?: string;
  fetchEvent(id: number, lang: Lang): Promise<FetchResult>;
  buildEpisode(sid: string, lang: Lang): Promise<boolean>;
  /** Whether the committed storyboard suits that language's script; null when there is no board yet. */
  boardFits?(sid: string, lang: Lang): boolean | null;
  /** Banner lane (spec 2026-11-07): home banners of at most 4 events, one request each. */
  fetchBanners(ids: number[], mains?: string[], lang?: Lang): Promise<BannersResult>;
  /** Converts raw banners that have no public copy yet and rewrites the manifest; failed = undecodable bundles
   *  (jp/{bundle} for the JP server's). */
  buildBanners(): Promise<{ ok: boolean; built: number; changed: boolean; failed: string[] }>;
  /** Whether a fetched banner's raw file is still on disk (build_banners deletes undecodable ones). */
  hasRawBanner?(name: string, lang: Lang): boolean;
  /** Chibi lane (spec 2026-11-18): at most 4 sets, two requests each, plus the shared skeleton once. */
  fetchChibis(names: string[], catalogue: string): Promise<ChibisResult>;
  /** data/chibi-index.json as committed at HEAD, never the copy this run just rebuilt from the master data; null when absent. */
  chibiCatalogue(): string | null;
  /** Local copy of the fetched chibis into assets/public (scripts/publish_chibis.ts); no requests. */
  publishChibis(): Promise<{ ok: boolean; copied: number; changed: boolean }>;
  /** siteFingerprint of the working tree; compared with the state's deployedSite. */
  siteHash(): string;
  /** siteFingerprint of EPISODE_PATHS; compared with the state's episodeBuild. */
  episodeBuildKey(): string;
  /** Rewrites the published episode JSON from the raw scripts (scripts/rebuild_episodes.ts). */
  rebuildEpisodes(): Promise<RebuildResult>;
  /** null without ANTHROPIC_API_KEY: the direct phase makes no API calls. runOnce supplies persist. */
  director: Omit<DirectorDeps, 'persist'> | null;
  env: { backfill: boolean; dailyCapUsd: number; chibis?: boolean; japanese?: boolean };
  now(): Date; log(line: string): void;
  sleep(ms: number): Promise<void>;
}
export type Phase = 'plan' | 'fetch' | 'direct' | 'mark-deployed';
export interface RunOptions { phase: Phase; event?: number; direct?: number }
export interface RunSummary {
  phase: Phase; picked?: { id: number; reason: string; lang?: 'jp' }; misfits?: string[]; fetch?: FetchResult; built: string[]; authorized: number[];
  reconciled?: { adopted: string[] }; collected?: { done: string[]; retry: string[]; fallback: string[]; pending: string[] };
  submitted: string[]; skipped: string[]; deploy: boolean; spentToday?: number; failed?: string;
  /** plan phase: why this run needs the R2 assets; empty = idle. */
  work?: string[];
  banners?: { requests: number; done: (number | string)[]; missing: (number | string)[]; built: number };
  chibis?: { requests: number; skel: ChibisResult['skel']; done: string[]; missing: string[] };
  rebuilt?: RebuildResult;
}

const BANNER_GAP_MS = 5_000;
const EXIT_STATUS: Record<number, FetchStatus> = { 0: 'done', 3: 'jp', 4: 'partial', 5: 'missing' };

export function fetchResultFromChild(code: number, lastLine: string): FetchResult {
  const status = EXIT_STATUS[code];
  if (!status) {
    try {
      const r = JSON.parse(lastLine) as { requests?: number; error?: string; removed?: unknown };
      const removed = Array.isArray(r.removed) ? r.removed.filter((x): x is string => typeof x === 'string' && /^[a-z0-9_]+\.asset$/.test(x)) : [];
      return { status: 'error', requests: Number(r.requests) || 0, sids: [], error: String(r.error ?? `exit ${code}`), ...(removed.length ? { removed } : {}) };
    } catch {
      return { status: 'error', requests: 0, sids: [], error: `exit ${code} without a result line` };
    }
  }
  try {
    const r = JSON.parse(lastLine) as FetchResult;
    if (r.status !== status || !Array.isArray(r.sids)) throw new Error('mismatch');
    const removed = Array.isArray(r.removed) ? r.removed.filter((x): x is string => typeof x === 'string') : [];
    return { status, requests: Number(r.requests) || 0, sids: r.sids, ...(removed.length ? { removed } : {}) };
  } catch {
    return { status: 'error', requests: 0, sids: [], error: `exit ${code} without a result line` };
  }
}

/**
 * Repo files the site build reads besides assets/ (which the fetch phase already flags for deploy): code, page,
 * static files, storyboards, build config and the event index (its `built` date is shown in the library).
 */
// Every local module vite.config.ts imports belongs here too (tests/pipeline.run.test.ts checks it): they shape dist.
export const SITE_PATHS = ['index.html', 'src', 'static', 'storyboards', 'data/tc-event-index.json', 'data/tc-event-outlines.json', 'data/jp-event-index.json', 'data/jp-event-outlines.json', 'vite.config.ts', 'scripts/security_headers.ts', 'scripts/check_publishable.ts', 'tsconfig.json', 'package.json', 'package-lock.json'];

/** What the episode JSON is made of besides the raw script: parser, shared writer and chibi catalogue. */
export const EPISODE_PATHS = ['src/scenario', 'scripts/episode_json.ts', 'data/chibi-index.json'];

export function siteFingerprint(root: string, paths = SITE_PATHS): string {
  const files: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) for (const f of fs.readdirSync(abs)) walk(path.posix.join(rel, f));
    else files.push(rel);
  };
  for (const p of paths) walk(p);
  const h = createHash('sha256');
  for (const f of files.sort()) h.update(f).update('\0').update(fs.readFileSync(path.join(root, f))).update('\0');
  return h.digest('hex');
}

const boardSids = (dir: string) =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)) : [];

export async function runOnce(d: RunDeps, o: RunOptions): Promise<RunSummary> {
  const sum: RunSummary = { phase: o.phase, built: [], authorized: [], submitted: [], skipped: [], deploy: false };
  const index = JSON.parse(fs.readFileSync(d.indexPath, 'utf8')) as IndexFile;
  const jp = d.env.japanese ? loadJpIndex(d) : null;
  const now = d.now();
  const s: PipelineState = loadState(d.statePath) ?? seedState(index, boardSids(d.boardsDir), now);
  try {
    if (o.phase === 'plan') planPhase(d, o, s, index, jp, sum);
    else if (o.phase === 'fetch') await fetchPhase(d, o, s, index, jp, sum);
    else if (o.phase === 'direct') await directPhase(d, s, index, jp, sum);
    else { s.pendingDeploy = false; s.deployedSite = d.siteHash(); }
  } catch (e) {
    sum.failed = e instanceof Error ? e.message : String(e);
    sum.deploy = s.pendingDeploy;
    saveState(d.statePath, s);
    throw Object.assign(e instanceof Error ? e : new Error(sum.failed), { summary: sum });
  }
  saveState(d.statePath, s);
  sum.deploy = s.pendingDeploy;
  sum.spentToday = spentToday(s, dayOf(now));
  return sum;
}

/** Null (Japanese lane idle this run) when the file is missing or is not marked as the JP server's: its close times
 *  decide what may be fetched, so another server's index must never stand in for it. */
function loadJpIndex(d: RunDeps): IndexFile | null {
  if (!d.jpIndexPath || !fs.existsSync(d.jpIndexPath)) { d.log('no JP index; Japanese scripts skipped'); return null; }
  const jp = JSON.parse(fs.readFileSync(d.jpIndexPath, 'utf8')) as IndexFile;
  if (jp.server === 'jp') return jp;
  d.log('the JP index is not marked server=jp; Japanese scripts skipped');
  return null;
}

/**
 * Reasons this run has work for the fetch, direct or deploy steps; each mirrors a condition those phases act on.
 * An idle run (no reasons) skips both R2 syncs, both phases and the deploy, so whatever they would do must show up
 * here. Not covered: reconcile adopting a batch lost by a crashed runner waits for the next run with work.
 */
export function workReasons(s: PipelineState, index: IndexFile, o: RunOptions, env: RunDeps['env'], now: Date, chibiNames: string[] = [], buildKey?: string, jp: IndexFile | null = null): string[] {
  const why: string[] = [];
  if (o.event !== undefined || (o.direct ?? 0) > 0) why.push('manual inputs');
  const picked = pickEvent(s, index, { backfill: env.backfill, now, forced: o.event, jp });
  if (picked) why.push(`event ${picked.id} (${picked.reason}${picked.lang ? ', Japanese' : ''})`);
  const events = bannerLane(s, index, now);
  const jpDue = jp ? jpBannerLane(s, jp, BANNER_MAX, now) : null;
  if (events.length || mainBannerLane(s, index, BANNER_MAX - events.length).length || jpDue?.ids.length || jpDue?.mains.length) why.push('banners due');
  if (env.chibis && chibiDue(s, chibiNames, dayOf(now))) why.push('chibis due');
  if (s.pendingDeploy) why.push('deploy pending');
  if (s.batches.length) why.push('batches in flight');
  if (s.promptVersion !== PROMPT_VERSION) why.push('prompt version changed');
  if (s.bannerBuildFailed) why.push('banner build retry');
  if (s.chibiPublishFailed) why.push('chibi publish retry');
  if (dueEpisodes(s, index, jp).length) why.push('storyboards due');
  if (buildKey !== undefined && buildKey !== s.episodeBuild && buildKey !== s.episodeBuildFailed) why.push('episode rebuild');
  return why;
}

function syncBoth(d: RunDeps, s: PipelineState, index: IndexFile, jp: IndexFile | null) {
  const added = syncIndex(s, index, d.now());
  if (added.length) d.log(`new events: ${added.join(', ')}`);
  const addedJp = jp ? syncJp(s, jp) : [];
  if (addedJp.length) d.log(`new Japanese events: ${addedJp.length}`);
}

function planPhase(d: RunDeps, o: RunOptions, s: PipelineState, index: IndexFile, jp: IndexFile | null, sum: RunSummary) {
  syncBoth(d, s, index, jp);
  if (d.siteHash() !== s.deployedSite && !s.pendingDeploy) {
    s.pendingDeploy = true;
    d.log('site sources changed since the last deploy');
  }
  sum.work = workReasons(s, index, o, d.env, d.now(), d.env.chibis ? parseChibiNames(d.chibiCatalogue()) : [], d.episodeBuildKey(), jp);
  d.log(sum.work.length ? `work: ${sum.work.join('; ')}` : 'idle: nothing to fetch, direct or deploy');
}

async function fetchPhase(d: RunDeps, o: RunOptions, s: PipelineState, index: IndexFile, jp: IndexFile | null, sum: RunSummary) {
  const now = d.now();
  syncBoth(d, s, index, jp);
  const picked = pickEvent(s, index, { backfill: d.env.backfill, now, forced: o.event, jp });
  if (picked) {
    sum.picked = picked;
    const lang: Lang = picked.lang ?? 'tc';
    d.log(`event ${picked.id} (${picked.reason}${picked.lang ? ', Japanese' : ''})`);
    const r = await d.fetchEvent(picked.id, lang);
    sum.fetch = r;
    d.log(`fetch ${picked.id}: ${r.status}, ${r.requests} requests`);
    let result: { status: FetchStatus; error?: string } = r;
    if (r.status === 'done' || r.status === 'partial' || r.status === 'missing') {
      for (const sid of r.sids) {
        if (!(await d.buildEpisode(sid, lang))) { result = { status: 'error', error: `build ${sid}` }; break; }
        sum.built.push(sid);
        // The reader falls back to the rule-based board for these; counted so a real mismatch shows up.
        if (d.boardFits?.(sid, lang) === false) (sum.misfits ??= []).push(sid);
      }
    }
    if (sum.misfits) d.log(`storyboards that do not fit the ${lang} script: ${sum.misfits.join(', ')}`);
    recordFetch(s, picked.id, result, now, lang);
    const gone = (r.removed ?? []).filter(f => /^[a-z0-9_]+\.asset$/.test(f)).map(f => (lang === 'jp' ? `raw/jp/${f}` : `raw/${f}`));
    if (gone.length && d.r2DeletePath) {
      fs.appendFileSync(d.r2DeletePath, gone.map(g => `${g}\n`).join(''));
      d.log(`rejected scripts to remove from R2: ${gone.join(', ')}`);
    }
  }
  await bannerPhase(d, s, index, jp, sum);
  await chibiPhase(d, s, sum);
  const pc = await d.publishChibis();
  if (pc.copied > 0 || pc.changed) { s.pendingDeploy = true; d.log(`publish chibis: ${pc.copied} files copied`); }
  // A failed publish leaves the deployed site as it was (an unlisted file is never requested); retry next hour.
  // The failed run may have rewritten the manifest before dying, so its first successful retry deploys regardless.
  if (pc.ok) { if (s.chibiPublishFailed) s.pendingDeploy = true; delete s.chibiPublishFailed; }
  else { s.chibiPublishFailed = true; d.log('publish chibis failed'); }
  await rebuildPhase(d, s, sum);
  if (o.event !== undefined) sum.authorized.push(...authorizeDirect(s, index, { eventIds: [o.event] }));
  if (o.direct && o.direct > 0) sum.authorized.push(...authorizeDirect(s, index, { newest: o.direct }));
  if (sum.authorized.length) d.log(`storyboards authorized: ${sum.authorized.join(', ')}`);
}

// After the queue, so an event whose images were fetched this hour gets its banner now.
async function bannerPhase(d: RunDeps, s: PipelineState, index: IndexFile, jp: IndexFile | null, sum: RunSummary) {
  const b: NonNullable<RunSummary['banners']> = { requests: 0, done: [], missing: [], built: 0 };
  sum.banners = b;
  const now = d.now();
  const lane = bannerLane(s, index, now);
  // Main-story banners take the slots the events leave, so a run still asks for at most BANNER_MAX banners.
  const mains = mainBannerLane(s, index, BANNER_MAX - lane.length);
  if (lane.length || mains.length) {
    if (sum.picked) await d.sleep(BANNER_GAP_MS);
    // fetch_episode --banners checks eligibility against the state file, so this run's results must be on disk.
    saveState(d.statePath, s);
    const r = await d.fetchBanners(lane, mains);
    b.requests = r.requests;
    d.log(`banners: ${r.status}, ${r.requests} requests`);
    // The child decides "today" by its own clock after this run picked the lane: record the day as read after it
    // returns (the later one if midnight passed), so a try made just after 00:00 UTC counts for that day.
    const triedOn = dayOf(d.now());
    const runningOn = (id: number) => {
      const ev = index.events.find(x => x.id === id);
      return ev && isRunning(ev, now) ? triedOn : undefined;
    };
    if (r.status === 'error') {
      d.log(`banners error: ${r.error ?? ''}`);
      // Requests may have gone out: a running event still counts as tried today.
      for (const id of lane) if (runningOn(id)) recordBanner(s, id, 'error', runningOn(id));
    } else for (const e of r.events) {
      if (!lane.includes(e.id)) continue;
      recordBanner(s, e.id, e.status, runningOn(e.id));
      if (e.status === 'done') b.done.push(e.id);
      else if (e.status === 'missing') b.missing.push(e.id);
    }
    if (r.status !== 'error') for (const m of r.mains ?? []) {
      if (!mains.includes(m.name)) continue;
      recordMainBanner(s, m.name, m.status);
      if (m.status === 'done') b.done.push(m.name);
      else if (m.status === 'missing') b.missing.push(m.name);
    }
  }
  if (jp) await jpBanners(d, s, jp, BANNER_MAX - lane.length - mains.length, sum, b);
  const built = await d.buildBanners();
  if (built.ok) delete s.bannerBuildFailed;
  else { s.bannerBuildFailed = true; d.log('build banners failed'); }
  b.built = built.built;
  if (built.built > 0 || built.changed) s.pendingDeploy = true;
  // Keys as in b.done: an event id or main-story banner name, with jp/ before the JP server's.
  const forget = (key: string) => {
    const isJp = key.startsWith('jp/'), k = isJp ? key.slice(3) : key;
    const mains = isJp ? s.jpMainBanner : s.mainBanner;
    if (mains?.[k] === 'done') { delete mains[k]; return; }
    const st: { banner?: string; bannerTriedAt?: string } | undefined = isJp ? s.jp?.[k] : s.events[k];
    if (st?.banner === 'done') delete st.banner;
    // A running event refetches the next day, not every hour.
    const ev = isJp ? undefined : index.events.find(e => String(e.id) === k);
    if (st && ev && isRunning(ev, now)) st.bannerTriedAt = dayOf(d.now());
  };
  // build_banners deleted these raw files; forget the record so the lane fetches them again.
  for (const name of built.failed) {
    const isJp = name.startsWith('jp/'), bundle = isJp ? name.slice(3) : name;
    const ev = (isJp ? jp : index)?.events.find(e => e.bundle === bundle);
    forget(ev ? `${isJp ? 'jp/' : ''}${ev.id}` : name);
    d.log(`banner ${name} could not be decoded; refetching`);
  }
  // No usable report: it may have died after deleting a bad file and before naming it, which would leave that banner
  // recorded as fetched for good. A raw file that is still there only needs the build again.
  if (!built.ok) for (const key of b.done.map(String)) {
    const isJp = key.startsWith('jp/'), k = isJp ? key.slice(3) : key;
    const name = (isJp ? jp : index)?.events.find(e => String(e.id) === k)?.bundle ?? k;
    if (d.hasRawBanner?.(name, isJp ? 'jp' : 'tc') === false) forget(key);
  }
}

/** The JP server's banners, a run of the fetch script of their own; TC and JP together stay within BANNER_MAX. */
async function jpBanners(d: RunDeps, s: PipelineState, jp: IndexFile, room: number, sum: RunSummary, b: NonNullable<RunSummary['banners']>) {
  const { ids, mains } = jpBannerLane(s, jp, room, d.now());
  if (!ids.length && !mains.length) return;
  if (sum.picked || room < BANNER_MAX) await d.sleep(BANNER_GAP_MS);
  saveState(d.statePath, s);
  const r = await d.fetchBanners(ids, mains, 'jp');
  b.requests += r.requests;
  d.log(`Japanese banners: ${r.status}, ${r.requests} requests`);
  if (r.status === 'error') { d.log(`Japanese banners error: ${r.error ?? ''}`); return; }
  const got = [...r.events.filter(e => ids.includes(e.id)).map(e => ({ key: e.id as number | string, status: e.status })),
    ...(r.mains ?? []).filter(m => mains.includes(m.name)).map(m => ({ key: m.name as number | string, status: m.status }))];
  for (const { key, status } of got) {
    recordJpBanner(s, key, status);
    if (status !== 'error') b[status].push(`jp/${key}`);
  }
}

// Raw files only: publishChibis, right after it, copies them into the site and asks for the deploy.
async function chibiPhase(d: RunDeps, s: PipelineState, sum: RunSummary) {
  if (!d.env.chibis) return;
  const catalogue = d.chibiCatalogue();
  const names = parseChibiNames(catalogue);
  const today = dayOf(d.now());
  if (catalogue === null || !chibiDue(s, names, today)) return;
  const lane = chibiLane(s, names, today);
  const c: NonNullable<RunSummary['chibis']> = { requests: 0, skel: null, done: [], missing: [] };
  sum.chibis = c;
  if (sum.picked || sum.banners?.requests) await d.sleep(BANNER_GAP_MS);
  // fetch_episode --chibis checks eligibility against the state file, so this run's results must be on disk.
  saveState(d.statePath, s);
  const r = await d.fetchChibis(lane, catalogue);
  c.requests = r.requests;
  d.log(`chibis: ${r.status}, ${r.requests} requests`);
  recordChibiLane(s, r.status === 'done', today);
  if (r.status !== 'done') {
    d.log(`chibis error: ${r.error ?? ''}${s.chibiHalted ? `; lane halted (${s.chibiHalted})` : ''}`);
    return;
  }
  c.skel = r.skel;
  if (r.skel) recordChibiSkel(s, r.skel, today);
  for (const e of r.chibis) {
    if (!lane.includes(e.name)) continue;
    recordChibi(s, e.name, e.status, today);
    if (s.chibi?.[e.name] === 'done') c.done.push(e.name);
    else if (s.chibi?.[e.name] === 'missing') c.missing.push(e.name);
  }
}

// Local only (no requests): brings every published episode to the current parser and catalogue, e.g. the chibi
// field (spec 2026-11-18). Runs after this run's own builds, which already use them.
async function rebuildPhase(d: RunDeps, s: PipelineState, sum: RunSummary) {
  const key = d.episodeBuildKey();
  if (key === s.episodeBuild) return;
  const r = await d.rebuildEpisodes();
  sum.rebuilt = r;
  d.log(`rebuild episodes: ${r.ok ? 'done' : r.reported ? 'incomplete' : 'error'}, ${r.checked} checked, ${r.changed} changed, ${r.skipped.length} without a raw script, ${r.failed.length} failed`);
  if (r.failed.length) d.log(`rebuild failed (left as they were): ${r.failed.join(', ')}`);
  // Without a result line the child may have replaced some files before it died; those are whole files, so ship them.
  if (r.changed > 0 || !r.reported) s.pendingDeploy = true;
  if (r.ok) { s.episodeBuild = key; delete s.episodeBuildFailed; }
  else s.episodeBuildFailed = key;
}

async function directPhase(d: RunDeps, s: PipelineState, index: IndexFile, jp: IndexFile | null, sum: RunSummary) {
  if (!d.director) { d.log('no ANTHROPIC_API_KEY; storyboards not requested'); return; }
  const dd: DirectorDeps = { ...d.director, persist: () => saveState(d.statePath, s) };
  const requeued = requeueForPrompt(s);
  if (requeued.length) d.log(`prompt changed; ${requeued.length} fallback episodes requeued`);
  sum.reconciled = await reconcile(dd, s);
  sum.collected = await collectBatches(dd, s);
  const r = await submitDue(dd, s, index, { dailyCapUsd: d.env.dailyCapUsd, jp });
  sum.submitted = r.submitted;
  sum.skipped = r.skipped;
}

// TMPDIR is passed so children share the caller's temp root (tests point it at a per-run dir); it is not a secret.
const CHILD_ENV = () => ({
  PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', PYTHONIOENCODING: 'utf-8',
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
});

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile(cmd, args, { env: CHILD_ENV(), timeout: timeoutMs, maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export function spawnFetch(script: string, log: (line: string) => void): (id: number, lang?: Lang) => Promise<FetchResult> {
  return async (id, lang = 'tc') => {
    const r = await run('python3', [script, '--event', String(id), ...(lang === 'jp' ? ['--lang', 'jp'] : [])], 20 * 60e3);
    const lines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean);
    for (const l of lines.slice(0, -1)) log(l);
    if (r.stderr.trim()) log(r.stderr.trim().split('\n').slice(-5).join('\n'));
    const res = fetchResultFromChild(r.code, lines.at(-1) ?? '');
    if (res.status === 'error') log(`fetch_episode exit ${r.code}: ${lines.at(-1) ?? ''}`);
    return res;
  };
}

export function spawnBanners(script: string, log: (line: string) => void): (ids: number[], mains?: string[], lang?: Lang) => Promise<BannersResult> {
  return async (ids, mains = [], lang = 'tc') => {
    const r = await run('python3', [script, '--banners', [...ids, ...mains].join(','), ...(lang === 'jp' ? ['--lang', 'jp'] : [])], 5 * 60e3);
    const lines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean);
    for (const l of lines.slice(0, -1)) log(l);
    if (r.stderr.trim()) log(r.stderr.trim().split('\n').slice(-5).join('\n'));
    try {
      const res = JSON.parse(lines.at(-1) ?? '') as BannersResult;
      if (!Array.isArray(res.events)) throw new Error('no events');
      return res;
    } catch {
      return { status: 'error', requests: 0, events: [], error: `exit ${r.code} without a result line` };
    }
  };
}

const CHIBI_STATUS = new Set(['done', 'missing', 'error']);
const CHIBI_REQUESTS_MAX = 9;

/**
 * The child's last line, accepted only when it is exactly what a successful run prints for the names asked;
 * anything else is a lane error, so a crashed or confused child can never mark a file as fetched.
 */
export function chibisResultFromChild(code: number, lastLine: string, names: string[]): ChibisResult {
  const bad = (error: string): ChibisResult => ({ status: 'error', requests: 0, skel: null, chibis: [], error });
  let j: { status?: unknown; requests?: unknown; skel?: unknown; chibis?: unknown; error?: unknown };
  try { j = JSON.parse(lastLine) as typeof j; } catch { return bad(`exit ${code} without a result line`); }
  if (!j || typeof j !== 'object') return bad(`exit ${code} without a result line`);
  const requests = Number.isInteger(j.requests) && (j.requests as number) >= 0 && (j.requests as number) <= CHIBI_REQUESTS_MAX ? j.requests as number : 0;
  if (code !== 0 || j.status !== 'done') return { ...bad(String(j.error ?? `exit ${code}`)), requests };
  if (requests !== j.requests) return bad('bad request count');
  if (j.skel !== null && !(typeof j.skel === 'string' && CHIBI_STATUS.has(j.skel))) return bad('bad skeleton status');
  if (!Array.isArray(j.chibis)) return bad('no chibis');
  const chibis: ChibisResult['chibis'] = [];
  for (const e of j.chibis as { name?: unknown; status?: unknown }[]) {
    if (!e || typeof e.name !== 'string' || typeof e.status !== 'string' || !CHIBI_STATUS.has(e.status)) return bad('bad chibi entry');
    if (!names.includes(e.name) || chibis.some(x => x.name === e.name)) return bad(`unexpected chibi ${e.name}`);
    chibis.push({ name: e.name, status: e.status as 'done' | 'missing' | 'error' });
  }
  // Without the skeleton the child fetches no set.
  if ((j.skel === 'missing' || j.skel === 'error') && chibis.length) return bad('sets reported without the skeleton');
  return { status: 'done', requests, skel: j.skel as ChibisResult['skel'], chibis };
}

/** The child checks every name against `catalogue`, written to a temp file so it is the committed text, not the working-tree file. */
export function spawnChibis(script: string, log: (line: string) => void): (names: string[], catalogue: string) => Promise<ChibisResult> {
  return async (names, catalogue) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chibi-index-'));
    try {
      const file = path.join(dir, 'chibi-index.json');
      fs.writeFileSync(file, catalogue);
      const r = await run('python3', [script, '--chibis', names.join(','), '--chibi-index', file], 5 * 60e3);
      const lines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean);
      for (const l of lines.slice(0, -1)) log(l);
      if (r.stderr.trim()) log(r.stderr.trim().split('\n').slice(-5).join('\n'));
      return chibisResultFromChild(r.code, lines.at(-1) ?? '', names);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

export function rebuildResultFromChild(code: number, lastLine: string): RebuildResult {
  const bad: RebuildResult = { ok: false, reported: false, checked: 0, changed: 0, skipped: [], failed: [] };
  if (code !== 0) return bad;
  try {
    const j = JSON.parse(lastLine) as Record<string, unknown>;
    const strs = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
    const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
    if (j.status !== 'done' || !count(j.checked) || !count(j.changed) || !strs(j.skipped) || !strs(j.failed)) return bad;
    const failed = j.failed as string[];
    return { ok: failed.length === 0, reported: true, checked: j.checked as number, changed: j.changed as number, skipped: j.skipped as string[], failed };
  } catch {
    return bad;
  }
}

export function parseChibiNames(catalogue: string | null): string[] {
  if (catalogue === null) return [];
  try {
    const names = (JSON.parse(catalogue) as { chibis?: unknown }).chibis;
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

/** A file's content at HEAD; null when it is not committed (or this is not a git checkout). */
export function committedFile(file: string): string | null {
  try {
    return execFileSync('git', ['show', `HEAD:${file}`], { encoding: 'utf8', maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

const rawScript = (sid: string, lang: Lang) => path.join('assets/raw', ...(lang === 'jp' ? ['jp'] : []), `${sid}.asset`);
function readEpisode(sid: string, lang: Lang) {
  const f = rawScript(sid, lang);
  return fs.existsSync(f) ? parseScenario(JSON.parse(fs.readFileSync(f, 'utf8')) as RawScenario, undefined, lang) : null;
}

function realDeps(): RunDeps {
  const log = (line: string) => console.log(line);
  const key = process.env.ANTHROPIC_API_KEY;
  const prompt = fs.readFileSync('prompts/storyboard_director.md', 'utf8').split(/\n---\n/).slice(1).join('\n---\n').trim();
  const director: RunDeps['director'] = key ? {
    client: new Anthropic({ apiKey: key }),
    compact: async (sid, lang) => {
      const r = await run('python3', ['scripts/compact_script.py', rawScript(sid, lang)], 60e3);
      if (r.code !== 0) throw new Error(`compact ${sid}: exit ${r.code}`);
      return r.stdout;
    },
    readEpisode,
    writeBoard: (sid, board) => fs.writeFileSync(path.join('storyboards', `${sid}.json`), JSON.stringify(board, null, 1) + '\n'),
    prompt, now: () => new Date(), log,
  } : null;
  const cap = Number(process.env.DIRECT_DAILY_USD);
  return {
    statePath: 'data/pipeline-state.json', indexPath: 'data/tc-event-index.json', jpIndexPath: 'data/jp-event-index.json', boardsDir: 'storyboards',
    r2DeletePath: 'assets/r2-delete.txt',
    fetchEvent: spawnFetch('scripts/fetch_episode.py', log),
    fetchBanners: spawnBanners('scripts/fetch_episode.py', log),
    fetchChibis: spawnChibis('scripts/fetch_episode.py', log),
    chibiCatalogue: () => committedFile('data/chibi-index.json'),
    buildBanners: async () => {
      const r = await run('npx', ['tsx', 'scripts/build_banners.ts'], 5 * 60e3);
      if (r.stdout.trim()) log(r.stdout.trim());
      if (r.code !== 0) log(`build banners failed: exit ${r.code} ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
      try {
        const j = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '') as { built?: unknown; changed?: unknown; failed?: unknown };
        const failed = Array.isArray(j.failed) ? j.failed.filter((x): x is string => typeof x === 'string') : [];
        return { ok: r.code === 0, built: Number(j.built) || 0, changed: j.changed === true, failed };
      } catch {
        return { ok: false, built: 0, changed: false, failed: [] };
      }
    },
    hasRawBanner: (name, lang) => fs.existsSync(path.join('assets', 'raw', ...(lang === 'jp' ? ['jp'] : []), 'banner', `${name}.webp`)),
    publishChibis: async () => {
      const r = await run('npx', ['tsx', 'scripts/publish_chibis.ts'], 5 * 60e3);
      if (r.code !== 0) log(`publish chibis failed: exit ${r.code} ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
      try {
        const j = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '') as { copied?: unknown; changed?: unknown };
        return { ok: r.code === 0, copied: Number(j.copied) || 0, changed: j.changed === true };
      } catch {
        // Whole files a dead child placed are unlisted until a later run rewrites the manifest and deploys.
        return { ok: false, copied: 0, changed: false };
      }
    },
    boardFits: (sid, lang) => {
      const f = path.join('storyboards', `${sid}.json`), ep = readEpisode(sid, lang);
      return fs.existsSync(f) && ep ? validateStoryboard(JSON.parse(fs.readFileSync(f, 'utf8')), ep).ok : null;
    },
    buildEpisode: async (sid, lang) => {
      const r = await run('npx', ['tsx', 'scripts/build_episode.ts', sid, ...(lang === 'jp' ? ['--lang', 'jp'] : [])], 10 * 60e3);
      if (r.stdout.trim()) log(r.stdout.trim());
      if (r.code !== 0) log(`build ${sid} failed: exit ${r.code} ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
      return r.code === 0;
    },
    siteHash: () => siteFingerprint('.'),
    episodeBuildKey: () => siteFingerprint('.', EPISODE_PATHS),
    rebuildEpisodes: async () => {
      const r = await run('npx', ['tsx', 'scripts/rebuild_episodes.ts'], 10 * 60e3);
      if (r.code !== 0) log(`rebuild episodes failed: exit ${r.code} ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
      return rebuildResultFromChild(r.code, r.stdout.trim().split('\n').at(-1) ?? '');
    },
    director,
    env: { backfill: process.env.BACKFILL === 'on', chibis: process.env.CHIBIS === 'on', japanese: process.env.JAPANESE === 'on', dailyCapUsd: process.env.DIRECT_DAILY_USD && Number.isFinite(cap) && cap >= 0 ? cap : 20 },
    now: () => new Date(), log,
    sleep: ms => new Promise(res => setTimeout(res, ms)),
  };
}

const HELP = `usage: tsx scripts/pipeline/run.ts <phase> [--event N] [--direct N]
phases:
  plan           add new index events, flag a deploy if site sources changed, report whether this run has work (work=)
  fetch          update the queue, fetch at most one event or main-story chapter, build its episodes, then up to 4 event or main-story banners (TC and JP together),
                 (CHIBIS=on) up to 4 Spine chibi sets, and rebuild the published episodes when the parser or
                 chibi catalogue changed
  direct         reconcile and collect storyboard batches, submit due episodes (needs ANTHROPIC_API_KEY)
  mark-deployed  clear pendingDeploy and record the deployed site fingerprint after a successful deploy
options (fetch only):
  --event N      process event N first; naming an old event also authorizes its storyboards
  --direct N     authorize storyboards for the N newest old events whose assets are done
env: BACKFILL=on|off, JAPANESE=on|off (Japanese scripts), DIRECT_DAILY_USD (default 20)`;

function writeGithub(sum: RunSummary) {
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, sum.phase === 'plan' ? `work=${Boolean(sum.work?.length)}\n` : `deploy=${sum.deploy}\n`);
  }
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  const list = (xs?: string[]) => (xs && xs.length ? xs.join(', ') : '-');
  const lines = [`### pipeline ${sum.phase}`, ''];
  if (sum.phase === 'plan') {
    lines.push(`- work: ${sum.work?.length ? sum.work.join('; ') : 'none (idle: R2 sync, fetch, direct and deploy skipped)'}`);
  } else if (sum.phase === 'fetch') {
    lines.push(`- event: ${sum.picked ? `${sum.picked.id} (${sum.picked.reason}${sum.picked.lang ? ', Japanese' : ''})` : '-'}`);
    if (sum.misfits) lines.push(`- storyboards that do not fit: ${list(sum.misfits)}`);
    if (sum.fetch) lines.push(`- fetch: ${sum.fetch.status}, ${sum.fetch.requests} requests`);
    lines.push(`- built: ${list(sum.built)}`, `- authorized: ${sum.authorized.join(', ') || '-'}`);
    if (sum.chibis) lines.push(`- chibis: ${sum.chibis.requests} requests, skeleton ${sum.chibis.skel ?? '-'}, done ${sum.chibis.done.join(', ') || '-'}, missing ${sum.chibis.missing.join(', ') || '-'}`);
    if (sum.rebuilt) lines.push(`- rebuilt episodes: ${sum.rebuilt.reported ? `${sum.rebuilt.changed}/${sum.rebuilt.checked} changed, ${sum.rebuilt.failed.length} failed` : 'error'}`);
    if (sum.banners) lines.push(`- banners: ${sum.banners.requests} requests, done ${sum.banners.done.join(', ') || '-'}, missing ${sum.banners.missing.join(', ') || '-'}, built ${sum.banners.built}`);
  } else if (sum.phase === 'direct') {
    lines.push(`- adopted: ${list(sum.reconciled?.adopted)}`, `- collected done: ${list(sum.collected?.done)}`,
      `- retry: ${list(sum.collected?.retry)}`, `- fallback: ${list(sum.collected?.fallback)}`,
      `- pending: ${list(sum.collected?.pending)}`, `- submitted: ${list(sum.submitted)}`, `- skipped: ${list(sum.skipped)}`);
  }
  lines.push(`- spent today: US$${(sum.spentToday ?? 0).toFixed(2)}`, `- deploy: ${sum.deploy}`);
  if (sum.failed) lines.push(`- failed: ${sum.failed}`);
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

function parseArgs(argv: string[]): RunOptions | null {
  const phase = argv[0] as Phase;
  if (!['plan', 'fetch', 'direct', 'mark-deployed'].includes(phase)) return null;
  const o: RunOptions = { phase };
  for (let i = 1; i < argv.length; i += 2) {
    const v = argv[i + 1];
    if (!v || !/^\d{1,5}$/.test(v)) return null;
    if (argv[i] === '--event') o.event = Number(v);
    else if (argv[i] === '--direct') o.direct = Number(v);
    else return null;
  }
  return o;
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  const o = parseArgs(argv);
  if (!o) { console.error(HELP); return 2; }
  try {
    const sum = await runOnce(realDeps(), o);
    writeGithub(sum);
    return 0;
  } catch (e) {
    const sum = (e as { summary?: RunSummary }).summary;
    console.error(`pipeline ${o.phase} failed: ${e instanceof Error ? e.message : String(e)}`);
    if (sum) writeGithub(sum);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then(code => process.exit(code));
