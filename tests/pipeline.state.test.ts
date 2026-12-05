import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  addSpend, authorizeDirect, bannerLane, chibiDue, chibiLane, dayOf, dueEpisodes, isClosed, loadState, pickEvent, recordBanner, recordChibi, recordChibiLane, recordChibiSkel, recordFetch, rememberBatch, saveState, seedState,
  spentToday, syncIndex, type IndexEvent, type IndexFile,
} from '../scripts/pipeline/state';

const ev = (id: number, date: string, n = 2): IndexEvent => ({
  id, name: `E${id}`, date, bundle: `b${id}`, closed: '2026-10-31T00:00:00Z',
  eps: Array.from({ length: n }, (_, i) => [i + 1, `t${i + 1}`, `event_${id}_0${i + 1}`] as [number, string, string]),
});
const index = (...events: IndexEvent[]): IndexFile => ({ events, built: '2026-11-04' });
const NOW = new Date('2026-11-04T10:00:00Z');
const base = index(ev(173, '2026-10-01', 8), ev(172, '2026-09-20'), ev(171, '2026-09-10'));
const seeded = () => seedState(base, ['event_173_01'], NOW);

afterEach(() => vi.restoreAllMocks());

test('seedState 把目錄全部種成舊活動，既有分鏡的話標 done', () => {
  const s = seeded();
  expect(s.version).toBe(1);
  expect(Object.keys(s.events).sort()).toEqual(['171', '172', '173']);
  const e = s.events['173'];
  expect(e).toMatchObject({ kind: 'old', assets: 'pending', failures: 0 });
  expect(e.eps['event_173_01']).toEqual({ s: 'done', tries: 0 });
  expect(e.eps['event_173_02']).toEqual({ s: 'manual', tries: 0 });
  expect(s.pendingDeploy).toBe(false);
  expect(s.batches).toEqual([]);
});

test('syncIndex 只新增不存在的活動並標 new', () => {
  const s = seeded();
  const added = syncIndex(s, index(ev(174, '2026-10-20'), ...base.events), NOW);
  expect(added).toEqual([174]);
  expect(s.events['174']).toMatchObject({ kind: 'new', assets: 'pending', failures: 0 });
  expect(s.events['174'].eps['event_174_01'].s).toBe('manual');
  expect(s.events['173'].kind).toBe('old');
  expect(syncIndex(s, index(ev(174, '2026-10-20'), ...base.events), NOW)).toEqual([]);
});

test('pickEvent 順序：forced > new > jp-recheck > backfill', () => {
  const s = seeded();
  const idx = index(ev(175, '2026-10-25'), ev(174, '2026-10-20'), ...base.events);
  syncIndex(s, idx, NOW);
  s.events['171'].assets = 'jp';
  s.events['171'].jpCheckedAt = '2026-11-03T00:00:00Z';
  const o = { backfill: true, now: new Date('2026-11-04T12:00:00Z') };
  expect(pickEvent(s, idx, { ...o, forced: 172 })).toEqual({ id: 172, reason: 'forced' });
  expect(pickEvent(s, idx, o)).toEqual({ id: 175, reason: 'new' });
  s.events['175'].assets = 'done';
  s.events['174'].assets = 'done';
  expect(pickEvent(s, idx, o)).toEqual({ id: 171, reason: 'jp-recheck' });
  s.events['171'].jpCheckedAt = '2026-11-04T01:00:00Z';
  expect(pickEvent(s, idx, o)).toEqual({ id: 173, reason: 'backfill' });
});

test('pickEvent forced 已 done 的期回 null', () => {
  const s = seeded();
  s.events['172'].assets = 'done';
  expect(pickEvent(s, base, { backfill: true, now: new Date('2026-11-04T12:00:00Z'), forced: 172 })).toBeNull();
});

