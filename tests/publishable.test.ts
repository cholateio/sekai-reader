import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { publishableGate, unpublishable } from '../scripts/check_publishable';
import type { IndexFile } from '../scripts/pipeline/state';

const index: IndexFile = {
  built: '2026-11-17', server: 'tc',
  events: [
    { id: 185, name: 'running', date: '2026-11-10', bundle: 'b185', eps: [[1, 't', 'event_185_01']], closed: '2026-11-20T06:59:00Z' },
    { id: 184, name: 'no close', date: '2026-10-31', bundle: 'b184', eps: [[1, 't', 'event_184_01']], closed: null },
    { id: 173, name: 'closed', date: '2026-10-01', bundle: 'b173', eps: [[1, 't', 'event_173_01'], [2, 't', 'event_173_02']], closed: '2026-10-10T06:59:00Z' },
  ],
};
const put = (root: string, rel: string, body = '') => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
};
const ep = (sid: string) => JSON.stringify({ sid, lines: [], scenes: [] });

test('部署前檢查：進行中、沒有結束時間、不在目錄裡的劇情檔都擋下；已結束的放行', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  for (const sid of ['event_173_01', 'event_185_01', 'event_184_01', 'event_999_01']) put(dir, `episodes/${sid}.json`, ep(sid));
  for (const f of ['manifest.json', 'bg/bg_a002201.webp', 'sd/chr_sd_01_01.webp', 'banner/event_x.webp', 'banner/s/event_x.webp', 'banner/jp/event_x.webp', 'banner/jp/s/event_x.webp',
    'chibi/v2_sd_main.skel', 'chibi/v2_sd_01ichika_school/sekai_atlas.atlas.txt', 'chibi/v2_sd_21miku_band/sekai_atlas.png']) put(dir, f);
  expect(unpublishable(dir, index, new Date('2026-11-20T06:58:59Z'))).toEqual(['episodes/event_184_01.json', 'episodes/event_185_01.json', 'episodes/event_999_01.json']);
  expect(unpublishable(dir, index, new Date('2026-11-20T06:59:00Z'))).toEqual(['episodes/event_184_01.json', 'episodes/event_999_01.json']);
  expect(unpublishable(path.join(dir, 'none'), index, new Date())).toEqual([]);
});

test('部署前檢查：日文話數只看日服目錄，繁中只看台服目錄，互不解鎖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  const row = (id: number, closed: string) => ({ id, name: 'x', date: '2025-11-10', bundle: `b${id}`, eps: [[1, 't', `event_${id}_01`]] as [number, string, string][], closed });
  // 185 has closed in Japan but still runs on the TC server; 173 is the reverse.
  const jp: IndexFile = { built: 'x', server: 'jp', events: [row(185, '2025-11-20T06:59:00Z'), row(173, '2027-01-01T00:00:00Z')] };
  for (const sid of ['event_185_01', 'event_173_01']) { put(dir, `episodes/${sid}.json`, ep(sid)); put(dir, `episodes/jp/${sid}.json`, ep(sid)); }
  const now = new Date('2026-11-18T00:00:00Z');
  expect(unpublishable(dir, index, now, jp)).toEqual(['episodes/event_185_01.json', 'episodes/jp/event_173_01.json']);
  const all = ['episodes/event_185_01.json', 'episodes/jp/event_173_01.json', 'episodes/jp/event_185_01.json'];
  for (const bad of [undefined, null, { ...jp, server: undefined }, { ...jp, server: 'tc' as const }]) expect(unpublishable(dir, index, now, bad)).toEqual(all);
  for (const server of [undefined, 'jp' as const]) expect(unpublishable(dir, { ...jp, server }, now, null)).toContain('episodes/event_185_01.json');
});

test('部署前檢查：publicDir 整包複製，所以版面外的路徑（子資料夾、根目錄、其他資料夾）一律擋下', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  put(dir, 'episodes/event_173_01.json', ep('event_173_01'));
  for (const f of ['episodes/archive/event_173_01.json', 'episodes/notes.txt', 'episodes/Event_173_01.json', 'event_185_01.json', 'archive/event_185_01.json', 'bg/x.png', 'banner/s/t/x.webp', 'banner/s/jp/x.webp',
    'chibi/x.skel', 'chibi/v2_sd_01ichika_school/other.png', 'chibi/sd_01ichika/sekai_atlas.png', 'chibi/v2_sd_01ichika_school/a/sekai_atlas.png'])
    put(dir, f, ep('event_173_01'));
  expect(unpublishable(dir, index, new Date('2026-12-01T00:00:00Z'))).toEqual([
    'archive/event_185_01.json', 'banner/s/jp/x.webp', 'banner/s/t/x.webp', 'bg/x.png',
    'chibi/sd_01ichika/sekai_atlas.png', 'chibi/v2_sd_01ichika_school/a/sekai_atlas.png', 'chibi/v2_sd_01ichika_school/other.png', 'chibi/x.skel', 'episodes/Event_173_01.json', 'episodes/archive/event_173_01.json', 'episodes/notes.txt', 'event_185_01.json',
  ]);
});

test('部署前檢查：檔名是已結束活動、內容 sid 卻不同（或壞掉）也擋下', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  put(dir, 'episodes/event_173_01.json', ep('event_185_01'));
  put(dir, 'episodes/event_173_02.json', '{oops');
  expect(unpublishable(dir, index, new Date('2026-12-01T00:00:00Z'))).toEqual(['episodes/event_173_01.json', 'episodes/event_173_02.json']);
});

test('Vite 建置關卡：只在 build 套用；有不能公開的檔案就在 buildStart 報錯，乾淨時不報錯', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  const idx = path.join(dir, 'index.json');
  fs.writeFileSync(idx, JSON.stringify(index));
  put(dir, 'public/episodes/event_173_01.json', ep('event_173_01'));
  const gate = publishableGate(path.join(dir, 'public'), idx);
  expect(gate.apply).toBe('build');
  const errors: string[] = [];
  const ctx = { error: (m: string) => { errors.push(m); throw new Error(m); } };
  (gate.buildStart as (this: typeof ctx) => void).call(ctx);
  expect(errors).toEqual([]);
  // 184 has no close time, so it counts as running whatever today's date (185's fixed close date has passed).
  put(dir, 'public/episodes/event_184_01.json', ep('event_184_01'));
  expect(() => (gate.buildStart as (this: typeof ctx) => void).call(ctx)).toThrow(/event_184_01/);
});

test('部署前檢查：主線章節（mains）的話不必等結束時間；只是自稱 main 的活動照樣擋', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  const withMains: IndexFile = {
    ...index,
    events: [...index.events, { id: 186, name: 'fake', date: '2026-11-11', bundle: 'b186', eps: [[1, 't', 'event_186_01']], closed: null }],
    mains: [{ id: 9005, name: '', date: '', bundle: 'light-sound-story-chapter', eps: [[1, '序幕', 'leo_01_00']], closed: null }],
  };
  for (const sid of ['leo_01_00', 'event_186_01']) put(dir, `episodes/${sid}.json`, ep(sid));
  expect(unpublishable(dir, withMains, new Date('2026-01-01T00:00:00Z'))).toEqual(['episodes/event_186_01.json']);
  // A main-story id that an event also uses is ambiguous: its episodes fall back to the event rule.
  const clash: IndexFile = { ...withMains, mains: [{ ...withMains.mains![0], id: 185 }] };
  expect(unpublishable(dir, clash, new Date('2026-01-01T00:00:00Z'))).toEqual(['episodes/event_186_01.json', 'episodes/leo_01_00.json']);
});
