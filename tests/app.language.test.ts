import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EVENTS, eventById, eventLabel, unitOf } from '../src/app/catalog';
import { lang } from '../src/app/lang';
import { useLang } from '../src/app/language';
import { startApp } from '../src/app/router';
import { plateCharacter, resolveCharacter } from '../src/data/characters';

const tick = () => new Promise(r => setTimeout(r, 0));
const ep = (body: string) => ({ sid: 'event_173_01', lines: [{ r: 0, who: '', phone: false, group: false, body, face: '', motion: '', bg: null, flash: false, shake: false }], scenes: [], firstBg: null });
const asked: string[] = [];
function serve(manifest: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    asked.push(u);
    if (u === '/manifest.json') return manifest === null ? new Response('', { status: 500 }) : Response.json(manifest);
    if (u === '/episodes/event_173_01.json') return Response.json(ep('早安。'));
    if (u === '/episodes/jp/event_173_01.json') return Response.json(ep('おはよう。'));
    return new Response('', { status: 404 });
  }));
}
const BOTH = { bg: [], sd: [], episodes: ['event_173_01'], jp: ['event_173_01', 'event_191_01'] };
async function open(hash: string, manifest: unknown = BOTH) {
  serve(manifest);
  history.replaceState(null, '', hash);
  const app = document.createElement('div');
  document.body.replaceChildren(app);
  await startApp(app);
  return app;
}
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.seg-btn')].find(b => b.textContent === name);

beforeEach(() => { localStorage.clear(); asked.length = 0; });
afterEach(async () => { vi.unstubAllGlobals(); await useLang('tc'); });

test('沒有日文話數時不出現語言開關；存過日文的讀者看到中文，但選擇保留', async () => {
  localStorage.setItem('sekai-reader:lang', '"jp"');
  await open('#library', { bg: [], sd: [], episodes: ['event_173_01'] });
  expect(button('日版')).toBeUndefined();
  expect(lang()).toBe('tc');
  expect(localStorage.getItem('sekai-reader:lang')).toBe('"jp"');
});

test('切到日文：介面、網頁標題、<html lang>、目錄、話數一起換；切回中文全部還原', async () => {
  const app = await open('#read-173-1');
  const before = { title: document.title, n: EVENTS.length, name: eventById.get(173)!.name, chrome: app.querySelector('.drawer')!.textContent };
  expect(app.querySelector('.bt')!.textContent).toBe('早安。');
  button('日版')!.click();
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('ja'));
  await vi.waitFor(() => expect(app.querySelector('.bt')!.textContent).toBe('おはよう。'));
  expect(asked).toContain('/episodes/jp/event_173_01.json');
  expect(document.title).toContain('SEKAI ストーリー');
  expect(app.querySelector('.drawer')!.textContent).toContain('ダークモード');
  expect(app.textContent).not.toMatch(/劇情|設定值|這期|選單|話數列表/);
  expect(eventById.has(191)).toBe(true);
  expect(localStorage.getItem('sekai-reader:lang')).toBe('"jp"');
  expect(document.querySelectorAll('link[data-jp-fonts]')).toHaveLength(1);
  button('繁中')!.click();
  await vi.waitFor(() => expect(app.querySelector('.bt')!.textContent).toBe('早安。'));
  expect({ title: document.title, n: EVENTS.length, name: eventById.get(173)!.name, chrome: app.querySelector('.drawer')!.textContent }).toEqual(before);
  expect(document.documentElement.lang).toBe('zh-Hant');
});

test('重新開啟時記得日文；manifest 載不到也不會把日文讀者趕回中文', async () => {
  localStorage.setItem('sekai-reader:lang', '"jp"');
  await open('#library');
  expect(lang()).toBe('jp');
  await useLang('tc');
  await open('#library', null);
  expect(lang()).toBe('jp');
});

test('繁中模式看不到台服還沒出的活動；日文模式各頁都開得起來', async () => {
  const jpOnly = async () => [...document.querySelectorAll('.ev')].some(a => a.getAttribute('href') === '#event-191');
  await open('#library');
  expect(await jpOnly()).toBe(false);
  localStorage.setItem('sekai-reader:lang', '"jp"');
  for (const h of ['#library', '#library?unit=idol', '#main', '#fav', '#event-191', '#event-173', '#event-9001', '#event-9006', '#read-173-1', '#read-173-99', '#read-191-2', '#nope']) {
    const app = await open(h);
    await tick();
    // Words only the Chinese interface uses.
    expect(app.textContent, h).not.toMatch(/尚未|劇情|這期|找不到|收藏|選單|設定值|話數|篩選/);
    expect(app.querySelector('.site-header'), h).not.toBeNull();
  }
  await open('#library');
  expect(await jpOnly()).toBe(true);
});