test('pickEvent 在 backfill=false 時不挑舊活動', () => {
  expect(pickEvent(seeded(), base, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
});

test('pickEvent 跳過 failures>=3 與 assets=done', () => {
  const s = seeded();
  s.events['173'].assets = 'done';
  s.events['172'].failures = 3;
  expect(pickEvent(s, base, { backfill: true, now: new Date('2026-11-04T12:00:00Z') })).toEqual({ id: 171, reason: 'backfill' });
  const idx = index(ev(174, '2026-10-20'), ...base.events);
  syncIndex(s, idx, NOW);
  s.events['174'].failures = 3;
  expect(pickEvent(s, idx, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
});

test('pickEvent 當天查過的 jp 活動不再挑', () => {
  const s = seeded();
  s.events['172'].assets = 'jp';
  s.events['172'].jpCheckedAt = '2026-11-04T00:30:00Z';
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-05T12:00:00Z') })).toEqual({ id: 172, reason: 'jp-recheck' });
});

test('recordFetch done 清零 failures、新活動各話轉 none、舊活動維持 manual', () => {
  const s = seeded();
  const idx = index(ev(174, '2026-10-20'), ...base.events);
  syncIndex(s, idx, NOW);
  s.events['174'].failures = 2;
  recordFetch(s, 174, { status: 'done' }, NOW);
  expect(s.events['174']).toMatchObject({ assets: 'done', failures: 0, assetsAt: NOW.toISOString() });
  expect(Object.values(s.events['174'].eps).map(e => e.s)).toEqual(['none', 'none']);
  recordFetch(s, 173, { status: 'done' }, NOW);
  expect(s.events['173'].eps['event_173_02'].s).toBe('manual');
  expect(s.events['173'].eps['event_173_01'].s).toBe('done');
  expect(s.pendingDeploy).toBe(true);
});

test('recordFetch partial 不動 failures 但要求部署', () => {
  const s = seeded();
  s.events['173'].failures = 1;
  recordFetch(s, 173, { status: 'partial' }, NOW);
  expect(s.events['173']).toMatchObject({ assets: 'pending', failures: 1 });
  expect(s.pendingDeploy).toBe(true);
});

test('recordFetch partial 對已判 jp 的期改回 pending，下一小時續抓', () => {
  const s = seeded();
  s.events['173'].assets = 'jp';
  recordFetch(s, 173, { status: 'partial' }, NOW);
  expect(s.events['173'].assets).toBe('pending');
});

test('recordFetch jp 記錄查核時間', () => {
  const s = seeded();
  recordFetch(s, 172, { status: 'jp' }, NOW);
  expect(s.events['172']).toMatchObject({ assets: 'jp', jpCheckedAt: NOW.toISOString(), failures: 0 });
  expect(s.pendingDeploy).toBe(false);
});

test('recordFetch missing：assets missing、記查核時間、failures 歸零；有建出話數才要求部署', () => {
  const s = seeded();
  s.events['172'].failures = 2;
  recordFetch(s, 172, { status: 'missing', sids: [] }, NOW);
  expect(s.events['172']).toMatchObject({ assets: 'missing', failures: 0, jpCheckedAt: NOW.toISOString() });
  expect(s.pendingDeploy).toBe(false);
  recordFetch(s, 172, { status: 'missing', sids: ['event_172_01'] }, NOW);
  expect(s.pendingDeploy).toBe(true);
});

test('pickEvent 把 missing 和 jp 一樣每天重查一次，失敗三次的期可用 forced 救回', () => {
  const s = seeded();
  recordFetch(s, 172, { status: 'missing' }, NOW);
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-05T12:00:00Z') })).toEqual({ id: 172, reason: 'jp-recheck' });
  for (let i = 0; i < 3; i++) recordFetch(s, 171, { status: 'error', error: 'x' }, NOW);
  expect(s.events['171'].assets).toBe('error');
  expect(pickEvent(s, base, { backfill: true, now: new Date('2026-11-05T12:00:00Z'), forced: 171 })).toEqual({ id: 171, reason: 'forced' });
  recordFetch(s, 171, { status: 'jp' }, NOW);
  expect(s.events['171']).toMatchObject({ assets: 'jp', failures: 0 });
});

test('recordFetch error 三次後標 error', () => {
  const s = seeded();
  for (let i = 0; i < 2; i++) recordFetch(s, 172, { status: 'error', error: 'exit 1' }, NOW);
  expect(s.events['172']).toMatchObject({ assets: 'pending', failures: 2, lastError: 'exit 1' });
  recordFetch(s, 172, { status: 'error', error: 'build event_172_01' }, NOW);
  expect(s.events['172']).toMatchObject({ assets: 'error', failures: 3, lastError: 'build event_172_01' });
});

test('authorizeDirect newest 只碰 assets done 且仍有 manual 的舊活動', () => {
  const s = seeded();
  s.events['172'].assets = 'done';
  s.events['171'].assets = 'done';
  for (const e of Object.values(s.events['171'].eps)) e.s = 'done';
  expect(authorizeDirect(s, base, { newest: 2 })).toEqual([172]);
  expect(Object.values(s.events['172'].eps).map(e => e.s)).toEqual(['none', 'none']);
  expect(s.events['173'].eps['event_173_02'].s).toBe('manual');
});

test('authorizeDirect 指名的期即使素材未完成也先授權，等素材 done 才進 dueEpisodes', () => {
  const s = seeded();
  expect(authorizeDirect(s, base, { eventIds: [173] })).toEqual([173]);
  expect(s.events['173'].eps['event_173_01'].s).toBe('done');
  expect(s.events['173'].eps['event_173_02'].s).toBe('none');
  expect(dueEpisodes(s, base)).toEqual([]);
  recordFetch(s, 173, { status: 'done' }, NOW);
  expect(dueEpisodes(s, base).length).toBe(7);
  expect(authorizeDirect(s, base, { eventIds: [999] })).toEqual([]);
});

test('dueEpisodes 列出所有 none 的話，新期在前、話序不變，略過 assets 未 done 的期', () => {
  const s = seeded();
  for (const id of ['171', '172', '173']) {
    s.events[id].assets = 'done';
    for (const e of Object.values(s.events[id].eps)) if (e.s === 'manual') e.s = 'none';
  }
  s.events['172'].assets = 'pending';
  s.events['173'].eps['event_173_03'].s = 'batch';
  const due = dueEpisodes(s, base);
  expect(due[0]).toEqual({ eventId: 173, sid: 'event_173_02' });
  expect(due.filter(d => d.eventId === 173).map(d => d.sid)).toEqual(['event_173_02', 'event_173_04', 'event_173_05', 'event_173_06', 'event_173_07', 'event_173_08']);
  expect(due.slice(-2)).toEqual([{ eventId: 171, sid: 'event_171_01' }, { eventId: 171, sid: 'event_171_02' }]);
  expect(due.some(d => d.eventId === 172)).toBe(false);
});

test('addSpend/spentToday 以日為鍵累加，負校正不低於 0', () => {
  const s = seeded();
  addSpend(s, '2026-11-04', 0.168);
  addSpend(s, '2026-11-04', 0.168);
  expect(spentToday(s, '2026-11-04')).toBeCloseTo(0.336);
  expect(spentToday(s, '2026-11-05')).toBe(0);
  addSpend(s, '2026-11-04', -1);
  expect(spentToday(s, '2026-11-04')).toBe(0);
});

test('rememberBatch 清掉 35 天前的 id', () => {
  const s = seeded();
  rememberBatch(s, 'msgbatch_old', '2026-09-01');
  rememberBatch(s, 'msgbatch_a', '2026-10-15');
  rememberBatch(s, 'msgbatch_b', '2026-11-04');
  expect(Object.keys(s.knownBatches).sort()).toEqual(['msgbatch_a', 'msgbatch_b']);
});

test('dayOf 取 UTC 日期', () => expect(dayOf(new Date('2026-11-04T23:59:59Z'))).toBe('2026-11-04'));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'state-'));

test('saveState/loadState 來回一致、檔尾有換行', () => {
  const p = path.join(tmp(), 'pipeline-state.json');
  expect(loadState(p)).toBeNull();
  const s = seeded();
  saveState(p, s);
  expect(fs.readFileSync(p, 'utf8').endsWith('}\n')).toBe(true);
  expect(loadState(p)).toEqual(s);
  expect(fs.existsSync(p + '.tmp')).toBe(false);
});

test('saveState 寫暫存檔時失敗 → 原檔內容不變且仍可解析', () => {
  const p = path.join(tmp(), 'pipeline-state.json');
  const s = seeded();
  saveState(p, s);
  const before = fs.readFileSync(p, 'utf8');
  vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('disk full'); });
  s.pendingDeploy = true;
  expect(() => saveState(p, s)).toThrow('disk full');
  vi.restoreAllMocks();
  expect(fs.readFileSync(p, 'utf8')).toBe(before);
  expect(loadState(p)!.pendingDeploy).toBe(false);
});

