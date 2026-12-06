import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { h } from '../src/render/dom';
import { startApp } from '../src/app/router';
import { keepsPosition, pushRecent, recentList, type RecentItem } from '../src/app/recent';
import { favIds, isFav, toggleFav } from '../src/app/favs';
import { viewFavs, viewLibrary } from '../src/app/views/library';
import { prefs } from '../src/app/storage';
import { navLink, siteHeader, viewMissing } from '../src/app/views/common';
import { applyTheme, resetThemeChoice } from '../src/app/theme';
import { isLite, onLite, resetLiteChoice } from '../src/app/lite';
import { resetTextSizeChoice, textSize } from '../src/app/textsize';

const mount = (nodes: HTMLElement[]) => { document.body.replaceChildren(...nodes); return document.body; };
const drawer = () => document.querySelector('.drawer') as HTMLElement;
const open = () => (document.querySelector('.menu') as HTMLElement).click();

beforeEach(() => { localStorage.clear(); resetThemeChoice(); resetLiteChoice(); resetTextSizeChoice(); document.body.className = ''; history.replaceState(null, '', '/'); });
afterEach(() => vi.unstubAllGlobals());

// Episodes of four different events (ids from the committed index).
const R = {
  a1: { sid: 'event_173_01', id: 173, no: 1, title: 't' }, a2: { sid: 'event_173_02', id: 173, no: 2, title: 't' },
  b1: { sid: 'event_172_01', id: 172, no: 1, title: 't' }, b2: { sid: 'event_172_02', id: 172, no: 2, title: 't' },
  c1: { sid: 'wl_band_02_01', id: 171, no: 1, title: 't' }, d1: { sid: 'wl_night_02_01', id: 170, no: 1, title: 't' },
};
test('最近閱讀：三期、一期一筆，同一期讀下一話時換成新的那一話並移到最上面；索引沒有的話不列出', () => {
  for (const r of [R.a1, R.a2, R.b1]) pushRecent(r);
  expect(recentList().map(r => r.sid)).toEqual(['event_172_01', 'event_173_02']);
  pushRecent(R.c1); pushRecent(R.b2);
  expect(recentList().map(r => r.sid)).toEqual(['event_172_02', 'wl_band_02_01', 'event_173_02']);
  pushRecent(R.d1);
  expect(prefs.get('recent', [] as RecentItem[]).map(r => r.sid)).toEqual(['wl_night_02_01', 'event_172_02', 'wl_band_02_01']);
  pushRecent({ sid: 'event_1_09', id: 1, no: 9, title: 'gone' });
  expect(recentList().map(r => r.sid)).toEqual(['wl_night_02_01', 'event_172_02']);
});
test('續讀位置只留給最近閱讀裡的三話：同一期較早的話與被擠出的期，位置一起刪掉', () => {
  // As in the app: an episode is pushed when opened, then scrolling writes its position.
  const read = (sid: string, id: number, no: number) => { pushRecent({ sid, id, no, title: 't' }); prefs.set(`pos:${sid}`, 0.5); };
  for (let n = 1; n <= 8; n++) read(`event_173_0${n}`, 173, n);
  prefs.set('pos:event_99_01', 0.3); // left over from before the cap
  for (const n of [1, 2, 3]) read(`event_172_0${n}`, 172, n);
  read('wl_band_02_01', 171, 1);
  let kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(k => k.startsWith('sekai-reader:pos:')).sort();
  expect(kept).toEqual(['sekai-reader:pos:event_172_03', 'sekai-reader:pos:event_173_08', 'sekai-reader:pos:wl_band_02_01']);
  read('wl_night_02_01', 170, 1);
  kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(k => k.startsWith('sekai-reader:pos:')).sort();
  expect(kept).toEqual(['sekai-reader:pos:event_172_03', 'sekai-reader:pos:wl_band_02_01', 'sekai-reader:pos:wl_night_02_01']);
  expect(localStorage.getItem('sekai-reader:recent')).not.toBeNull();
});
test('recentList 容忍壞掉的儲存值', () => {
  localStorage.setItem('sekai-reader:recent', '{"x":1}');
  expect(recentList()).toEqual([]);
  pushRecent({ sid: 'event_173_01', id: 173, no: 1, title: 'a' });
  expect(recentList().length).toBe(1);
});
test('側邊欄：最近閱讀一組只有一個連結、用「繪名5箱 第 N 話」不用標題，無紀錄時只有小標題、沒有清空；沒有團體捷徑', () => {
  mount(siteHeader({ title: 'x' }));
  expect(drawer().querySelector('.drawer-label > span')!.textContent).toBe('最近閱讀');
  expect(drawer().querySelector('a[href^="#read-"], .drawer-clear')).toBeNull();
  expect(drawer().textContent).not.toContain('團體');
  expect(drawer().querySelector('a[href^="#library?unit="]')).toBeNull();
  pushRecent({ sid: 'event_173_01', id: 173, no: 1, title: '令人開心的消息' });
  prefs.set('pos:event_173_01', 0.4);
  mount(siteHeader({ title: 'x' }));
  open();
  expect(drawer().hidden).toBe(false);
  const a = drawer().querySelector('a[href="#read-173-1"]')!;
  expect(drawer().querySelector('.drawer-label > span')!.textContent).toBe('最近閱讀');
  expect(drawer().querySelectorAll('a[href^="#read-"]').length).toBe(1);
  expect(drawer().textContent).not.toContain('繼續閱讀');
  expect(a.textContent).toContain(`${eventShort(EVENTS.find(e => e.id === 173)!)} 第 1 話`);
  expect(a.textContent).toMatch(/\d箱 第 1 話/);
  expect(a.textContent).not.toContain('令人開心的消息');
  expect(a.textContent).not.toContain('第 173 期');
  expect(a.textContent).not.toMatch(/%|讀完|讀到/); // no progress figures anywhere (owner, 2026-11-07)
  a.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(drawer().hidden).toBe(true);
});
test('側邊欄：首頁與本頁導覽 → 最近閱讀 → 設定 → 外部連結，每組一條分隔線加小標題；閱讀頁不列正在讀的那一期', () => {
  pushRecent({ sid: 'event_173_01', id: 173, no: 1, title: 'a' });
  mount(siteHeader({ title: 'x', items: [navLink('#event-173', '這期的話數列表')], settings: [document.createElement('button')] }));
  const kids = [...drawer().children];
  const at = (sel: string) => kids.findIndex(k => k.matches(sel) || !!k.querySelector(sel));
  expect(drawer().querySelector('a[href="#library"]')!.textContent).toBe('首頁');
  expect(drawer().textContent).not.toContain('活動目錄');
  const seps = kids.map((k, i) => (k.matches('hr.drawer-sep') ? i : -1)).filter(i => i >= 0);
  const labels = () => [...drawer().querySelectorAll('.drawer-label > span:first-child')].map(l => l.textContent);
  expect(labels()).toEqual(['最近閱讀', '設定', '外部連結']);
  // Every title sits right after its rule.
  expect(seps.map(i => kids[i + 1].firstElementChild!.textContent)).toEqual(['最近閱讀', '設定', '外部連結']);
  expect(at('.drawer-head')).toBeLessThan(at('a[href="#library"]'));
  expect(at('a[href="#library"]')).toBeLessThan(at('a[href="#event-173"]'));
  expect(at('a[href="#event-173"]')).toBeLessThan(seps[0]);
  expect(seps[0]).toBeLessThan(at('a[href="#read-173-1"]'));
  expect(at('a[href="#read-173-1"]')).toBeLessThan(seps[1]);
  expect(seps[1]).toBeLessThan(at('[aria-label="深色模式"]'));
  expect(at('[aria-label="效能模式"]')).toBeLessThan(seps[2]);
  expect(seps[2]).toBeLessThan(at('a[href^="https://"]'));
  expect(at('a[href^="https://"]')).toBe(kids.length - 1);
  // The reader lists the others, not the episode on screen; with nothing else read the group is left out.
  pushRecent(R.b1);
  mount(siteHeader({ title: 'x', reading: R.b1 }));
  expect([...drawer().querySelectorAll('a[href^="#read-"]')].map(a => a.getAttribute('href'))).toEqual(['#read-173-1']);
  localStorage.removeItem('sekai-reader:recent');
  pushRecent(R.b1);
  mount(siteHeader({ title: 'x', reading: R.b1 }));
  expect(labels()).toEqual(['最近閱讀', '設定', '外部連結']);
  expect(drawer().querySelector('a[href^="#read-"], .drawer-clear')).toBeNull();
});
test('側邊欄外部連結：榜線工具在每頁都有，開新分頁、不帶來源', () => {
  mount(siteHeader({ title: 'x' }));
  const a = drawer().querySelector('a[href="https://sekai-archive.vercel.app/"]') as HTMLAnchorElement;
  expect(a.textContent).toContain('榜線工具');
  expect(a.target).toBe('_blank');
  expect(a.rel.split(' ').sort()).toEqual(['noopener', 'noreferrer']);
  expect(drawer().textContent).toContain('外部連結');
});

