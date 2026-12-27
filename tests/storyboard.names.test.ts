// One storyboard, two languages (spec 2026-12-26): `cast` is written from whichever script came first. Made-up text.
import { expect, test } from 'vitest';
import { speakerNames } from '../scripts/episode_json';
import type { Episode, Line } from '../src/scenario/types';
import { resolveStoryboard } from '../src/storyboard';

const line = (r: number, who: string): Line => ({ r, who, phone: false, group: false, body: 'x', face: '', motion: '', bg: null, flash: false, shake: false });
const ep = (whos: string[], names?: Episode['names']): Episode => ({ sid: 's', firstBg: null, scenes: [], lines: whos.map((w, i) => line(i, w)), ...(names === undefined ? {} : { names }) });
const board = (cast: string[]) => ({ meta: { director: 'ai', promptVersion: 'v', generatedAt: 't' }, panels: [{ t: 'shout', l: [0, 1, 2], cast }] });
const castOf = (b: ReturnType<typeof resolveStoryboard>) => [b.meta.director, b.panels.flatMap(p => p.cast ?? [])];

const tc = ep(['店員', '路人甲', '店員']);
const jp = ep(['てんいん', 'つうこうにん', 'てんいん']);

test('逐行對應出兩個方向的說話者名稱', () => {
  expect(speakerNames(tc, jp)).toEqual({ 店員: 'てんいん', 路人甲: 'つうこうにん' });
  expect(speakerNames(jp, tc)).toEqual({ てんいん: '店員', つうこうにん: '路人甲' });
});
test('行數不同、行號不同或一對多時沒有對應', () => {
  expect(speakerNames(tc, ep(['てんいん']))).toBeNull();
  expect(speakerNames(tc, { ...jp, lines: jp.lines.map(l => ({ ...l, r: l.r + 1 })) })).toBeNull();
  expect(speakerNames(tc, ep(['てんいん', 'つうこうにん', 'べつじん']))).toBeNull();
});
test('日文先產生的分鏡，繁中頁的 cast 換回繁中；反過來也一樣', () => {
  expect(castOf(resolveStoryboard(board(['てんいん', 'つうこうにん']), { ...tc, names: speakerNames(jp, tc) }))).toEqual(['ai', ['店員', '路人甲']]);
  expect(castOf(resolveStoryboard(board(['店員', '路人甲']), { ...jp, names: speakerNames(tc, jp) }))).toEqual(['ai', ['てんいん', 'つうこうにん']]);
});
test('分鏡本來就是這種語言時不動；只有一種語言時也不動', () => {
  expect(castOf(resolveStoryboard(board(['店員']), { ...tc, names: speakerNames(jp, tc) }))).toEqual(['ai', ['店員']]);
  expect(castOf(resolveStoryboard(board(['てんいん']), tc))).toEqual(['ai', ['てんいん']]);
});
test('名稱對不上時，帶另一種語言 cast 的分鏡改用規則分鏡', () => {
  expect(resolveStoryboard(board(['てんいん']), { ...tc, names: null }).meta.director).toBe('auto');
  expect(resolveStoryboard({ ...board([]), panels: [{ t: 'talk', l: [0, 1, 2] }] }, { ...tc, names: null }).meta.director).toBe('ai');
});
test('多對一、只有一邊沒有名字都不算對應', () => {
  expect(speakerNames(ep(['甲', '乙']), ep(['こう', 'こう']))).toBeNull();
  expect(speakerNames(ep(['こう', 'こう']), ep(['甲', '乙']))).toBeNull();
  expect(speakerNames(ep(['甲']), ep(['']))).toBeNull();
  expect(speakerNames(ep(['']), ep(['こう']))).toBeNull();
  expect(speakerNames(ep(['', '甲']), ep(['', 'こう']))).toEqual({ 甲: 'こう' });
});
test('兩種語言都不認得的 cast 名稱照原樣保留（早期分鏡）', () =>
  expect(castOf(resolveStoryboard(board(['不在劇本裡']), { ...tc, names: speakerNames(jp, tc) }))).toEqual(['ai', ['不在劇本裡']]));