test('partial 的舊活動在 backfill 關閉時下一小時仍續抓（resume 排在 new 之後）', () => {
  const s = seeded();
  recordFetch(s, 172, { status: 'partial' }, NOW);
  expect(s.events['172'].partialAt).toBe(NOW.toISOString());
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toEqual({ id: 172, reason: 'resume' });
  const idx = index(ev(174, '2026-10-20'), ...base.events);
  syncIndex(s, idx, NOW);
  expect(pickEvent(s, idx, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toEqual({ id: 174, reason: 'new' });
  recordFetch(s, 172, { status: 'done' }, NOW);
  expect(s.events['172'].partialAt).toBeUndefined();
  s.events['174'].assets = 'done';
  expect(pickEvent(s, idx, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
});

test('resume 也跳過 failures>=3', () => {
  const s = seeded();
  recordFetch(s, 172, { status: 'partial' }, NOW);
  s.events['172'].failures = 3;
  expect(pickEvent(s, base, { backfill: false, now: new Date('2026-11-04T12:00:00Z') })).toBeNull();
});

test('authorizeDirect 指名的期把 fallback 的話重新排隊並歸零 tries；newest 不碰 fallback', () => {
  const s = seeded();
  s.events['173'].assets = 'done';
  s.events['173'].eps['event_173_02'] = { s: 'fallback', tries: 2 };
  s.events['173'].eps['event_173_03'] = { s: 'done', tries: 1 };
  expect(authorizeDirect(s, base, { eventIds: [173] })).toEqual([173]);
  expect(s.events['173'].eps['event_173_02']).toEqual({ s: 'none', tries: 0 });
  expect(s.events['173'].eps['event_173_03']).toEqual({ s: 'done', tries: 1 });
  s.events['172'].assets = 'done';
  s.events['172'].eps['event_172_01'] = { s: 'fallback', tries: 2 };
  s.events['172'].eps['event_172_02'] = { s: 'done', tries: 1 };
  expect(authorizeDirect(s, base, { newest: 5 })).toEqual([]);
  expect(s.events['172'].eps['event_172_01'].s).toBe('fallback');
});

test('dueEpisodes 只算素材完成的期；authorizeDirect newest 授權後才列入', () => {
  const s = seeded();
  s.events['171'].eps['event_171_01'].s = 'none';
  expect(dueEpisodes(s, base)).toEqual([]);
  s.events['172'].assets = 'done';
  expect(dueEpisodes(s, base)).toEqual([]);
  expect(authorizeDirect(s, base, { newest: 5 })).toEqual([172]);
  expect(dueEpisodes(s, base).map(d => d.sid)).toEqual(['event_172_01', 'event_172_02']);
});

test('橫幅通道：只取已抓完圖、還沒有橫幅紀錄的活動，新到舊，最多 4 期', () => {
  const idx = index(...[180, 179, 178, 177, 176, 175].map((id, i) => ev(id, `2026-09-${20 - i}`)));
  const s = seedState(idx, [], NOW);
  for (const id of [180, 179, 178, 177, 176, 175]) s.events[String(id)].assets = 'done';
  s.events['179'].assets = 'pending';
  s.events['178'].banner = 'missing';
  expect(bannerLane(s, idx, NOW)).toEqual([180, 177, 176, 175]);
  s.events['180'].banner = 'done';
  expect(bannerLane(s, idx, NOW)).toEqual([177, 176, 175]);
});

test('橫幅通道：進行中（已開始、未結束）的活動不必等素材，一天最多試一次；404 不記 missing，結束後照舊規則', () => {
  const running = { ...ev(188, '2026-11-30'), closed: '2026-12-10T06:59:59Z' };
  const upcoming = { ...ev(189, '2026-12-15'), closed: '2026-12-25T06:59:59Z' };
  const idx = index(upcoming, running, ev(187, '2026-11-20'));
  const s = seedState(idx, [], NOW);
  s.events['187'].assets = 'done';
  const t = new Date('2026-12-06T10:00:00Z');
  // 189 has not started, 187 is closed with images fetched; 188 is running with nothing fetched.
  expect(bannerLane(s, idx, t)).toEqual([188, 187]);
  recordBanner(s, 188, 'missing', '2026-12-06');
  expect(s.events['188'].banner).toBeUndefined();
  expect(s.events['188'].bannerTriedAt).toBe('2026-12-06');
  expect(bannerLane(s, idx, t)).toEqual([187]);
  expect(bannerLane(s, idx, new Date('2026-12-07T00:30:00Z'))).toEqual([188, 187]);
  recordBanner(s, 188, 'error', '2026-12-07');
  expect(s.events['188'].bannerTriedAt).toBe('2026-12-07');
  expect(bannerLane(s, idx, new Date('2026-12-07T05:00:00Z'))).toEqual([187]);
  recordBanner(s, 188, 'done');
  expect(s.events['188'].banner).toBe('done');
  expect(s.events['188'].bannerTriedAt).toBeUndefined();
  // After the close, a running-time try does not count: the usual rule (images fetched) applies.
  const late = new Date('2026-12-11T00:00:00Z');
  s.events['188'] = { ...s.events['188'], banner: undefined, bannerTriedAt: '2026-12-10' };
  expect(bannerLane(s, idx, late)).toEqual([187]);
  s.events['188'].assets = 'done';
  expect(bannerLane(s, idx, late)).toEqual([188, 187]);
});

test('recordBanner：done 觸發部署，404 記 missing，其他錯誤不記狀態', () => {
  const s = seeded();
  s.pendingDeploy = false;
  recordBanner(s, 172, 'error');
  expect(s.events['172'].banner).toBeUndefined();
  expect(s.pendingDeploy).toBe(false);
  recordBanner(s, 172, 'missing');
  expect(s.events['172'].banner).toBe('missing');
  expect(s.pendingDeploy).toBe(false);
  recordBanner(s, 173, 'done');
  expect(s.events['173'].banner).toBe('done');
  expect(s.pendingDeploy).toBe(true);
  expect(() => recordBanner(s, 999, 'done')).toThrow();
});

test('pickEvent 只挑台服已結束的活動：進行中、沒有結束時間的都不抓，手動指名也一樣', () => {
  const live = { ...ev(174, '2026-11-01'), closed: '2026-11-10T06:59:00Z' };
  const unknown = { ...ev(175, '2026-11-02'), closed: null };
  const idx = index(unknown, live, ev(173, '2026-10-01', 8));
  const s = seedState(idx, [], NOW);
  for (const id of ['174', '175']) s.events[id].kind = 'new';
  const before = new Date('2026-11-10T06:58:59Z');
  const after = new Date('2026-11-10T06:59:00Z');
  expect(pickEvent(s, idx, { backfill: true, now: before })).toEqual({ id: 173, reason: 'backfill' });
  expect(pickEvent(s, idx, { backfill: false, now: before })).toBeNull();
  expect(pickEvent(s, idx, { backfill: false, now: before, forced: 174 })).toBeNull();
  expect(pickEvent(s, idx, { backfill: false, now: after })).toEqual({ id: 174, reason: 'new' });
  expect(pickEvent(s, idx, { backfill: false, now: after, forced: 174 })).toEqual({ id: 174, reason: 'forced' });
  expect(pickEvent(s, idx, { backfill: false, now: after, forced: 175 })).toBeNull();
  Object.assign(s.events['174'], { assets: 'missing', jpCheckedAt: '2026-11-01T00:00:00Z' });
  expect(pickEvent(s, idx, { backfill: false, now: before })).toBeNull();
  expect(pickEvent(s, idx, { backfill: false, now: after })).toEqual({ id: 174, reason: 'jp-recheck' });
});

test('isClosed 只認 build_index 的精確 UTC 格式；只有日期、沒有 Z、不存在的日期都當進行中', () => {
  const later = new Date('2030-01-01T00:00:00Z');
  const at = (closed: unknown) => isClosed({ ...ev(1, '2026-01-01'), closed: closed as string }, later);
  expect(at('2026-11-20T06:59:00Z')).toBe(true);
  for (const bad of ['2026-11-20', '2026-11-20T06:59:00', '2026-11-20T06:59:00.000Z', '2026-02-30T00:00:00Z', '2026-11-20T24:00:00Z', ' 2026-11-20T06:59:00Z', null, undefined, 5])
    expect(at(bad), String(bad)).toBe(false);
  expect(isClosed({ ...ev(1, '2026-01-01'), closed: '2026-11-20T06:59:00Z' }, new Date('2026-11-20T06:58:59Z'))).toBe(false);
});

test('重查頻率：活動結束後第一週每天一次，之後每週一次', () => {
  const idx = index({ ...ev(181, '2026-09-30'), closed: '2026-10-11T06:59:00Z' });
  const s = seedState(idx, [], NOW);
  Object.assign(s.events['181'], { assets: 'jp', jpCheckedAt: '2026-10-12T00:25:00Z' });
  const at = (iso: string) => pickEvent(s, idx, { backfill: false, now: new Date(iso) });
  expect(at('2026-10-12T23:00:00Z')).toBeNull();
  expect(at('2026-10-13T00:25:00Z')).toEqual({ id: 181, reason: 'jp-recheck' });
  s.events['181'].jpCheckedAt = '2026-10-17T01:00:00Z';
  expect(at('2026-10-18T01:00:00Z')).toBeNull();
  expect(at('2026-10-23T01:00:00Z')).toBeNull();
  expect(at('2026-10-24T01:00:00Z')).toEqual({ id: 181, reason: 'jp-recheck' });
  delete s.events['181'].jpCheckedAt;
  expect(at('2026-11-17T01:00:00Z')).toEqual({ id: 181, reason: 'jp-recheck' });
});

const D1 = '2026-11-04', D2 = '2026-11-05', D3 = '2026-11-06';

test('小人通道：照目錄順序、跳過已有紀錄、重複與不合格式的名字，最多 4 套；骨架 missing 就停', () => {
  const names = ['v2_sd_01ichika_casual', 'v2_sd_kitty', 'v2_sd_01ichika_school', '../x', 'v2_sd_01ichika_casual', 'v2_sd_02saki_casual', 'v2_sd_02saki_school', 'v2_sd_03honami_casual', 'v2_sd_03honami_school'];
  const s = seeded();
  expect(chibiLane(s, names, D1)).toEqual(['v2_sd_01ichika_casual', 'v2_sd_01ichika_school', 'v2_sd_02saki_casual', 'v2_sd_02saki_school']);
  expect(chibiDue(s, names, D1)).toBe(true);
  recordChibi(s, 'v2_sd_01ichika_casual', 'done', D1);
  recordChibi(s, 'v2_sd_01ichika_school', 'missing', D1);
  recordChibi(s, 'v2_sd_02saki_casual', 'bogus', D1);
  expect(s.chibi).toEqual({ v2_sd_01ichika_casual: 'done', v2_sd_01ichika_school: 'missing' });
  expect(chibiLane(s, names, D1)).toEqual(['v2_sd_02saki_casual', 'v2_sd_02saki_school', 'v2_sd_03honami_casual', 'v2_sd_03honami_school']);
  recordChibiSkel(s, 'missing', D1);
  expect(chibiLane(s, names, D2)).toEqual([]);
  expect(chibiDue(s, names, D2)).toBe(false);
  expect(s.pendingDeploy).toBe(false);
});

test('小人通道：名單抓完但骨架還沒紀錄時仍算有事；目錄是空的就沒事', () => {
  const s = seeded();
  recordChibi(s, 'v2_sd_01ichika_casual', 'done', D1);
  expect(chibiDue(s, ['v2_sd_01ichika_casual'], D1)).toBe(true);
  recordChibiSkel(s, 'done', D1);
  expect(chibiDue(s, ['v2_sd_01ichika_casual'], D1)).toBe(false);
  expect(chibiDue(seeded(), [], D1)).toBe(false);
});

test('recordChibi：出錯當天整條通道暫停；累計到第三次才記 missing，成功就清掉計數', () => {
  const names = ['v2_sd_01ichika_casual', 'v2_sd_02saki_casual'];
  const s = seeded();
  recordChibi(s, 'v2_sd_01ichika_casual', 'error', D1);
  expect(chibiLane(s, names, D1)).toEqual([]);
  expect(chibiDue(s, names, D1)).toBe(false);
  expect(chibiLane(s, names, D2)).toEqual(names);
  recordChibi(s, 'v2_sd_01ichika_casual', 'error', D2);
  expect(s.chibi).toBeUndefined();
  expect(s.chibiFails).toEqual({ v2_sd_01ichika_casual: 2 });
  recordChibi(s, 'v2_sd_01ichika_casual', 'done', D3);
  expect(s.chibi).toEqual({ v2_sd_01ichika_casual: 'done' });
  expect(s.chibiFails).toBeUndefined();
  for (const d of [D1, D2, D3]) recordChibi(s, 'v2_sd_02saki_casual', 'error', d);
  expect(s.chibi?.v2_sd_02saki_casual).toBe('missing');
});

test('recordChibiLane：整輪失敗三次停用通道，中間成功一次就重新計數', () => {
  const names = ['v2_sd_01ichika_casual'];
  const s = seeded();
  recordChibiLane(s, false, D1);
  recordChibiLane(s, true, D2);
  expect(s.chibiFails).toBeUndefined();
  for (const d of [D1, D2]) recordChibiLane(s, false, d);
  expect(s.chibiHalted).toBeUndefined();
  recordChibiLane(s, false, D3);
  expect(s.chibiHalted).toContain(D3);
  expect(chibiDue(s, names, '2026-12-01')).toBe(false);
  expect(chibiLane(s, names, '2026-12-01')).toEqual([]);
});

const main = (id: number, n = 2): IndexEvent => ({
  id, name: '', date: '', bundle: 'light-sound-story-chapter', closed: null,
  eps: Array.from({ length: n }, (_, i) => [i + 1, `t${i + 1}`, `leo_01_0${i}`] as [number, string, string]),
});

test('主線章節：同步成 new、不必等結束時間，但永遠排在已結束的新活動之後', () => {
  const idx: IndexFile = { ...index(ev(174, '2026-10-20'), ...base.events), mains: [main(9005)] };
  const s = seeded();
  expect(syncIndex(s, idx, NOW)).toEqual([174, 9005]);
  expect(s.events['9005']).toMatchObject({ kind: 'new', assets: 'pending' });
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 174, reason: 'new' });
  recordFetch(s, 174, { status: 'done', sids: [] }, NOW);
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 9005, reason: 'new' });
  // An event that has not closed yet does not hold the main story back.
  const running: IndexFile = { ...idx, events: [{ ...ev(175, '2026-11-01'), closed: '2026-12-31T00:00:00Z' }, ...idx.events] };
  syncIndex(s, running, NOW);
  expect(pickEvent(s, running, { backfill: false, now: NOW })).toEqual({ id: 9005, reason: 'new' });
  expect(pickEvent(s, idx, { backfill: false, now: NOW, forced: 9005 })).toEqual({ id: 9005, reason: 'forced' });
});