import { EVENTS, eventLabel, eventShort, MAINS, neighbours } from '../src/app/catalog';
import { viewEvent } from '../src/app/views/event';
import { viewReader } from '../src/app/views/reader';
import { syntheticBoard, syntheticEpisode } from './helpers';

test('活動頁：上一期／下一期與話數都是連結，標題區沒有繼續閱讀按鈕；側邊欄不放上一期／下一期', () => {
  prefs.set('pos:event_173_02', 0.4); prefs.set('pos:event_173_01', 0.99);
  const root = mount(viewEvent(173, { bg: [], sd: [], episodes: ['event_173_01', 'event_173_02'] }));
  expect(root.querySelector('.continue')).toBeNull();
  const { prev: p173, next: n173 } = neighbours(173);
  expect(root.querySelector(`.evnav a[href="#event-${p173!.id}"]`)).not.toBeNull();
  expect(root.querySelector(`.evnav a[href="#event-${n173!.id}"]`)).not.toBeNull();
  expect(root.querySelector('a.ep[href="#read-173-1"]')).not.toBeNull();
  expect(root.querySelector('a.ep[href="#read-173-1"] a')).toBeNull();
  expect(root.querySelector('a.ep[href="#read-173-3"]')).toBeNull();
  expect(root.querySelectorAll('.ep').length).toBe(8);
  expect(root.querySelector('.evhead .cast')).not.toBeNull();
  expect(root.querySelector('.evhead')!.textContent).toContain('可讀 2/8');
  expect(root.querySelector('.site-header .page-title')!.textContent).toBe('第 173 期');
  // Title = event name; the meta line is only the start date and the box label (no type, no episode count).
  const e173 = EVENTS.find(e => e.id === 173)!;
  expect(root.querySelector('.evhead h1')!.textContent).toBe(e173.name);
  expect([...root.querySelectorAll('.evmeta span')].map(x => x.textContent)).toEqual([`${e173.date} 開始`, eventLabel(e173)]);
  expect(root.querySelector('.evhead')!.textContent).toContain('其餘尚未提供');
  expect(root.querySelector('.eps')!.textContent).not.toContain('尚未提供'); // said once in the head, not per row
  expect(root.querySelector('.eps')!.textContent).not.toMatch(/%|讀完|讀到|開始閱讀/);
  expect(root.querySelector('.eps .bar')).toBeNull();
  expect(eventLabel(p173!)).toMatch(/^.+\d+箱$/); // previous Leo/need box, not the previous event id
  // Not in the drawer (owner, 2026-12-06): only the links at the foot of the page.
  expect(drawer().querySelector('a[href^="#event-"]')).toBeNull();
  expect(drawer().textContent).not.toMatch(/上一期|下一期/);
  expect(root.querySelector(`.evnav a[href="#event-${p173!.id}"]`)!.textContent).not.toContain(p173!.name);
  expect(root.querySelector(`.evnav a[href="#event-${p173!.id}"]`)!.textContent).toContain(eventLabel(p173!));
});
test('活動頁：上一期／下一期列永遠兩格，缺的一邊留空', () => {
  const root = mount(viewEvent(2, { bg: [], sd: [], episodes: [] }));
  const cells = root.querySelector('.evnav')!.children;
  expect(cells.length).toBe(2);
  expect(cells[0].matches('.evnav-empty')).toBe(true);
  expect(cells[1].getAttribute('href')).toBe('#event-14');
  expect(root.querySelector('.evhead')!.textContent).toContain('這期的漫畫尚未提供');
});
test('活動頁：混活的資訊列顯示「混活」', () => {
  const mixed = EVENTS.find(e => e.unit === 'none' && e.type !== 'world_bloom')!;
  const root = mount(viewEvent(mixed.id, { bg: [], sd: [], episodes: [] }));
  expect(root.querySelector('.evmeta')!.textContent).toContain('混活');
});
test('閱讀頁：側邊欄沒有上一話／下一話；結尾區塊是下一話的整條連結與回話數列表', () => {
  const ep = syntheticEpisode();
  const ctx = { title: '第 4 話 天秤', sub: '測試活動', back: '#event-1', manifest: { bg: [], sd: [], episodes: [ep.sid] } };
  mount(viewReader(ep, syntheticBoard(), { ...ctx, prev: { no: 3, title: 'p', href: '#read-1-3' }, next: { no: 5, title: '為了不要後悔', href: '#read-1-5' } }));
  expect(drawer().textContent).not.toMatch(/上一話|下一話/);
  expect(drawer().querySelector('a[href="#event-1"]')!.textContent).toContain('這期的話數列表');
  const next = document.querySelector('.end a.end-next[href="#read-1-5"]')!;
  expect(next.textContent).toContain('下一話');
  expect(next.textContent).toContain('第 5 話');
  expect(next.textContent).toContain('為了不要後悔');
  expect(document.querySelector('.end .end-mark')!.textContent).toContain('第 4 話 完');
  expect(document.querySelector('.end a.end-back[href="#event-1"]')).not.toBeNull();
  mount(viewReader(ep, syntheticBoard(), { ...ctx, next: { no: 5, title: '為了不要後悔', href: null } }));
  expect(document.querySelector('.end a.end-next')).toBeNull();
  expect(document.querySelector('.end .end-next.na')!.textContent).toContain('尚未提供');
  mount(viewReader(ep, syntheticBoard(), { ...ctx, next: null }));
  expect(document.querySelector('.end')!.textContent).toContain('這期活動讀完了');
  expect(document.querySelector('.end a.end-back[href="#event-1"]')).not.toBeNull();
});