test('收藏與最近閱讀兩種語言共用，換語言不改收藏的內容', async () => {
  localStorage.setItem('sekai-reader:fav', '[191,173]');
  const app = await open('#fav');
  const rows = () => [...app.querySelectorAll('.ev')].map(a => a.getAttribute('href'));
  expect(rows()).toEqual(['#event-173']);
  button('日版')!.click();
  await vi.waitFor(() => expect(rows()).toEqual(['#event-191', '#event-173']));
  button('繁中')!.click();
  await vi.waitFor(() => expect(rows()).toEqual(['#event-173']));
  expect(localStorage.getItem('sekai-reader:fav')).toBe('[191,173]');
});

test('日文角色名、團名簡稱與箱數用日文；兩種語言的名字都認得同一個角色', async () => {
  const boxed = EVENTS.find(e => /箱$/.test(eventLabel(e)))!;
  const n = /(\d+)箱$/.exec(eventLabel(boxed))![1];
  expect(await useLang('jp')).toBe(true);
  expect(eventLabel(eventById.get(boxed.id)!)).toMatch(new RegExp(`バナー${n}$`));
  expect(unitOf('none')[0]).toBe('混合イベント');
  expect(resolveCharacter('穂波')).toBe(resolveCharacter('穗波'));
  expect(plateCharacter('幼い頃の一歌')).toBe(resolveCharacter('一歌'));
});

test('日服目錄還在載入時又按回中文：以最後一次選擇為準', async () => {
  const app = await open('#read-173-1');
  button('日版')!.click();
  button('繁中')!.click();
  await tick(); await tick();
  expect(await useLang('tc')).toBe(true);
  expect(lang()).toBe('tc');
  expect(app.querySelector('.bt')!.textContent).toBe('早安。');
  expect(localStorage.getItem('sekai-reader:lang')).toBe('"tc"');
  const [first, last] = [useLang('jp'), useLang('jp')];
  expect([await first, await last]).toEqual([false, true]);
});

test('切換時正在載入另一話：最後只剩新語言的畫面', async () => {
  const app = await open('#library');
  history.pushState(null, '', '#read-173-1');
  dispatchEvent(new HashChangeEvent('hashchange'));
  button('日版')!.click();
  await vi.waitFor(() => expect(app.querySelector('.bt')?.textContent).toBe('おはよう。'));
  await tick();
  expect(app.querySelectorAll('.site-header')).toHaveLength(1);
  expect(app.querySelector('.bt')!.textContent).toBe('おはよう。');
});

test('瀏覽器擋住儲存空間時，這次開啟期間仍可切換', async () => {
  const app = await open('#library');
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  button('日版')!.click();
  await vi.waitFor(() => expect(app.querySelector('.tabs')!.textContent).toBe('イベントメインお気に入り'));
  spy.mockRestore();
});

test('日文目錄照日期排，還不能讀的標「準備中」；橫幅先用日服的，沒有才用台服的；繁中不用日服的', async () => {
  const b = eventById.get(173)!.bundle, other = eventById.get(172)!.bundle;
  const app = await open('#library', { ...BOTH, banners: [b, other], jpBanners: [b] });
  const src = (id: number) => app.querySelector(`a.ev[href="#event-${id}"] .thumb img`)?.getAttribute('src');
  expect([src(173), src(172)]).toEqual([`/banner/s/${b}.webp`, `/banner/s/${other}.webp`]);
  button('日版')!.click();
  await vi.waitFor(() => expect(src(173)).toBe(`/banner/jp/s/${b}.webp`));
  expect(src(172)).toBe(`/banner/s/${other}.webp`);
  const rows = [...app.querySelectorAll('.list a.ev')];
  expect(rows.map(a => a.getAttribute('href'))).toEqual(EVENTS.map(e => `#event-${e.id}`));
  expect(rows.filter(a => !a.classList.contains('na')).map(a => a.getAttribute('href'))).toEqual(['#event-191', '#event-173']);
  expect(app.querySelector('.na-tag')!.textContent).toBe('準備中');
});