test('主線章節：抓完後分鏡排在活動之後；沒有結束時間的重查改為每週', () => {
  const idx: IndexFile = { ...index(ev(174, '2026-10-20')), mains: [main(9005)] };
  const s = seedState({ ...idx, mains: [] }, [], NOW);
  syncIndex(s, idx, NOW);
  s.events['174'].kind = 'new';
  recordFetch(s, 174, { status: 'done', sids: [] }, NOW);
  recordFetch(s, 9005, { status: 'done', sids: [] }, NOW);
  expect(dueEpisodes(s, idx).map(x => x.sid)).toEqual(['event_174_01', 'event_174_02', 'leo_01_00', 'leo_01_01']);
  const t = new Date('2026-11-10T10:00:00Z');
  const s2 = seedState({ ...idx, mains: [] }, [], NOW);
  syncIndex(s2, idx, NOW);
  s2.events['174'].assets = 'done';
  recordFetch(s2, 9005, { status: 'missing' }, NOW);
  expect(pickEvent(s2, idx, { backfill: false, now: t })).toBeNull();
  expect(pickEvent(s2, idx, { backfill: false, now: new Date('2026-11-11T10:00:00Z') })).toEqual({ id: 9005, reason: 'jp-recheck' });
});

test('主線章節：橫幅通道不處理；和活動同 id 的主線不算主線', () => {
  const idx: IndexFile = { ...index(ev(174, '2026-10-20')), mains: [main(9005), main(174)] };
  const s = seedState({ ...idx, mains: [] }, [], NOW);
  expect(syncIndex(s, idx, NOW)).toEqual([9005]);
  recordFetch(s, 9005, { status: 'done', sids: [] }, NOW);
  expect(bannerLane(s, idx, NOW)).toEqual([]);
});