test('閱讀頁上方沒有「AI 導演分鏡／N 格」', () => {
  const ep = syntheticEpisode();
  mount(viewReader(ep, syntheticBoard(), { title: 't', sub: 's', back: '#event-1', manifest: { bg: [], sd: [], episodes: [ep.sid] }, next: null }));
  expect(document.querySelector('.comic .credit')).toBeNull();
  expect(document.body.textContent).not.toMatch(/導演分鏡|\d+ 格/);
});

test('深色模式：每頁側邊欄都有開關（閱讀頁在黑白下面），切換寫入偏好並套到 html', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  mount(siteHeader({ title: 'x' }));
  const dark = () => drawer().querySelector('button[aria-label="深色模式"]') as HTMLButtonElement;
  expect(dark().getAttribute('aria-pressed')).toBe('false');
  dark().click();
  expect(prefs.get('dark', false)).toBe(true);
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(dark().getAttribute('aria-pressed')).toBe('true');
  dark().click();
  expect(document.documentElement.dataset.theme).toBe('light');
  const ep = syntheticEpisode();
  mount(viewReader(ep, syntheticBoard(), { title: 't', sub: 's', back: '#event-1', manifest: { bg: [], sd: [], episodes: [ep.sid] }, next: null }));
  const labels = [...drawer().querySelectorAll('button.toggle')].map(b => b.getAttribute('aria-label'));
  expect(labels).toEqual(['黑白', '深色模式', '效能模式']);
});

