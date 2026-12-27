import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { collectBatches, submitDue, type DirectorDeps } from '../scripts/pipeline/director';
import { runOnce, type RunDeps } from '../scripts/pipeline/run';
import {
  allEps, authorizeDirect, dueEpisodes, jpBannerLane, pickEvent, recordFetch, recordJpBanner, seedState, syncIndex, syncJp, loadState,
  type IndexEvent, type IndexFile, type PipelineState,
} from '../scripts/pipeline/state';
import { rebuildEpisodes } from '../scripts/rebuild_episodes';
import { syntheticEpisode } from './helpers';

const NOW = new Date('2026-12-26T10:00:00Z');
const PAST = '2026-12-01T00:00:00Z', FUTURE = '2027-06-01T00:00:00Z';
const ev = (id: number, closed: string, date = '2026-01-01'): IndexEvent => ({
  id, name: `E${id}`, date, bundle: `b${id}`, closed, eps: [[1, 't1', `event_${id}_01`], [2, 't2', `event_${id}_02`]],
});
const main: IndexEvent = { id: 9001, name: 'M', date: '', bundle: 'm', eps: [[1, 't', 'main_01']] };
// 188 runs on the TC server; 191 is only in Japan; 230 still runs in Japan.
const TC: IndexFile = { built: 'x', server: 'tc', events: [ev(188, FUTURE, '2026-12-20'), ev(187, PAST, '2026-11-20')], mains: [main] };
const JP: IndexFile = { built: 'x', server: 'jp', events: [ev(230, FUTURE, '2026-12-20'), ev(191, PAST, '2026-01-20'), ev(188, PAST, '2025-12-20'), ev(187, PAST, '2025-11-20')], mains: [main] };
const o = { backfill: false, now: NOW };

function state(): PipelineState {
  const s = seedState({ ...TC, events: [TC.events[1]] }, ['event_187_01', 'event_187_02'], NOW);
  syncIndex(s, TC, NOW);
  s.events['187'].assets = 'done';
  s.events['9001'].assets = 'done';
  syncJp(s, JP);
  return s;
}
const done = (s: PipelineState, id: number, lang: 'tc' | 'jp') => recordFetch(s, id, { status: 'done' }, NOW, lang);

test('佇列：日服新活動 → 補舊活動的日文 → 主線；日服還沒結束的不抓', () => {
  const s = state();
  const order = [];
  for (let p = pickEvent(s, TC, { ...o, jp: JP }); p; p = pickEvent(s, TC, { ...o, jp: JP })) { order.push(p); done(s, p.id, p.lang ?? 'tc'); }
  // 188's Japanese script may be fetched while its TC script waits for the TC close.
  expect(order).toEqual([
    { id: 191, reason: 'new', lang: 'jp' }, { id: 188, reason: 'backfill', lang: 'jp' },
    { id: 187, reason: 'backfill', lang: 'jp' }, { id: 9001, reason: 'backfill', lang: 'jp' },
  ]);
  expect(s.events['188'].assets).toBe('pending');
});

test('台服新活動排在所有日文之前；開關沒開（沒有日服目錄）就不挑日文', () => {
  const s = state();
  const tc: IndexFile = { ...TC, events: [ev(188, PAST, '2026-12-20'), TC.events[1]] };
  expect(pickEvent(s, tc, { ...o, jp: JP })).toEqual({ id: 188, reason: 'new' });
  expect(pickEvent(s, TC, o)).toBeNull();
  expect(pickEvent(s, TC, { ...o, forced: 191 })).toBeNull();
});

test('指名：繁中能抓就抓繁中，不能抓才抓日文；日服還沒結束的指名也不抓', () => {
  const s = state();
  const pick = (forced: number) => pickEvent(s, TC, { ...o, jp: JP, forced });
  expect(pick(187)).toEqual({ id: 187, reason: 'forced', lang: 'jp' });
  expect(pick(188)).toEqual({ id: 188, reason: 'forced', lang: 'jp' });
  expect(pick(230)).toBeNull();
  s.events['187'].assets = 'pending';
  expect(pick(187)).toEqual({ id: 187, reason: 'forced' });
});

