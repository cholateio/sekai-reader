// Main-story chapters (spec 2026-12-06): the 主線 tab, the chapter page, and episode names in the reader.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { epHeading, epName, EVENTS, eventById, eventLabel, eventShort, isMain, MAINS, vsWorld } from '../src/app/catalog';
import { pushRecent } from '../src/app/recent';
import { startApp } from '../src/app/router';
import { EMPTY_QUERY } from '../src/app/filter';
import { siteHeader } from '../src/app/views/common';
import { viewEvent } from '../src/app/views/event';
import { viewLibrary, viewMains } from '../src/app/views/library';
import { syntheticEpisode } from './helpers';

const mount = (nodes: HTMLElement[]) => { document.body.replaceChildren(...nodes); return document.body; };
const manifest = (episodes: string[] = []) => ({ bg: [], sd: [], episodes });
const leo = MAINS.find(m => m.unit === 'light_sound')!;
const vs = MAINS.find(m => m.unit === 'piapro')!;

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '#library'); });
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

test('目錄：六段主線，五團在前、VS 最後；不混進活動列表，名稱用團名', () => {
  expect(MAINS.map(m => m.unit)).toEqual(['light_sound', 'idol', 'street', 'theme_park', 'school_refusal', 'piapro']);
  expect(MAINS.reduce((n, m) => n + m.eps.length, 0)).toBe(125);
  expect(EVENTS.some(e => isMain(e))).toBe(false);
  expect(leo.name).toBe('Leo/need');
  expect(eventById.get(leo.id)).toBe(leo);
  expect([eventLabel(leo), eventShort(leo), eventShort(vs)]).toEqual(['主線劇情', 'L/n 主線', 'VS 主線']);
});

test('話名：活動是「第 N 話」，主線用章名，VS 帶上所在的團；序幕不重複', () => {
  const ev = EVENTS[0];
  expect(epName(ev, ev.eps[0])).toBe(`第 ${ev.eps[0][0]} 話`);
  expect(epName(leo, leo.eps[0])).toBe('序幕');
  expect(epHeading(leo, leo.eps[0])).toBe('序幕');
  expect(epName(leo, leo.eps[3])).toBe('第 3 章');
  expect(epHeading(leo, leo.eps[3])).toBe(`第 3 章 ${leo.eps[3][1]}`);
  const mmj = vs.eps.find(x => x[2] === 'vsmmj_01_02')!;
  expect(vsWorld(mmj[2])).toBe('idol');
  expect(epName(vs, mmj)).toBe('MMJ 第 2 章');
  expect(vsWorld('event_173_01')).toBeNull();
});