test('深色模式：沒設定時跟系統，設定過就以設定為準', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  applyTheme();
  expect(document.documentElement.dataset.theme).toBe('dark');
  prefs.set('dark', false);
  applyTheme();
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('被取代的閱讀頁載入不寫入最近閱讀', async () => {
  const pending = new Map<string, (r: Response) => void>();
  vi.stubGlobal('fetch', vi.fn((u: string) => u === '/manifest.json'
    ? Promise.resolve(Response.json({ bg: [], sd: [], episodes: ['event_173_01'] }))
    : new Promise<Response>(r => { pending.set(u, r); })));
  history.replaceState(null, '', '#read-173-1');
  const app = document.createElement('div');
  const started = startApp(app);
  await new Promise(r => setTimeout(r, 0));
  history.replaceState(null, '', '#library');
  dispatchEvent(new HashChangeEvent('hashchange'));
  pending.get('/episodes/event_173_01.json')!(Response.json(syntheticEpisode()));
  pending.get('/storyboards/event_173_01.json')!(new Response('', { status: 404 }));
  await started;
  await new Promise(r => setTimeout(r, 0));
  expect(recentList()).toEqual([]);
  expect(app.querySelector('.list')).not.toBeNull();
});

test('活動頁：有橫幅時標題區以它為背景，沒有就維持原樣', () => {
  const e = EVENTS.find(x => x.id === 173)!;
  let root = mount(viewEvent(173, { bg: [], sd: [], episodes: [], banners: [e.bundle] }));
  const head = root.querySelector('.evhead') as HTMLElement;
  expect(head.classList.contains('has-banner')).toBe(true);
  expect(head.getAttribute('style')).toContain(`/banner/${e.bundle}.webp`);
  root = mount(viewEvent(173, { bg: [], sd: [], episodes: [] }));
  expect(root.querySelector('.evhead')!.classList.contains('has-banner')).toBe(false);
  expect(root.querySelector('.evhead')!.getAttribute('style')).not.toContain('/banner/');
});

test('深色模式：index.html 的預先套用腳本與 theme.ts 在各種儲存狀態下結論一致', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync('index.html', 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  const cases: [string | null, boolean][] = [
    [null, false], [null, true], ['true', false], ['false', true], ['null', true], ['"dark"', false], ['{bad', true], ['1', true],
  ];
  for (const [stored, system] of cases) {
    localStorage.clear();
    if (stored !== null) localStorage.setItem('sekai-reader:dark', stored);
    vi.stubGlobal('matchMedia', () => ({ matches: system }));
    delete document.documentElement.dataset.theme;
    new Function(script)();
    const early = document.documentElement.dataset.theme;
    applyTheme();
    expect([stored, system, early]).toEqual([stored, system, document.documentElement.dataset.theme]);
  }
  vi.stubGlobal('matchMedia', undefined);
  localStorage.clear();
  new Function(script)();
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('深色模式：儲存被封鎖時開關仍然有效，狀態與畫面一致', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  mount(siteHeader({ title: 'x' }));
  const btn = drawer().querySelector('button[aria-label="深色模式"]') as HTMLButtonElement;
  btn.click();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(btn.getAttribute('aria-pressed')).toBe('true');
  btn.click();
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(btn.getAttribute('aria-pressed')).toBe('false');
  setItem.mockRestore();
});

test('最近閱讀：舊版留下的清單（同一期好幾筆、夾著已下架的話）每期只取最新的一筆，下次開話時整理好位置', () => {
  const valid = [1, 2, 3, 4, 5, 6].map(n => `event_173_0${n}`);
  const legacy = ['event_1_09', valid[0], 'event_2_09', valid[1], 'event_3_09', valid[2], valid[3], valid[4], valid[5], 'event_4_09']
    .map(sid => ({ sid, id: Number(sid.split('_')[1]), no: Number(sid.split('_')[2]), title: 't' }));
  localStorage.setItem('sekai-reader:recent', JSON.stringify(legacy));
  for (const sid of valid) prefs.set(`pos:${sid}`, 0.5);
  expect(recentList().map(r => r.sid)).toEqual([valid[0]]);
  pushRecent({ sid: 'event_172_01', id: 172, no: 1, title: 'n' });
  prefs.set('pos:event_172_01', 0.3);
  expect(recentList().map(r => r.sid)).toEqual(['event_172_01', valid[0]]);
  expect(prefs.keys().filter(k => k.startsWith('pos:')).sort()).toEqual(['pos:event_172_01', `pos:${valid[0]}`]);
});

test('最近閱讀：清單寫入失敗時不刪任何續讀位置（舊清單與新清單一樣長也一樣）', () => {
  const old = [1, 2, 3, 4, 5].map(n => ({ sid: `event_173_0${n}`, id: 173, no: n, title: 't' }));
  localStorage.setItem('sekai-reader:recent', JSON.stringify(old));
  for (const r of old) prefs.set(`pos:${r.sid}`, 0.5);
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  pushRecent({ sid: 'event_172_01', id: 172, no: 1, title: 'n' });
  setItem.mockRestore();
  for (const r of old) expect(prefs.get(`pos:${r.sid}`, 0)).toBe(0.5);
});

test('最近閱讀：清理途中另一個分頁寫入新清單，新清單裡的續讀位置不被刪', () => {
  pushRecent({ sid: 'event_173_01', id: 173, no: 1, title: 't' });
  prefs.set('pos:event_172_02', 0.4); // belongs to a list another tab is about to write
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  const keys = vi.spyOn(prefs, 'keys').mockImplementation(() => {
    localStorage.setItem('sekai-reader:recent', JSON.stringify([{ sid: 'event_172_02', id: 172, no: 2, title: 'b' }]));
    return ['pos:event_172_02'];
  });
  pushRecent({ sid: 'event_173_02', id: 173, no: 2, title: 't' });
  keys.mockRestore(); remove.mockRestore();
  expect(prefs.get('pos:event_172_02', 0)).toBe(0.4);
});

test('活動頁的上一期／下一期讀不到時標「尚未提供」', () => {
  const { prev, next } = neighbours(173);
  const m = { bg: [], sd: [], episodes: [prev!.eps[0][2]] };
  const root = mount(viewEvent(173, m));
  expect(root.querySelector('.evnav .prev')!.textContent).not.toContain('尚未提供');
  const nx = root.querySelector('.evnav .next')!;
  expect(nx.classList.contains('na')).toBe(true);
  expect(nx.textContent).toContain(`下一期 #${next!.id} · 尚未提供`);
});

test('找不到／尚未提供的頁面有可點的出口', () => {
  let root = mount(viewMissing('第 1 話「x」尚未提供。', '#event-1'));
  expect([...root.querySelectorAll('.missing-actions a')].map(a => a.getAttribute('href'))).toEqual(['#event-1', '#library']);
  root = mount(viewMissing('找不到這個頁面。'));
  expect([...root.querySelectorAll('.missing-actions a')].map(a => a.getAttribute('href'))).toEqual(['#library']);
});
test('活動頁的「← 活動目錄」：從目錄進來就退回上一頁（保留篩選與位置），否則開目錄', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) =>
    u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: [] }) : new Response('', { status: 404 })));
  const back = vi.spyOn(history, 'back').mockImplementation(() => {});
  // The event page waits for its outline chunk (a lazy import), which one macrotask does not always cover:
  // wait until the new page is the one shown.
  const go = async (hash: string) => {
    const before = document.title;
    history.pushState(null, '', hash);
    dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect(document.title).not.toBe(before));
  };
  // Returns whether the app prevented the link; then always prevents it so jsdom does not run the real
  // fragment navigation in a later task (it would land in the next test).
  const clickBack = (init: MouseEventInit = {}) => {
    let prevented = false;
    const seen = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault(); };
    app.addEventListener('click', seen);
    app.querySelector('a.back-link')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
    app.removeEventListener('click', seen);
    return prevented;
  };
  history.replaceState(null, '', '#library?unit=idol');
  const app = document.createElement('div');
  await startApp(app);
  await go('#event-173');
  expect(app.querySelector('a.back-link')!.getAttribute('href')).toBe('#library');
  expect(clickBack()).toBe(true);
  expect(back).toHaveBeenCalledTimes(1);
  // Ctrl/Cmd-click keeps the real link (new tab) instead of stepping back.
  expect(clickBack({ ctrlKey: true })).toBe(false);
  await go('#event-162');
  expect(clickBack()).toBe(false);
  expect(back).toHaveBeenCalledTimes(1);
  back.mockRestore();
});
test('目錄 → A → B 再按上一頁回到 A，A 的「← 活動目錄」仍退回目錄', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) =>
    u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: [] }) : new Response('', { status: 404 })));
  const back = vi.spyOn(history, 'back').mockImplementation(() => {});
  const settle = () => new Promise(r => setTimeout(r, 0));
  history.replaceState(null, '', '#library?unit=idol');
  const app = document.createElement('div');
  await startApp(app);
  history.pushState(null, '', '#event-173'); dispatchEvent(new HashChangeEvent('hashchange')); await settle();
  const stateA = history.state;
  history.pushState(null, '', '#event-162'); dispatchEvent(new HashChangeEvent('hashchange')); await settle();
  // Browser Back to A: jsdom cannot traverse, so restore A's entry the way the browser would.
  history.replaceState(stateA, '', '#event-173'); dispatchEvent(new HashChangeEvent('hashchange')); await settle();
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
  app.querySelector('a.back-link')!.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(back).toHaveBeenCalledTimes(1);
  back.mockRestore();
});