test('日文先到就用日文產生分鏡；台服上架時分鏡狀態整組移過去，做完的不重做', () => {
  const s = state();
  expect(dueEpisodes(s, TC, JP)).toEqual([]);
  done(s, 191, 'jp');
  expect(dueEpisodes(s, TC, JP)).toEqual([{ eventId: 191, sid: 'event_191_01', lang: 'jp' }, { eventId: 191, sid: 'event_191_02', lang: 'jp' }]);
  expect(dueEpisodes(s, TC)).toEqual([]);
  s.jp!['191'].eps!['event_191_01'].s = 'done';
  const later: IndexFile = { ...TC, events: [ev(191, PAST, '2027-01-20'), ...TC.events] };
  syncIndex(s, later, NOW);
  expect(s.jp!['191'].eps).toBeUndefined();
  expect(s.events['191']).toMatchObject({ kind: 'new', assets: 'pending' });
  expect(allEps(s).filter(e => e['event_191_01'])).toHaveLength(1);
  expect(dueEpisodes(s, later, JP)).toEqual([{ eventId: 191, sid: 'event_191_02', lang: 'jp' }]);
  done(s, 191, 'tc');
  expect(dueEpisodes(s, later, JP)).toEqual([{ eventId: 191, sid: 'event_191_02' }]);
});

test('補舊活動的日文不會替沒授權的舊活動送分鏡；日文的失敗不影響繁中狀態', () => {
  const s = state();
  s.events['187'].eps['event_187_01'].s = 'manual';
  done(s, 187, 'jp');
  expect(dueEpisodes(s, TC, JP)).toEqual([]);
  for (let i = 0; i < 3; i++) recordFetch(s, 188, { status: 'error', error: 'x' }, NOW, 'jp');
  expect(s.jp!['188'].assets).toBe('error');
  expect(s.events['188']).toMatchObject({ assets: 'pending', failures: 0 });
  s.jp!['191'].eps!['event_191_01'].s = 'fallback';
  expect(authorizeDirect(s, TC, { eventIds: [191] })).toEqual([191]);
});

function deps(japanese: boolean, jpIndex: IndexFile | null, removed?: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-'));
  const write = (f: string, v: unknown) => { fs.writeFileSync(path.join(dir, f), JSON.stringify(v)); return path.join(dir, f); };
  const calls: string[] = [];
  const s = state();
  delete s.jp;
  const d: RunDeps = {
    statePath: write('state.json', s), indexPath: write('tc.json', TC), boardsDir: dir, r2DeletePath: path.join(dir, 'del.txt'),
    jpIndexPath: jpIndex ? write('jp.json', jpIndex) : path.join(dir, 'none.json'),
    fetchEvent: async (id, lang) => { calls.push(`fetch ${id} ${lang}`); return removed ? { status: 'error', requests: 1, sids: [], removed } : { status: 'done', requests: 2, sids: [`event_${id}_01`, `event_${id}_02`] }; },
    buildEpisode: async (sid, lang) => { calls.push(`build ${sid} ${lang}`); return true; },
    boardFits: sid => sid !== 'event_191_02',
    fetchBanners: async ids => ({ status: 'done', requests: 0, events: ids.map(id => ({ id, status: 'missing' as const })) }),
    buildBanners: async () => ({ ok: true, built: 0, changed: false, failed: [] }),
    fetchChibis: async () => ({ status: 'done', requests: 0, skel: null, chibis: [] }), chibiCatalogue: () => null,
    publishChibis: async () => ({ ok: true, copied: 0, changed: false }), siteHash: () => 'x', episodeBuildKey: () => 'k',
    rebuildEpisodes: async () => ({ ok: true, reported: true, checked: 0, changed: 0, skipped: [], failed: [] }),
    director: null, env: { backfill: false, dailyCapUsd: 20, japanese }, now: () => NOW, log: () => {}, sleep: async () => {},
  };
  return { d, calls };
}

test('產線：開關打開時抓日文、逐話用日文建置、記下對不上的分鏡', async () => {
  const t = deps(true, JP);
  const r = await runOnce(t.d, { phase: 'fetch' });
  expect(t.calls).toEqual(['fetch 191 jp', 'build event_191_01 jp', 'build event_191_02 jp']);
  expect(r).toMatchObject({ picked: { id: 191, lang: 'jp' }, misfits: ['event_191_02'], deploy: true });
  expect(loadState(t.d.statePath)!.jp!['191'].assets).toBe('done');
});