test('首頁分頁：活動、主線、收藏是三個連結，目前的那個標 aria-current', () => {
  const lib = mount(viewLibrary(manifest(), EMPTY_QUERY));
  const tabs = [...lib.querySelectorAll('.tabs a.tab')].map(a => [a.getAttribute('href'), a.textContent, a.getAttribute('aria-current')]);
  expect(tabs).toEqual([['#library', '活動', 'page'], ['#main', '主線', null], ['#fav', '收藏', null]]);
  const main = mount(viewMains(manifest([leo.eps[0][2]])));
  expect(main.querySelector('.tabs a[aria-current="page"]')!.getAttribute('href')).toBe('#main');
  expect(main.querySelector('.search')).toBeNull();
  expect(main.querySelector('.chips')).toBeNull();
  // Readable chapters first (not pinned like events); the rest say 「尚未提供」 in their own card.
  const rows = [...main.querySelectorAll('a.ev')];
  expect(rows.map(a => a.getAttribute('href'))[0]).toBe(`#event-${leo.id}`);
  expect(rows.length).toBe(6);
  expect([...main.querySelectorAll('a.ev.na .na-tag')].length).toBe(5);
  expect(main.querySelector('.lib-later')).toBeNull();
  expect(rows[0].querySelector('.nm')!.textContent).toBe('Leo/need');
  expect(rows[0].querySelector('.meta')!.textContent).toBe('21 話');
  expect(main.textContent).not.toMatch(/#9\d{3}/);
});

test('章節頁：章號欄是「序」和數字，沒有日期、上一期下一期；返回連到主線分頁', () => {
  const root = mount(viewEvent(leo.id, manifest([leo.eps[0][2], leo.eps[1][2]])));
  expect(root.querySelector('.evtitle')!.textContent).toBe('Leo/need');
  expect(root.querySelector('.evunit')!.textContent).toBe('主線劇情');
  expect([...root.querySelectorAll('.ep .no')].slice(0, 3).map(x => x.textContent)).toEqual(['序', '1', '2']);
  expect(root.querySelector(`a.ep[href="#read-${leo.id}-1"]`)).not.toBeNull();
  expect(root.querySelectorAll('a.ep').length).toBe(2);
  expect(root.querySelector('.evstatus')!.textContent).toBe('可讀 2/21 話，其餘尚未提供。');
  expect(root.querySelector('.evnav')).toBeNull();
  expect(root.textContent).not.toMatch(/\d{4}-\d\d-\d\d 開始|第 9\d{3} 期/);
  expect(root.querySelector('a.back-link')!.getAttribute('href')).toBe('#main');
  expect(root.querySelector('.cast')!.textContent).toContain('一歌');
});

test('VS 章節頁依各團的世界分五段，每段 4 話', () => {
  const root = mount(viewEvent(vs.id, manifest()));
  expect([...root.querySelectorAll('.eps-group')].map(x => x.textContent)).toEqual(
    ['Leo/need', 'MORE MORE JUMP！', 'Vivid BAD SQUAD', 'Wonderlands×Showtime', '25時、ナイトコードで。']);
  expect([...root.querySelectorAll('ol.eps')].map(o => o.children.length)).toEqual([4, 4, 4, 4, 4]);
  expect([...root.querySelectorAll('.ep .no')].slice(0, 5).map(x => x.textContent)).toEqual(['1', '2', '3', '4', '1']);
});

test('閱讀頁與最近閱讀用章名：「L/n 主線 第 1 章」，頁尾回到主線的話數列表', async () => {
  const sid = leo.eps[1][2];
  const ep = { ...syntheticEpisode(), sid };
  vi.stubGlobal('fetch', vi.fn(async (u: string) => u === '/manifest.json' ? Response.json(manifest([sid, leo.eps[2][2]]))
    : u === `/episodes/${sid}.json` ? Response.json(ep) : new Response('', { status: 404 })));
  history.replaceState(null, '', `#read-${leo.id}-2`);
  const app = document.createElement('div');
  await startApp(app);
  expect(document.title).toBe(`L/n 主線 第 1 章 ${leo.eps[1][1]}｜SEKAI 劇情閱讀器`);
  expect(app.querySelector('.end-mark')!.textContent).toBe('第 1 章 完');
  expect(app.querySelector('.end-next small')!.textContent).toBe('下一話 · 第 2 章');
  expect(app.querySelector('.end-back')!.textContent).toBe('回到主線的話數列表');
  expect(app.querySelector('.drawer-head span')!.textContent).toBe('主線劇情 · Leo/need');
  pushRecent({ sid, id: leo.id, no: 2, title: leo.eps[1][1] });
  mount(siteHeader({ title: 'x' }));
  expect(document.querySelector(`.drawer a[href="#read-${leo.id}-2"]`)!.textContent).toBe('最近閱讀L/n 主線 第 1 章');
});

test('主線分頁有自己的網址；沒有提供的話顯示章名', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) => u === '/manifest.json' ? Response.json(manifest(['event_173_01'])) : new Response('', { status: 404 })));
  history.replaceState(null, '', '#main');
  const app = document.createElement('div');
  await startApp(app);
  expect(document.title).toBe('主線劇情｜SEKAI 劇情閱讀器');
  expect(app.querySelector('.tabs a[aria-current="page"]')!.getAttribute('href')).toBe('#main');
  history.replaceState(null, '', `#read-${leo.id}-1`);
  dispatchEvent(new HashChangeEvent('hashchange'));
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  expect(app.querySelector('.empty')!.textContent).toBe('序幕尚未提供。');
  expect(app.querySelector('.missing-actions .btn')!.textContent).toBe('回到主線的話數列表');
});

test('主線橫幅與大綱：列表縮圖用該段橫幅；團的章節頁標題下是橫幅圖與官方大綱（不當淡化背景）', () => {
  const m = { ...manifest([leo.eps[0][2]]), banners: ['main_lightsound', 'main_idol_piapro'] };
  const list = mount(viewMains(m));
  expect(list.querySelector(`a.ev[href="#event-${leo.id}"] .thumb img`)!.getAttribute('src')).toBe('/banner/s/main_lightsound.webp');
  const root = mount(viewEvent(leo.id, m));
  const head = root.querySelector('.evhead') as HTMLElement;
  expect(head.classList.contains('has-banner')).toBe(false);
  expect(head.nextElementSibling!.matches('img.group-banner[src="/banner/main_lightsound.webp"]')).toBe(true);
  expect(root.querySelector('.group-banner + .outline')!.textContent).toBe(leo.groups![0].outline);
  expect(leo.groups![0].outline).toContain('星乃一歌');
  // Without a deployed banner the outline still shows.
  expect(mount(viewEvent(leo.id, manifest())).querySelector('.evhead + .outline')!.textContent).toBe(leo.groups![0].outline);
});

test('VS 章節頁：每個世界一段，各有自己的橫幅（有部署才顯示）與大綱', () => {
  const root = mount(viewEvent(vs.id, { ...manifest(), banners: ['main_idol_piapro'] }));
  expect(root.querySelector('.evhead .outline')).toBeNull();
  expect([...root.querySelectorAll('img.group-banner')].map(i => i.getAttribute('src'))).toEqual(['/banner/main_idol_piapro.webp']);
  const outlines = [...root.querySelectorAll('.eps-group + .outline, .group-banner + .outline')].map(p => p.textContent);
  expect(outlines).toEqual(vs.groups!.map(g => g.outline));
  expect(outlines[0]).toContain('教室的「世界」');
});