test('分頁標題跟著頁面：目錄只有站名，活動與話數帶「繪名5箱」式簡稱', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) =>
    u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: [] }) : new Response('', { status: 404 })));
  const go = async (hash: string) => { history.pushState(null, '', hash); dispatchEvent(new HashChangeEvent('hashchange')); await new Promise(r => setTimeout(r, 0)); };
  history.replaceState(null, '', '#library');
  await startApp(document.createElement('div'));
  expect(document.title).toBe('SEKAI 劇情閱讀器');
  const e = EVENTS.find(x => x.id === 173)!;
  await go('#event-173');
  expect(document.title).toBe(`${eventShort(e)} ${e.name}｜SEKAI 劇情閱讀器`);
  await go('#read-173-2');
  expect(document.title).toBe(`${eventShort(e)} 第 2 話 ${e.eps[1][1]}｜SEKAI 劇情閱讀器`);
  await go('#nope');
  expect(document.title).toBe('找不到這個頁面｜SEKAI 劇情閱讀器');
});

test('效能模式：每頁側邊欄都有開關（深色模式下面），切換寫入偏好並通知頁面；離開頁面後不再通知', () => {
  mount(siteHeader({ title: 'x' }));
  const lite = () => drawer().querySelector('button[aria-label="效能模式"]') as HTMLButtonElement;
  expect(lite().getAttribute('aria-pressed')).toBe('false');
  expect(lite().previousElementSibling!.getAttribute('aria-label')).toBe('深色模式');
  const seen: boolean[] = [];
  const ctrl = new AbortController();
  onLite(v => seen.push(v), ctrl.signal);
  lite().click();
  expect(prefs.get('lite', false)).toBe(true);
  expect(isLite()).toBe(true);
  expect(lite().getAttribute('aria-pressed')).toBe('true');
  ctrl.abort();
  lite().click();
  expect(isLite()).toBe(false);
  expect(seen).toEqual([true]);
});