test('產線：開關沒開、日服目錄不見或沒標 server=jp，都不碰日文也不寫日文狀態', async () => {
  for (const [on, idx] of [[false, JP], [true, null], [true, { ...JP, server: undefined }], [true, { ...JP, server: 'tc' as const }]] as const) {
    const t = deps(on, idx as IndexFile | null);
    await runOnce(t.d, { phase: 'fetch' });
    expect(t.calls).toEqual([]);
    expect(loadState(t.d.statePath)!.jp).toBeUndefined();
  }
});

test('產線：被退回的日文劇本從 R2 的 raw/jp/ 刪，不碰同名的繁中檔', async () => {
  const t = deps(true, JP, ['event_191_01.asset']);
  await runOnce(t.d, { phase: 'fetch' });
  expect(fs.readFileSync(t.d.r2DeletePath!, 'utf8')).toBe('raw/jp/event_191_01.asset\n');
});

test('重建：兩種語言各用自己的原檔，互帶說話者名稱；沒發布的那種語言不會冒出來', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-rebuild-'));
  const raw = path.join(dir, 'raw'), eps = path.join(dir, 'public', 'episodes');
  for (const d of [path.join(raw, 'jp'), path.join(eps, 'jp')]) fs.mkdirSync(d, { recursive: true });
  const script = (sid: string, who: string, body: string) => JSON.stringify({ m_Name: sid, TalkData: [{ WindowDisplayName: who, Body: body }], Snippets: [{ Action: 1, ReferenceIndex: 0 }] });
  for (const sid of ['ep_a', 'ep_b']) {
    fs.writeFileSync(path.join(raw, `${sid}.asset`), script(sid, '穗波', '早安。'));
    fs.writeFileSync(path.join(raw, 'jp', `${sid}.asset`), script(sid, '穂波', 'おはようございます。'));
  }
  for (const f of ['ep_a.json', 'jp/ep_a.json', 'jp/ep_b.json']) fs.writeFileSync(path.join(eps, f), '{}');
  const r = rebuildEpisodes(raw, path.join(dir, 'public'));
  expect(r).toEqual({ checked: 3, changed: ['ep_a', 'jp/ep_a', 'jp/ep_b'], skipped: [], failed: [] });
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(eps, f), 'utf8'));
  expect(read('ep_a.json')).toMatchObject({ names: { 穂波: '穗波' }, lines: [{ body: '早安。' }] });
  expect(read('jp/ep_a.json')).toMatchObject({ names: { 穗波: '穂波' }, lines: [{ body: 'おはようございます。' }] });
  expect(fs.existsSync(path.join(eps, 'ep_b.json'))).toBe(false);
});

test('分鏡批次：請求編號帶語言，失聯後重新認領仍用日文劇本檢查', async () => {
  const s = state();
  done(s, 191, 'jp');
  const ids: string[] = [], compacted: string[] = [], read: string[] = [];
  const d = {
    client: { messages: {
      countTokens: async () => ({ input_tokens: 10 }),
      batches: {
        create: async ({ requests }: { requests: { custom_id: string }[] }) => { ids.push(...requests.map(r => r.custom_id)); return { id: 'b1' }; },
        retrieve: async () => ({ processing_status: 'ended' }),
        results: async () => (async function* () {
          for (const custom_id of ids) yield { custom_id, result: { type: 'succeeded', message: { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: '{"panels":[]}' }] } } };
        })(),
      },
    } },
    compact: async (sid: string, lang: string) => { compacted.push(`${sid} ${lang}`); return 'x'; },
    readEpisode: (sid: string, lang: string) => { read.push(`${sid} ${lang}`); return syntheticEpisode(); },
    writeBoard: () => {}, persist: () => {}, prompt: 'P', now: () => NOW, log: () => {},
  } as unknown as DirectorDeps;
  expect((await submitDue(d, s, TC, { dailyCapUsd: 20, jp: JP })).submitted).toEqual(['event_191_01', 'event_191_02']);
  expect(ids).toEqual(['jp-event_191_01', 'jp-event_191_02']);
  expect(compacted).toEqual(['event_191_01 jp', 'event_191_02 jp']);
  // The runner died before saving: the batch comes back without anything recorded about it.
  s.batches = [{ id: 'b1', day: '2026-12-26', sids: [], estUsd: 0, adopted: true }];
  await collectBatches(d, s);
  expect(read).toEqual(['event_191_01 jp', 'event_191_02 jp']);
});

