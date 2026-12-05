import fs from 'node:fs';

/** missing = the mirror has no script for it yet (404); rechecked like jp (see recheckDue). */
export type AssetStatus = 'pending' | 'jp' | 'missing' | 'done' | 'error';
/** none = waiting to be sent (new event, authorized old event, or retry). */
export type EpStatus = 'none' | 'manual' | 'batch' | 'done' | 'fallback';
/** err: why the director's last output was rejected (validator messages: codes and numbers, never dialogue). */
export interface EpState { s: EpStatus; tries: number; err?: string }
export interface EventState {
  kind: 'old' | 'new'; assets: AssetStatus; assetsAt?: string; failures: number; lastError?: string;
  /** Last recheck of a jp or missing event. */
  jpCheckedAt?: string;
  /** Set when a fetch ran out of budget; the queue resumes it next hour whatever BACKFILL says. */
  partialAt?: string;
  /** Home banner (spec 2026-11-07): done = fetched; missing = 404, never asked again. Unset = not tried yet. */
  banner?: 'done' | 'missing';
  /** UTC day a running event's banner last got a 404: retried the next day, not recorded missing (2026-12-06). */
  bannerTriedAt?: string;
  eps: Record<string, EpState>;
}
/** adopted = found by reconcile on the Anthropic account; sids stay empty until its results are readable. */
/** promptVersion: what the batch was built with; results are labelled with it, and an exhausted stale one requeues. */
export interface BatchState { id: string; day: string; eventId?: number; sids: string[]; estUsd: number; adopted?: boolean; promptVersion?: string }
export interface PipelineState {
  version: 1; seededAt: string; spend: Record<string, number>; events: Record<string, EventState>;
  batches: BatchState[];
  /** batch id -> creation day, kept 35 days so reconcile never adopts a batch twice. */
  knownBatches: Record<string, string>;
  pendingDeploy: boolean;
  /** Director prompt version the fallback episodes were last tried with; a change requeues them. */
  promptVersion?: string;
  /** siteFingerprint of the sources the last successful deploy was built from; a change means a deploy is due. */
  deployedSite?: string;
  /** build_banners failed as a whole; kept until a run's build succeeds so the plan step does not call that run idle. */
  bannerBuildFailed?: boolean;
  /** publish_chibis failed; kept until a run's publish succeeds so the plan step does not call that run idle. */
  chibiPublishFailed?: boolean;
  /** Main-story banners (spec 2026-12-06), by banner name: done = fetched; missing = 404 from every mirror, never asked again. */
  mainBanner?: Record<string, 'done' | 'missing'>;
  /** Spine chibis (spec 2026-11-18), by chibi name: done = both files fetched; missing = 404, never asked again. */
  chibi?: Record<string, 'done' | 'missing'>;
  /** The skeleton all chibis share; missing stops the lane. */
  chibiSkel?: 'done' | 'missing';
  /** Failed tries per chibi set (its atlas and texture count together), CHIBI_SKEL_KEY for the skeleton and
   *  CHIBI_LANE_KEY for a run that failed as a whole. The third failure is final, so the lane never retries forever. */
  chibiFails?: Record<string, number>;
  /** UTC day of the last failure: the lane makes no more requests that day, so a mirror outage costs each file one try. */
  chibiPausedDay?: string;
  /** Set after three failed lane runs; the lane stays off until a person removes this field. */
  chibiHalted?: string;
  /** Episode build key (EPISODE_PATHS fingerprint in run.ts) every published episode JSON was last rebuilt with. */
  episodeBuild?: string;
  /** Key whose rebuild failed as a whole: retried only by runs that have other work, so a broken rebuild cannot
   *  make every hourly run non-idle. */
  episodeBuildFailed?: string;
}
export interface IndexEvent {
  id: number; name: string; date: string; bundle: string; eps: [number, string, string][];
  /** closedAt on the TC server (ISO). Stories are fetched only after it: the official fan-work guideline bans
   *  posting full episodes of an ongoing event. Null or absent counts as still running. */
  closed?: string | null;
  /** Main-story chapters only: episode groups with their banner name (spec 2026-12-06). */
  groups?: { banner: string; world?: string | null; outline?: string }[];
}
/** mains: the units' main-story chapters (spec 2026-12-06), same row shape; the official guideline allows posting
 *  main stories, so they have no close time to wait for. Membership in this list decides that, not a row field. */