import outlines from '../data/tc-event-outlines.json';
import { eventOutline } from '../src/app/outlines';

test('活動頁：官方簡介放在標題區正下方、話數列表上方（打開活動頁才載入）；主線頁不用這份', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ bg: [], sd: [], episodes: [] }))));
  const ev = EVENTS.find(e => (outlines as Record<string, string>)[String(e.id)])!;
  history.replaceState(null, '', `#event-${ev.id}`);
  const app = document.createElement('div');
  await startApp(app);
  const p = app.querySelector('.evhead + .outline')!;
  expect(p.textContent).toBe((outlines as Record<string, string>)[String(ev.id)]);
  expect(p.nextElementSibling!.classList.contains('eps')).toBe(true);
  expect(await eventOutline(-1)).toBe('');
});

test('活動頁：沒有簡介時不留空段落', () => {
  const e = EVENTS[0];
  expect(document.body.appendChild(h('div', {}, viewEvent(e.id, { bg: [], sd: [], episodes: [] }))).querySelector('.outline')).toBeNull();
});

test('字級：閱讀頁側邊欄在黑白下面有「小｜中｜大」，預設中 14px；切換寫入偏好、套到漫畫字級；壞掉的舊值當中', () => {
  prefs.set('textsize', 7 as unknown as string);
  expect(textSize()).toBe('m');
  const ep = syntheticEpisode();
  mount(viewReader(ep, syntheticBoard(), { title: 't', sub: 's', back: '#event-1', manifest: { bg: [], sd: [], episodes: [ep.sid] }, next: null }));
  const size = () => document.documentElement.style.getPropertyValue('--reader-size');
  expect(size()).toBe('14px');
  const seg = drawer().querySelector('[role="group"][aria-label="漫畫字級"]')!;
  expect(seg.previousElementSibling!.getAttribute('aria-label')).toBe('黑白');
  const btns = [...seg.querySelectorAll<HTMLButtonElement>('.seg-btn')];
  expect(btns.map(b => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['小', 'false'], ['中', 'true'], ['大', 'false']]);
  btns[2].click();
  expect(size()).toBe('16px');
  expect(prefs.get('textsize', '')).toBe('l');
  expect(btns.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  btns[0].click();
  expect(size()).toBe('13px');
});

test('收藏：活動頁與主線章節頁的按鈕切換並記住；壞掉的儲存值當作沒有收藏', () => {
  const m = { bg: [], sd: [], episodes: [] };
  const root = mount(viewEvent(173, m));
  const btn = root.querySelector('.backrow .fav-btn') as HTMLButtonElement;
  expect(root.querySelector('.evhead .fav-btn')).toBeNull(); // outside the banner (owner, 2026-12-07)
  expect(btn.previousElementSibling!.matches('a.back-link')).toBe(true);
  expect([btn.textContent, btn.getAttribute('aria-pressed')]).toEqual(['☆ 收藏', 'false']);
  btn.click();
  expect([btn.textContent, btn.getAttribute('aria-pressed')]).toEqual(['★ 已收藏', 'true']);
  expect(prefs.get('fav', [])).toEqual([173]);
  expect((mount(viewEvent(173, m)).querySelector('.fav-btn') as HTMLElement).getAttribute('aria-pressed')).toBe('true');
  const main = MAINS[0];
  (mount(viewEvent(main.id, m)).querySelector('.backrow .fav-btn') as HTMLElement).click();
  expect(favIds()).toEqual([main.id, 173]);
  (mount(viewEvent(173, m)).querySelector('.fav-btn') as HTMLElement).click();
  expect(isFav(173)).toBe(false);
  localStorage.setItem('sekai-reader:fav', '{"x":1}');
  expect(favIds()).toEqual([]);
  localStorage.setItem('sekai-reader:fav', JSON.stringify([173, 173, 'x', 1.5, 999999]));
  expect(favIds()).toEqual([173]);
  expect(toggleFav(172)).toBe(true);
});

test('收藏分頁：列出收藏的活動（新的在前）與主線章節，沒有收藏時說明怎麼加；目錄列不標收藏', () => {
  const m = { bg: [], sd: [], episodes: [] };
  let root = mount(viewFavs(m));
  expect(root.querySelector('.tabs a[aria-current="page"]')!.getAttribute('href')).toBe('#fav');
  expect(root.querySelector('.list .fav-hint')!.textContent).toBe('在活動頁橫幅上方按「☆ 收藏」，就會出現在這裡。');
  for (const id of [MAINS[0].id, 172, 173]) toggleFav(id);
  root = mount(viewFavs(m));
  expect([...root.querySelectorAll('.list a.ev')].map(a => a.getAttribute('href'))).toEqual(['#event-173', '#event-172', `#event-${MAINS[0].id}`]);
  expect(root.querySelector('.lib-sub')!.textContent).toContain('3 個');
  root = mount(viewLibrary(m));
  expect(root.querySelector('.fav-mark')).toBeNull(); // no mark in the lists (owner, 2026-12-07)
  expect(root.querySelector('a.ev[href="#event-173"] .num')!.textContent).toBe('#173');
});

test('從收藏分頁開的活動頁，返回連結是「← 收藏」並回到上一頁', () => {
  const m = { bg: [], sd: [], episodes: [] };
  history.replaceState({ from: 'fav' }, '', '#event-173');
  const a = mount(viewEvent(173, m)).querySelector('a.back-link') as HTMLAnchorElement;
  expect([a.textContent, a.getAttribute('href')]).toEqual(['← 收藏', '#fav']);
  const back = vi.spyOn(history, 'back').mockImplementation(() => {});
  a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(back).toHaveBeenCalledTimes(1);
  back.mockRestore();
  history.replaceState({ from: 'library' }, '', '#event-173');
  expect(mount(viewEvent(173, m)).querySelector('a.back-link')!.textContent).toBe('← 活動目錄');
});

test('收藏分頁維持目錄順序：尚未提供的活動不被排到主線後面', () => {
  const main = MAINS[0];
  for (const id of [main.id, 172, 173]) toggleFav(id);
  const m = { bg: [], sd: [], episodes: [main.eps[0][2], EVENTS.find(e => e.id === 172)!.eps[0][2]] };
  const rows = [...mount(viewFavs(m)).querySelectorAll('.list a.ev')];
  expect(rows.map(a => a.getAttribute('href'))).toEqual(['#event-173', '#event-172', `#event-${main.id}`]);
  expect(rows.map(a => a.classList.contains('na'))).toEqual([true, false, false]);
});

test('另一個分頁已經讀到同一期的下一話時，留著沒關的舊閱讀頁捲動不再寫回自己的位置', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) => u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: ['event_173_01'] })
    : u === '/episodes/event_173_01.json' ? Response.json(syntheticEpisode()) : new Response('', { status: 404 })));
  vi.stubGlobal('scrollTo', () => {});
  history.replaceState(null, '', '#read-173-1');
  await startApp(document.createElement('div'));
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
  dispatchEvent(new Event('scroll'));
  expect(localStorage.getItem('sekai-reader:pos:event_173_01')).not.toBeNull();
  pushRecent({ sid: 'event_173_02', id: 173, no: 2, title: 'other tab' });
  expect(keepsPosition('event_173_01')).toBe(false);
  expect(localStorage.getItem('sekai-reader:pos:event_173_01')).toBeNull();
  now.mockReturnValue(Date.now() + 5000);
  dispatchEvent(new Event('scroll'));
  expect(localStorage.getItem('sekai-reader:pos:event_173_01')).toBeNull();
  now.mockRestore();
});