test('主線章節不插隊：已結束活動要續抓、到期重查或補抓舊期時，都先處理活動', () => {
  const idx: IndexFile = { ...index(ev(174, '2026-10-20'), ...base.events), mains: [main(9005)] };
  const fresh = () => { const s = seeded(); syncIndex(s, idx, NOW); for (const k of ['171', '172', '173']) s.events[k].assets = 'done'; return s; };
  // Resume: an event stopped by the budget.
  let s = fresh();
  recordFetch(s, 174, { status: 'partial' }, NOW);
  s.events['174'].kind = 'old';
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 174, reason: 'resume' });
  // A due recheck of a Japanese or missing event.
  s = fresh();
  recordFetch(s, 174, { status: 'missing' }, new Date('2026-11-01T10:00:00Z'));
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 174, reason: 'jp-recheck' });
  // Recheck not due yet: nothing of the events' is waiting, so the main story goes.
  recordFetch(s, 174, { status: 'missing' }, NOW);
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 9005, reason: 'new' });
  // Backfill of an old event, when switched on.
  s = fresh();
  s.events['174'].assets = 'done';
  s.events['171'].assets = 'pending';
  expect(pickEvent(s, idx, { backfill: true, now: NOW })).toEqual({ id: 171, reason: 'backfill' });
  expect(pickEvent(s, idx, { backfill: false, now: NOW })).toEqual({ id: 9005, reason: 'new' });
});