export interface IndexFile { events: IndexEvent[]; mains?: IndexEvent[]; built: string }

/** Main-story chapters whose id no event uses (an id in both lists is ambiguous and stays an event). */
export function mainsOf(index: IndexFile): IndexEvent[] {
  const ids = new Set(index.events.map(e => e.id));
  return (index.mains ?? []).filter(m => !ids.has(m.id));
}
export type FetchStatus = 'done' | 'partial' | 'jp' | 'missing' | 'error';

export const MAX_FAILURES = 3;
export const KEEP_BATCH_DAYS = 35;

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export function loadState(path: string): PipelineState | null {
  if (!fs.existsSync(path)) return null;
  return JSON.parse(fs.readFileSync(path, 'utf8')) as PipelineState;
}

export function saveState(path: string, s: PipelineState): void {
  const tmp = `${path}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1) + '\n');
  fs.renameSync(tmp, path);
}

const newEvent = (e: IndexEvent, kind: 'old' | 'new', boards: Set<string>): EventState => ({
  kind, assets: 'pending', failures: 0,
  eps: Object.fromEntries(e.eps.map(([, , sid]) => [sid, { s: boards.has(sid) ? 'done' : 'manual', tries: 0 } as EpState])),
});

export function seedState(index: IndexFile, existingBoards: string[], now: Date): PipelineState {
  const boards = new Set(existingBoards);
  return {
    version: 1, seededAt: now.toISOString(), spend: {},
    events: Object.fromEntries(index.events.map(e => [String(e.id), newEvent(e, 'old', boards)])),
    batches: [], knownBatches: {}, pendingDeploy: false,
  };
}

export function syncIndex(s: PipelineState, index: IndexFile, _now: Date): number[] {
  const added: number[] = [];
  for (const e of [...index.events, ...mainsOf(index)]) {
    if (s.events[String(e.id)]) continue;
    s.events[String(e.id)] = newEvent(e, 'new', new Set());
    added.push(e.id);
  }
  return added;
}

/** Index events newest first (date, then id). */
const byNewest = (index: IndexFile) =>
  [...index.events].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));

/** Started (its date is today or earlier, UTC) and not closed: only its home banner may be fetched early (owner-approved 2026-12-06). */
export function isRunning(e: IndexEvent, now: Date): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(e.date ?? '') && e.date <= dayOf(now) && !isClosed(e, now);
}

/** Only build_index.py's exact UTC form counts; anything else (date only, no Z, impossible dates) is still running. */
export function isClosed(e: IndexEvent, now: Date): boolean {
  const c = e.closed;
  if (typeof c !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(c)) return false;
  const t = Date.parse(c);
  return Number.isFinite(t) && new Date(t).toISOString() === c.replace('Z', '.000Z') && t <= now.getTime();
}

/** Daily for the first week after the event closes (the mirror usually catches up then), weekly after that. */
export const RECHECK_DAILY_DAYS = 7;
export const RECHECK_WEEKLY_GAP_DAYS = 7;
const dayNo = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10)) / 86400e3);
function recheckDue(ev: IndexEvent, st: EventState, now: Date): boolean {
  if (!st.jpCheckedAt) return true;
  const today = dayNo(dayOf(now));
  const since = today - dayNo(st.jpCheckedAt);
  // A main-story chapter has no close time: weekly.
  if (typeof ev.closed !== 'string') return since >= RECHECK_WEEKLY_GAP_DAYS;
  const sinceClose = today - dayNo(ev.closed);
  return since >= (sinceClose < RECHECK_DAILY_DAYS ? 1 : RECHECK_WEEKLY_GAP_DAYS);
}

/** Closed events newest first, then the main-story chapters in index order. */
function eligible(index: IndexFile, now: Date): IndexEvent[] {
  return [...byNewest(index).filter(e => isClosed(e, now)), ...mainsOf(index)];
}

type Pick = { id: number; reason: 'forced' | 'new' | 'resume' | 'jp-recheck' | 'backfill' };

/** The queue's rules over one list: new, then a partial fetch to resume, then a due recheck, then backfill. */
function pickFrom(s: PipelineState, rows: IndexEvent[], o: { backfill: boolean; now: Date }): Pick | null {
  const ordered = rows.map(e => ({ ev: e, id: e.id, st: s.events[String(e.id)] })).filter(x => x.st);
  const fresh = (st: EventState) => st.assets === 'pending' && st.failures < MAX_FAILURES;
  const pick = ordered.find(x => x.st.kind === 'new' && fresh(x.st));
  if (pick) return { id: pick.id, reason: 'new' };
  const resume = ordered.find(x => x.st.partialAt && fresh(x.st));
  if (resume) return { id: resume.id, reason: 'resume' };
  const jp = ordered.find(x => (x.st.assets === 'jp' || x.st.assets === 'missing') && recheckDue(x.ev, x.st, o.now));
  if (jp) return { id: jp.id, reason: 'jp-recheck' };
  if (!o.backfill) return null;
  const old = ordered.find(x => x.st.kind === 'old' && fresh(x.st));
  return old ? { id: old.id, reason: 'backfill' } : null;
}

/** Only events that have closed are eligible, whatever the reason (forced included); main-story chapters always are.
 *  Events are picked first under every rule; a main-story chapter only when no closed event has a fetch due this run
 *  (spec 2026-12-06, AGENTS.md). */
export function pickEvent(
  s: PipelineState, index: IndexFile, o: { backfill: boolean; now: Date; forced?: number },
): Pick | null {
  if (o.forced !== undefined) {
    const e = s.events[String(o.forced)];
    const ev = eligible(index, o.now).find(x => x.id === o.forced);
    return e && ev && e.assets !== 'done' ? { id: o.forced, reason: 'forced' } : null;
  }
  return pickFrom(s, byNewest(index).filter(e => isClosed(e, o.now)), o) ?? pickFrom(s, mainsOf(index), o);
}

/** Callers pass done/partial only after every fetched episode built; a build failure is passed as error.
 *  sids: episodes built this run; a missing result deploys only when some were (a first-script 404 builds none). */
export function recordFetch(s: PipelineState, id: number, r: { status: FetchStatus; error?: string; sids?: string[] }, now: Date): void {
  const e = s.events[String(id)];
  if (!e) throw new Error(`unknown event ${id}`);
  switch (r.status) {
    case 'done':
      e.assets = 'done';
      e.assetsAt = now.toISOString();
      e.failures = 0;
      delete e.lastError;
      delete e.partialAt;
      if (e.kind === 'new') for (const ep of Object.values(e.eps)) if (ep.s === 'manual') ep.s = 'none';
      s.pendingDeploy = true;
      break;
    case 'partial':
      if (e.assets === 'jp' || e.assets === 'missing') e.assets = 'pending';
      e.partialAt = now.toISOString();
      s.pendingDeploy = true;
      break;
    case 'jp':
      e.assets = 'jp';
      e.jpCheckedAt = now.toISOString();
      e.failures = 0;
      break;
    case 'missing':
      e.assets = 'missing';
      e.jpCheckedAt = now.toISOString();
      e.failures = 0;
      if (r.sids?.length) s.pendingDeploy = true;
      break;
    case 'error':
      e.failures += 1;
      e.lastError = r.error ?? 'error';
      if (e.failures >= MAX_FAILURES) e.assets = 'error';
      break;
  }
}

/**
 * Named events are authorized whatever their asset state, and their fallback episodes are re-queued with a
 * fresh try count (naming an event by hand is the way to redo it after a fix); newest only takes old events
 * whose assets are done and never touches fallbacks.
 */
export function authorizeDirect(s: PipelineState, index: IndexFile, o: { eventIds?: number[]; newest?: number }): number[] {
  const hasManual = (e: EventState) => Object.values(e.eps).some(ep => ep.s === 'manual');
  const targets = new Set<number>();
  for (const id of o.eventIds ?? []) {
    const e = s.events[String(id)];
    if (!e) continue;
    let touched = false;
    for (const ep of Object.values(e.eps)) if (ep.s === 'fallback') { ep.s = 'none'; ep.tries = 0; touched = true; }
    if (touched || hasManual(e)) targets.add(id);
  }
  if (o.newest && o.newest > 0) {
    const old = byNewest(index).filter(e => {
      const st = s.events[String(e.id)];
      return st && st.kind === 'old' && st.assets === 'done' && hasManual(st) && !targets.has(e.id);
    });
    for (const e of old.slice(0, o.newest)) targets.add(e.id);
  }
  for (const id of targets) for (const ep of Object.values(s.events[String(id)].eps)) if (ep.s === 'manual') ep.s = 'none';
  return [...targets];
}


export function dueEpisodes(s: PipelineState, index: IndexFile): { eventId: number; sid: string }[] {
  const out: { eventId: number; sid: string }[] = [];
  for (const e of [...byNewest(index), ...mainsOf(index)]) {
    const st = s.events[String(e.id)];
    if (!st || st.assets !== 'done') continue;
    for (const [, , sid] of [...e.eps].sort((a, b) => a[0] - b[0])) if (st.eps[sid]?.s === 'none') out.push({ eventId: e.id, sid });
  }
  return out;
}

/** Banner lane (owner-approved 2026-11-07): at most 4 per run, events whose images are fetched, newest first;
 *  since 2026-12-06 also a running event, at most one try a UTC day until it is found. */
export const BANNER_MAX = 4;
export function bannerLane(s: PipelineState, index: IndexFile, now: Date): number[] {
  const today = dayOf(now);
  return byNewest(index).filter(e => {
    const st = s.events[String(e.id)];
    if (!st || st.banner) return false;
    return st.assets === 'done' || (isRunning(e, now) && st.bannerTriedAt !== today);
  }).slice(0, BANNER_MAX).map(e => e.id);
}

/** Main-story banners in index order, for the slots the event banners left (owner-approved 2026-12-06): only
 *  chapters whose assets are done, only names not recorded yet. */
export const MAIN_BANNER_NAME = /^main_[a-z_]+$/;
export function mainBannerLane(s: PipelineState, index: IndexFile, room: number): string[] {
  if (room <= 0) return [];
  const out: string[] = [];
  for (const m of mainsOf(index)) {
    if (s.events[String(m.id)]?.assets !== 'done') continue;
    for (const g of m.groups ?? []) if (MAIN_BANNER_NAME.test(g.banner) && !s.mainBanner?.[g.banner] && !out.includes(g.banner)) out.push(g.banner);
  }
  return out.slice(0, room);
}

export function recordMainBanner(s: PipelineState, name: string, status: 'done' | 'missing' | 'error'): void {
  if (status === 'error') return;
  (s.mainBanner ??= {})[name] = status;
  if (status === 'done') s.pendingDeploy = true;
}

/**
 * `runningOn`: the UTC day, when the event is still running. Any outcome but done (404 or error) then only marks
 * the day as tried, so a running event is asked at most once a day and never recorded missing.
 */
export function recordBanner(s: PipelineState, id: number, status: 'done' | 'missing' | 'error', runningOn?: string): void {
  const e = s.events[String(id)];
  if (!e) throw new Error(`unknown event ${id}`);
  if (status !== 'done' && runningOn) { e.bannerTriedAt = runningOn; return; }
  if (status === 'error') return;
  delete e.bannerTriedAt;
  e.banner = status;
  if (status === 'done') s.pendingDeploy = true;
}

/** Chibi lane (owner-approved 2026-11-18): at most 4 sets per run, in the catalogue's order; names come from the committed data/chibi-index.json. */
export const CHIBI_MAX = 4;
export const CHIBI_NAME = /^v2_sd_\d{2}[a-z]+_[a-z0-9_]+$/;
export const CHIBI_SKEL_KEY = '@skel';
export const CHIBI_LANE_KEY = '@lane';

/** Nothing may be requested today: the lane is halted, has no skeleton to hope for, or already failed today. */
const chibiClosed = (s: PipelineState, today: string) => !!s.chibiHalted || s.chibiSkel === 'missing' || s.chibiPausedDay === today;

export function chibiLane(s: PipelineState, names: string[], today: string): string[] {
  if (chibiClosed(s, today)) return [];
  return [...new Set(names)].filter(n => CHIBI_NAME.test(n) && !s.chibi?.[n]).slice(0, CHIBI_MAX);
}

/** True while the lane has a request to make today: a set to fetch, or the skeleton. */
export function chibiDue(s: PipelineState, names: string[], today: string): boolean {
  if (chibiClosed(s, today)) return false;
  return chibiLane(s, names, today).length > 0 || (names.length > 0 && !s.chibiSkel);
}

const clearFail = (s: PipelineState, key: string) => {
  if (!s.chibiFails) return;
  delete s.chibiFails[key];
  if (!Object.keys(s.chibiFails).length) delete s.chibiFails;
};

/** Counts a failed try and pauses the lane for the day; true on the third one (MAX_FAILURES), which the caller records as final. */
function failChibi(s: PipelineState, key: string, today: string): boolean {
  s.chibiPausedDay = today;
  const n = (s.chibiFails?.[key] ?? 0) + 1;
  if (n >= MAX_FAILURES) { clearFail(s, key); return true; }
  (s.chibiFails ??= {})[key] = n;
  return false;
}

/** done and missing are recorded; an error counts as a failed try and becomes missing on the third; anything else is ignored. */
function settleChibi(s: PipelineState, key: string, status: string, today: string): 'done' | 'missing' | null {
  if (status === 'error') return failChibi(s, key, today) ? 'missing' : null;
  if (status !== 'done' && status !== 'missing') return null;
  clearFail(s, key);
  return status;
}

export function recordChibi(s: PipelineState, name: string, status: string, today: string): void {
  const r = settleChibi(s, name, status, today);
  if (r) (s.chibi ??= {})[name] = r;
}

export function recordChibiSkel(s: PipelineState, status: string, today: string): void {
  const r = settleChibi(s, CHIBI_SKEL_KEY, status, today);
  if (r) s.chibiSkel = r;
}

/** A lane run that failed as a whole (child crash, timeout, unusable output); the third one halts the lane. */
export function recordChibiLane(s: PipelineState, ok: boolean, today: string): void {
  if (ok) clearFail(s, CHIBI_LANE_KEY);
  else if (failChibi(s, CHIBI_LANE_KEY, today)) s.chibiHalted = `three failed lane runs, last on ${today}`;
}

export function addSpend(s: PipelineState, day: string, usd: number): void {
  s.spend[day] = Math.max(0, Math.round(((s.spend[day] ?? 0) + usd) * 1e6) / 1e6);
}

export function spentToday(s: PipelineState, day: string): number {
  return s.spend[day] ?? 0;
}

export function rememberBatch(s: PipelineState, id: string, day: string): void {
  s.knownBatches[id] = day;
  const latest = Object.values(s.knownBatches).reduce((a, b) => (a > b ? a : b));
  const cutoff = dayOf(new Date(Date.parse(latest) - KEEP_BATCH_DAYS * 86400e3));
  for (const [k, d] of Object.entries(s.knownBatches)) if (d < cutoff) delete s.knownBatches[k];
}