test('收藏不會被其他功能清掉：清理續讀位置不碰它，目錄暫時沒有的活動也留在儲存裡，移除只限續讀位置', () => {
  localStorage.setItem('sekai-reader:fav', JSON.stringify([999999, 173]));
  for (let n = 1; n <= 3; n++) { pushRecent({ sid: `event_173_0${n}`, id: 173, no: n, title: 't' }); prefs.set(`pos:event_173_0${n}`, 0.5); }
  expect(JSON.parse(localStorage.getItem('sekai-reader:fav')!)).toEqual([999999, 173]);
  expect(favIds()).toEqual([173]); // hidden, not dropped
  toggleFav(172);
  expect(JSON.parse(localStorage.getItem('sekai-reader:fav')!)).toEqual([172, 999999, 173]);
  // The storage contract the next releases read: key and plain array of ids.
  expect(Object.keys(localStorage).filter(k => k.includes('fav'))).toEqual(['sekai-reader:fav']);
  expect(() => prefs.remove('fav' as `pos:${string}`)).toThrow();
  expect(localStorage.getItem('sekai-reader:fav')).not.toBeNull();
});

test('閱讀頁的最近閱讀照「開了這一話之後」的清單畫：同一期的舊一話不列，開第四期時被擠掉的那期也不列', async () => {
  const sids = ['event_173_01', 'event_173_02', 'wl_night_02_01'];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: sids })
    : sids.some(s => u === `/episodes/${s}.json`) ? Response.json(syntheticEpisode()) : new Response('', { status: 404 })));
  vi.stubGlobal('scrollTo', () => {});
  for (const r of [R.c1, R.b1, R.a1]) pushRecent(r); // stored: 173-1, 171, 172
  const app = document.createElement('div');
  const links = () => [...app.querySelectorAll('.drawer a[href^="#read-"]')].map(a => a.getAttribute('href'));
  history.replaceState(null, '', '#read-173-2');
  await startApp(app);
  expect(links()).toEqual(['#read-172-1', '#read-171-1']); // not 173-1: this episode replaces it
  history.pushState(null, '', '#read-170-1');
  dispatchEvent(new HashChangeEvent('hashchange'));
  await vi.waitFor(() => expect(app.querySelector('.drawer-head span')!.textContent).toContain('第 170 期'));
  expect(links()).toEqual(['#read-173-2', '#read-172-1']); // 171 is the one pushed out
  expect(recentList().map(r => r.sid)).toEqual(['wl_night_02_01', 'event_173_02', 'event_172_01']);
});