test('日服橫幅：任一語言抓過素材、日服已結束的才抓，新的先，主線補滿名額；記錄過的不再問', () => {
  const s = state();
  const jp: IndexFile = { ...JP, mains: [{ ...main, groups: [{ banner: 'main_idol' }, { banner: 'main_street' }, { banner: '../x' }] }] };
  expect(jpBannerLane(s, jp, 4, NOW)).toEqual({ ids: [187], mains: ['main_idol', 'main_street'] });
  s.jp!['230'].assets = 'done'; // still running in Japan: never asked, whatever the state says
  done(s, 191, 'jp');
  expect(jpBannerLane(s, jp, 4, NOW)).toEqual({ ids: [191, 187], mains: ['main_idol', 'main_street'] });
  expect(jpBannerLane(s, jp, 1, NOW)).toEqual({ ids: [191], mains: [] });
  expect(jpBannerLane(s, jp, 0, NOW)).toEqual({ ids: [], mains: [] });
  recordJpBanner(s, 191, 'missing'); recordJpBanner(s, 187, 'error'); recordJpBanner(s, 'main_idol', 'done');
  expect(jpBannerLane(s, jp, 4, NOW)).toEqual({ ids: [187], mains: ['main_street'] });
  expect(s.events['187'].banner).toBeUndefined();
});

test('產線：台服橫幅先抓，日服用剩下的名額並另外記錄；壞檔只忘掉日服那一筆；開關沒開不抓', async () => {
  for (const on of [true, false]) {
    const t = deps(on, JP);
    const asked: unknown[] = [];
    t.d.fetchBanners = async (ids, mains = [], lang) => {
      asked.push([ids, mains, lang]);
      return { status: 'done', requests: ids.length, events: ids.map(id => ({ id, status: 'done' as const })) };
    };
    t.d.buildBanners = async () => ({ ok: true, built: 2, changed: true, failed: on ? ['jp/b191'] : [] });
    const r = await runOnce(t.d, { phase: 'fetch' });
    // 188 is running on the TC server: its TC banner is asked early.
    expect(asked[0]).toEqual([[188, 187], [], undefined]);
    expect(asked.slice(1)).toEqual(on ? [[[191, 187], [], 'jp']] : []);
    expect(r.banners!.done).toEqual(on ? [188, 187, 'jp/191', 'jp/187'] : [188, 187]);
    const s = loadState(t.d.statePath)!;
    expect(s.events['187'].banner).toBe('done');
    expect(on ? [s.jp!['191'].banner, s.jp!['187'].banner] : s.jp).toEqual(on ? [undefined, 'done'] : undefined);
  }
});

test('產線：轉檔沒有回報就中斷時，原檔已不見的橫幅（兩種語言、活動與主線）下一輪再問，原檔還在的不問', async () => {
  const t = deps(true, JP);
  const withMain = (i: IndexFile) => JSON.stringify({ ...i, events: i.events.filter(e => e.id === 187), mains: [{ ...main, groups: [{ banner: 'main_idol' }] }] });
  fs.writeFileSync(t.d.indexPath, withMain(TC));
  fs.writeFileSync(t.d.jpIndexPath!, withMain(JP));
  const asked: unknown[] = [];
  t.d.fetchBanners = async (ids, mains = [], lang = 'tc') => {
    asked.push([lang, ids, mains]);
    return { status: 'done', requests: 0, events: ids.map(id => ({ id, status: 'done' as const })), mains: mains.map(name => ({ name, status: 'done' as const })) };
  };
  const all = [['tc', [187], ['main_idol']], ['jp', [187], ['main_idol']]];
  t.d.buildBanners = async () => ({ ok: false, built: 0, changed: false, failed: [] });
  const checked: string[] = [];
  t.d.hasRawBanner = (name, lang) => { checked.push(`${lang} ${name}`); return lang === 'tc' && name === 'b187'; };
  await runOnce(t.d, { phase: 'fetch' });
  expect(checked).toEqual(['tc b187', 'tc main_idol', 'jp b187', 'jp main_idol']);
  t.d.buildBanners = async () => ({ ok: true, built: 4, changed: true, failed: [] });
  await runOnce(t.d, { phase: 'fetch' });
  await runOnce(t.d, { phase: 'fetch' });
  expect(asked).toEqual([...all, ['tc', [], ['main_idol']], all[1]]);
});