/** Presses 「清空」 and answers the confirm box: 'yes' clears, 'no' / 'esc' / 'outside' cancel. */
function clearVia(answer: 'yes' | 'no' | 'esc' | 'outside' = 'yes'): void {
  (drawer().querySelector('button.drawer-clear') as HTMLButtonElement).click();
  const scrim = document.querySelector('.confirm-scrim') as HTMLElement;
  if (answer === 'esc') scrim.querySelector('.confirm')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  else if (answer === 'outside') scrim.click();
  else ([...scrim.querySelectorAll('button')].find(b => b.textContent === (answer === 'yes' ? '清空' : '取消')) as HTMLButtonElement).click();
}
test('清空先問一次：「清空最近閱讀？」取消／清空，焦點在取消；取消、Esc、點框外都不清，Esc 不關側邊欄', () => {
  pushRecent(R.c1); pushRecent(R.a1);
  mount(siteHeader({ title: 'x' }));
  open();
  (drawer().querySelector('button.drawer-clear') as HTMLButtonElement).click();
  const box = document.querySelector('.confirm-scrim [role="alertdialog"]')!;
  expect(box.textContent).toBe('清空最近閱讀？取消清空');
  expect(document.activeElement!.textContent).toBe('取消');
  (box.querySelector('button') as HTMLButtonElement).click();
  for (const a of ['no', 'esc', 'outside'] as const) {
    clearVia(a);
    expect(document.querySelector('.confirm-scrim')).toBeNull();
    expect(recentList().length).toBe(2);
    expect(drawer().hidden).toBe(false);
  }
  expect(document.activeElement!.classList.contains('drawer-clear')).toBe(true);
});
test('最近閱讀的「清空」：在小標題那一行最右邊，確認後清掉清單與續讀位置，小標題留著、清空消失；收藏不動；閱讀頁留著正在讀的那一話', () => {
  for (const r of [R.c1, R.b1, R.a1]) { pushRecent(r); prefs.set(`pos:${r.sid}`, 0.5); }
  toggleFav(173);
  mount(siteHeader({ title: 'x' }));
  const label = drawer().querySelector('.drawer-label')!;
  const btn = label.querySelector('button.drawer-clear') as HTMLButtonElement;
  expect([label.firstElementChild!.textContent, btn.textContent, label.lastElementChild]).toEqual(['最近閱讀', '清空', btn]);
  open();
  clearVia('yes');
  expect(drawer().hidden).toBe(false);
  expect(drawer().querySelector('a[href^="#read-"], .drawer-clear')).toBeNull();
  expect([...drawer().querySelectorAll('.drawer-label > span:first-child')].map(l => l.textContent)).toEqual(['最近閱讀', '設定', '外部連結']);
  expect(drawer().querySelectorAll('hr.drawer-sep').length).toBe(3);
  expect(recentList()).toEqual([]);
  expect(prefs.keys().filter(k => k.startsWith('pos:'))).toEqual([]);
  expect(favIds()).toEqual([173]);
  for (const r of [R.c1, R.b1, R.a1]) { pushRecent(r); prefs.set(`pos:${r.sid}`, 0.5); }
  mount(siteHeader({ title: 'x', reading: R.a1 }));
  clearVia('yes');
  expect(recentList().map(r => r.sid)).toEqual(['event_173_01']);
  expect(prefs.keys().filter(k => k.startsWith('pos:'))).toEqual(['pos:event_173_01']);
  expect(keepsPosition('event_173_01')).toBe(true);
});

test('清空：留著沒關、正在讀的那一話已被其他分頁擠出清單時，清空後它仍是清單裡唯一的一話、繼續記位置', () => {
  pushRecent(R.c1); pushRecent(R.a1); // the drawer shows 171; 173 is on screen
  mount(siteHeader({ title: 'x', reading: R.a1 }));
  for (const r of [R.b1, R.c1, R.d1]) { pushRecent(r); prefs.set(`pos:${r.sid}`, 0.5); } // another tab
  expect(keepsPosition('event_173_01')).toBe(false);
  clearVia('yes');
  expect(recentList().map(r => r.sid)).toEqual(['event_173_01']);
  expect(keepsPosition('event_173_01')).toBe(true);
  expect(prefs.keys().filter(k => k.startsWith('pos:'))).toEqual([]);
});

test('清空：另一個分頁在清空途中寫入同樣長度的新清單時，新清單那一話的位置不被刪', () => {
  pushRecent(R.c1); pushRecent(R.a1); prefs.set('pos:event_173_01', 0.5);
  prefs.set('pos:event_172_01', 0.4); // belongs to the list another tab is about to write
  mount(siteHeader({ title: 'x', reading: R.a1 }));
  const keys = vi.spyOn(prefs, 'keys').mockImplementation(() => {
    localStorage.setItem('sekai-reader:recent', JSON.stringify([R.b1]));
    return ['pos:event_172_01'];
  });
  clearVia('yes');
  keys.mockRestore();
  expect(prefs.get('pos:event_172_01', 0)).toBe(0.4);
});

test('側邊欄三個小標題左邊各有一個圖示（裝飾用，讀屏不念）', () => {
  pushRecent(R.a1);
  mount(siteHeader({ title: 'x' }));
  const titles = [...drawer().querySelectorAll('.drawer-label')];
  expect(titles.map(t => t.querySelector('.drawer-label-t')!.textContent)).toEqual(['最近閱讀', '設定', '外部連結']);
  for (const t of titles) {
    const svg = t.querySelector('.drawer-label-t > svg.drawer-icon')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.parentElement!.firstElementChild).toBe(svg);
  }
});
