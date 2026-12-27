import { expect, test } from 'vitest';
import { StaticChibiArt } from '../src/art/StaticChibiArt';
import { renderComic } from '../src/render/comic';
import { plateColor, resolveCharacter } from '../src/data/characters';
import { speakerSide } from '../src/render/comic/bubbles';
import { autoBoard } from '../src/storyboard/auto';
import { syntheticBoard, syntheticEpisode } from './helpers';

const ep = syntheticEpisode();
const art = new StaticChibiArt('/sd');
const opts = { bgUrl: () => null };
const render = (b = syntheticBoard()) => renderComic(ep, b, art, opts);
const rsOf = (root: HTMLElement) => [...root.querySelectorAll('[data-r]')].map(e => Number(e.getAttribute('data-r')));

test('每句台詞剛好出現一次', () => expect(rsOf(render())).toEqual(ep.lines.map(l => l.r)));
test('台詞文字原文呈現', () => {
  const root = render();
  for (const l of ep.lines)
    expect(root.querySelector(`[data-r="${l.r}"]`)!.textContent).toContain(l.body.replace(/^（|）$/g, '').slice(0, 6));
});
test('沒有名字下標與表情標籤', () => {
  const root = render();
  expect(root.querySelector('.cc > span, .md-mood, .mood, .who-note')).toBeNull();
  expect(root.textContent).not.toContain('微笑');
});
test('主角是小人圖；配角沒有圖，名字掛在對話框名牌上', () => {
  const root = render();
  expect(root.querySelector('img.sd[src="/sd/chr_sd_01_01.webp"]')).not.toBeNull();
  expect(root.querySelector('.circle')).toBeNull();
  const plates = [...root.querySelectorAll('.bb.named .np')];
  expect(plates.map(e => e.textContent)).toContain('真堂');
  expect(plates.find(e => e.textContent === '真堂')!.classList.contains('own')).toBe(false);
  expect(plates.every(e => !e.hasAttribute('data-r'))).toBe(true);
  expect(root.querySelector('.cc[data-who="真堂"]')).toBeNull();
});
test('根元素與格子數', () => {
  const root = render();
  expect(root.classList.contains('comic')).toBe(true);
  expect(root.querySelectorAll('.pn').length).toBeGreaterThanOrEqual(13);
});
test('split 單句退化為 talk', () => {
  const b = syntheticBoard();
  b.panels[11] = { t: 'split', l: [8], edge: 1 };
  b.panels.splice(12, 0, { t: 'talk', l: [9] });
  const root = render(b);
  expect(root.querySelector('.split')).toBeNull();
  expect(rsOf(root)).toEqual(ep.lines.map(l => l.r));
});
test('split 兩句並排', () => expect(render().querySelector('.split')!.querySelectorAll('.pn').length).toBe(2));
test('impact 無 l 不丟例外', () => {
  const root = render();
  expect(root.querySelector('.pn.impact')).not.toBeNull();
});
test('沒有 l 的各種格子都不丟例外', () => {
  const b = syntheticBoard();
  for (const t of ['close', 'pop', 'beat', 'insert', 'reveal', 'shout', 'mono', 'talk', 'split'] as const) b.panels.push({ t });
  expect(() => render(b)).not.toThrow();
});
test('規則分鏡也能渲染', () => {
  const root = renderComic(ep, autoBoard(ep), art, opts);
  expect(rsOf(root)).toEqual(ep.lines.map(l => l.r));
});
test('心聲格去掉括號、思考框點線', () => {
  const el = render().querySelector('[data-r="4"]')!;
  expect(el.querySelector('.np')?.textContent).toBe('一歌');
  // A main character's plate is tinted with their own colour; a side character's keeps the stylesheet grey.
  const np = el.querySelector<HTMLElement>('.np')!;
  expect(np.classList.contains('own')).toBe(true);
  expect(np.style.getPropertyValue('--plate')).toBe(plateColor(resolveCharacter('一歌')!.color));
  expect([...el.childNodes].filter(n => !(n instanceof HTMLElement && n.classList.contains('np'))).map(n => n.textContent).join(''))
    .toBe('說不定今天能把副歌寫完……');
});
test('insert 標示唸出的人', () => expect(render().querySelector('.insert small')!.textContent).toBe('一歌 唸出的內容'));
test('說話者左右交替、換場重置', () => {
  const s = speakerSide();
  expect([s.side('一歌'), s.side('咲希'), s.side('一歌'), s.side('')]).toEqual(['l', 'r', 'l', 'c']);
  s.reset();
  expect(s.side('咲希')).toBe('l');
});
test('「繪名的聲音」與繪名同一側；「年幼的一歌的聲音」與「年幼的一歌」同一側', () => {
  const s = speakerSide();
  expect([s.side('繪名'), s.side('瑞希'), s.side('繪名的聲音')]).toEqual(['l', 'r', 'l']);
  expect([s.side('年幼的一歌'), s.side('年幼的一歌的聲音')]).toEqual(['l', 'l']);
});
test('同格兩人撞同一側時，場景裡較晚出場的那位這格換到另一側，小人和框一起換；三人格維持場景側別', () => {
  const e = syntheticEpisode();
  const [a, b2, c, d] = e.lines.slice(0, 4);
  a.who = '一歌'; b2.who = '咲希'; c.who = '穗波'; d.who = '一歌';
  const b = syntheticBoard();
  // Scene sides: 一歌 l, 咲希 r, 穗波 l. Panel 2 holds 穗波 and 一歌 (both l): 穗波, met later, crosses to r.
  b.panels = [{ t: 'talk', l: [a.r, b2.r] }, { t: 'talk', l: [c.r, d.r] }, { t: 'talk', l: e.lines.slice(4).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelectorAll('.pn')[1];
  const sideOf = (el: Element) => ['l', 'r', 'c'].find(x => el.classList.contains(x));
  expect([c.r, d.r].map(r => sideOf(pn.querySelector(`[data-r="${r}"]`)!))).toEqual(['r', 'l']);
  const [left, right] = [...pn.querySelectorAll('.stage > .side')];
  expect(right.querySelector(`.cc[data-who="${resolveCharacter('穗波')!.id}"]`)).not.toBeNull();
  expect(left.querySelector(`.cc[data-who="${resolveCharacter('一歌')!.id}"]`)).not.toBeNull();
});
test('同格同一人連續的框只有最後一個畫尾巴；換人就各自有尾巴', () => {
  const e = syntheticEpisode();
  const [a, b2, c] = e.lines.slice(0, 3);
  a.who = '一歌'; b2.who = '一歌'; c.who = '咲希';
  for (const l of [a, b2, c]) l.body = '今天也一起練習吧。';
  const b = syntheticBoard();
  b.panels = [{ t: 'talk', l: [a.r, b2.r, c.r] }, { t: 'talk', l: e.lines.slice(3).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelector('.pn')!;
  expect([a.r, b2.r, c.r].map(r => pn.querySelector<HTMLElement>(`[data-r="${r}"]`)!.dataset.tail)).toEqual(['none', 'l', 'r']);
});
test('同一人連續的框夾著沒有尾巴的形狀時，仍只有最後一個可以有尾巴', () => {
  const e = syntheticEpisode();
  const [a, b2, c] = e.lines.slice(0, 3);
  a.who = '一歌'; b2.who = '一歌'; c.who = '一歌';
  for (const l of [a, b2, c]) l.body = '今天也一起練習吧。';
  const b = syntheticBoard();
  b.panels = [{ t: 'talk', l: [a.r, b2.r, c.r], cut: [b2.r] }, { t: 'talk', l: e.lines.slice(3).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelector('.pn')!;
  expect([a.r, b2.r, c.r].map(r => pn.querySelector<HTMLElement>(`[data-r="${r}"]`)!.dataset.tail)).toEqual(['none', 'none', 'l']);
});
test('合說的一句加上另一人：實際三人，維持場景側別', () => {
  const e = syntheticEpisode();
  const [a, b2, c, d] = e.lines.slice(0, 4);
  a.who = '一歌'; b2.who = '咲希'; c.who = '穗波、咲希'; d.who = '一歌';
  const b = syntheticBoard();
  // Scene: 一歌 l, 咲希 r, 「穗波、咲希」 l — the label and 一歌 share l, but the panel holds three people.
  b.panels = [{ t: 'talk', l: [a.r, b2.r] }, { t: 'talk', l: [c.r, d.r] }, { t: 'talk', l: e.lines.slice(4).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelectorAll('.pn')[1];
  expect([c.r, d.r].map(r => ['l', 'r'].find(x => pn.querySelector(`[data-r="${r}"]`)!.classList.contains(x)))).toEqual(['l', 'l']);
});
test('合說的兩句第一人相同（一歌、真堂／一歌、咲希）是不同說話者，各自保留尾巴', () => {
  const e = syntheticEpisode();
  const [a, b2] = e.lines.slice(0, 2);
  a.who = '一歌、真堂'; b2.who = '一歌、咲希';
  for (const l of [a, b2]) l.body = '今天也一起練習吧。';
  const b = syntheticBoard();
  b.panels = [{ t: 'talk', l: [a.r, b2.r] }, { t: 'talk', l: e.lines.slice(2).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelector('.pn')!;
  expect(pn.querySelector<HTMLElement>(`[data-r="${a.r}"]`)!.dataset.tail).not.toBe('none');
});
test('揭曉格同一人連續的框也只有最後一個畫尾巴', () => {
  const e = syntheticEpisode();
  const [a, b2] = e.lines.slice(0, 2);
  a.who = '一歌'; b2.who = '一歌';
  for (const l of [a, b2]) l.body = '今天也一起練習吧。';
  const b = syntheticBoard();
  b.panels = [{ t: 'reveal', l: [a.r, b2.r] }, { t: 'talk', l: e.lines.slice(2).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelector('.pn')!;
  expect([a.r, b2.r].map(r => pn.querySelector<HTMLElement>(`[data-r="${r}"]`)!.dataset.tail)).toEqual(['none', 'c']);
});
test('揭曉格的大字認得「」，沒有時才用『』', () => {
  const big = (body: string) => {
    const e = syntheticEpisode();
    e.lines[0].body = body;
    const b = syntheticBoard();
    b.panels = [{ t: 'reveal', l: [e.lines[0].r], big: 'quote' }, { t: 'talk', l: e.lines.slice(1).map(l => l.r) }];
    return renderComic(e, b, art, opts).querySelector('.pn.reveal .bigtxt')?.textContent ?? null;
  };
  expect(big('那就是「星空」。')).toBe('星空');
  expect(big('それが『ほしぞら』だよ。')).toBe('ほしぞら');
  expect(big('「外『內』外」')).toBe('外『內』外');
  expect(big('沒有引號')).toBeNull();
});
test('三人同格維持場景側別', () => {
  const e = syntheticEpisode();
  const [a, b2, c] = e.lines.slice(0, 3);
  a.who = '一歌'; b2.who = '咲希'; c.who = '穗波';
  const b = syntheticBoard();
  b.panels = [{ t: 'talk', l: [a.r, b2.r, c.r] }, { t: 'talk', l: e.lines.slice(3).map(l => l.r) }];
  const pn = renderComic(e, b, art, opts).querySelector('.pn')!;
  expect([a.r, b2.r, c.r].map(r => ['l', 'r'].find(x => pn.querySelector(`[data-r="${r}"]`)!.classList.contains(x)))).toEqual(['l', 'r', 'l']);
});
test('姓＋名與名同一側', () => {
  const s = speakerSide();
  expect(s.side('一歌')).toBe('l');
  expect(s.side('咲希')).toBe('r');
  expect(s.side('星乃一歌')).toBe('l');
});
test('特寫格對白框尾巴指向左側的角色', () => {
  const b = syntheticBoard();
  b.panels[2] = { t: 'talk', l: [1] };
  b.panels[3] = { t: 'close', l: [2] };  // 咲希 is the second speaker in the scene, so her side is 'r'
  const bb = render(b).querySelector('.closeup [data-r="2"]')!;
  expect(bb.classList.contains('l')).toBe(true);
  expect(bb.classList.contains('r')).toBe(false);
});

test('每句的形狀來自規則', () => {
  const root = render();
  expect(root.querySelector('[data-r="4"]')!.classList.contains('bb-cloud')).toBe(true);
  expect(root.querySelector('[data-r="9"]')!.classList.contains('bb-box')).toBe(true);
  expect(root.querySelector('[data-r="6"]')!.classList.contains('bb-wobble')).toBe(true);
  expect(root.querySelector('[data-r="12"]')!.classList.contains('bb-whisper')).toBe(true);
});
test('分鏡 shape 覆寫生效（規則會給 round／phone，覆寫成 cloud／box）', () => {
  const root = render();
  expect(root.querySelector('[data-r="1"]')!.classList.contains('bb-cloud')).toBe(true);
  expect(root.querySelector('[data-r="2"]')!.classList.contains('bb-box')).toBe(true);
});
test('沒有 shape 覆寫時手機訊息是 phone 框', () => {
  const b = syntheticBoard(); delete b.panels.find(x => x.t === 'inset')!.shape;
  expect(render(b).querySelector('[data-r="2"]')!.classList.contains('bb-phone')).toBe(true);
});
test('沒有舊式 class', () => expect(render().querySelector('.bb.thought, .bb.phone, .mcap')).toBeNull());
test('shout 格的台詞是尖刺對白框，不再是固定星形', () => {
  const b = syntheticBoard();
  b.panels.find(p => p.t === 'reveal')!.l = [];
  b.panels.find(p => p.t === 'shout')!.l = [11];
  const root = render(b);
  const bb = root.querySelector('.pn.shout-pn .bb')!;
  expect(bb.classList.contains('bb-shout')).toBe(true);
  expect(bb.classList.contains('huge')).toBe(true);
  expect(bb.querySelector('svg.bo')).not.toBeNull();
  expect(root.querySelector('.shout')).toBeNull();
});
test('reveal 的台詞也是對白框', () => {
  const bb = render().querySelector('.pn.reveal .bb')!;
  expect(bb.querySelector('svg.bo')).not.toBeNull();
  expect(bb.classList.contains('small')).toBe(true);
});
test('每個 .bb 都有 svg.bo，每句台詞都在 .bb 或剪貼格裡', () => {
  const root = render();
  for (const bb of root.querySelectorAll('.bb')) expect(bb.querySelector('svg.bo')).not.toBeNull();
  for (const el of root.querySelectorAll('[data-r]')) expect(el.classList.contains('bb') || el.classList.contains('itext')).toBe(true);
});

test('beat 滿版橫排、網點在說話者對側', () => {
  const root = render();
  const beat = root.querySelector('.pn.beat')!;
  expect(root.querySelector('.beatrow')).toBeNull();
  const side = ['l', 'r'].find(s => beat.querySelector('.bb')!.classList.contains(s));
  expect(beat.querySelector(`.fx-tone-${side === 'l' ? 'r' : 'l'}`)).not.toBeNull();
  expect(beat.querySelector('img.sd, .circle')).not.toBeNull();
});
test('pair 兩半各一句各一人', () => {
  const pair = render().querySelector('.pair')!;
  const halves = pair.querySelectorAll('.pn.half');
  expect(halves.length).toBe(2);
  for (const hf of halves) { expect(hf.querySelectorAll('[data-r]').length).toBe(1); expect(hf.querySelector('.cc')).not.toBeNull(); }
});
test('inset 只有兩句（合成分鏡）時大小格各一句', () => {
  const el = render().querySelector('.pn.inset-pn')!;
  const small = el.querySelector('.inset')!;
  expect(small.querySelector('[data-r]')!.getAttribute('data-r')).toBe('2');
  expect(el.querySelectorAll(':scope > .inset-main > .bubbles [data-r]').length).toBe(1);
  expect(small.querySelector('.cc')).not.toBeNull();
});
test('inset 三句時大格兩句、小格最後一句', () => {
  const b = syntheticBoard();
  const ins = b.panels.find(x => x.t === 'inset')!; ins.l = [1, 2, 3]; delete ins.shape;
  delete b.panels.find(x => x.t === 'close')!.l;
  const el = render(b).querySelector('.pn.inset-pn')!;
  expect(el.querySelectorAll(':scope > .inset-main > .bubbles [data-r]').length).toBe(2);
  expect(el.querySelector('.inset [data-r]')!.getAttribute('data-r')).toBe('3');
});
test('insert 有白霧與紙片', () => {
  const el = render().querySelector('.pn.insert-pn')!;
  expect(el.querySelector('.fx-wash')).not.toBeNull();
  expect(el.querySelector('.insert [data-r]')).not.toBeNull();
});
test('每句台詞剛好出現一次（含 pair、inset）', () => expect(rsOf(render())).toEqual(ep.lines.map(l => l.r)));

import { unitFlavor } from '../src/app/units';
test('團體彩蛋：字幕色、角落圖案', () => {
  const root = renderComic(ep, syntheticBoard(), art, { bgUrl: () => null, unit: unitFlavor('light_sound') });
  expect(root.classList.contains('has-unit')).toBe(true);
  expect(root.style.getPropertyValue('--unit')).toBe('#4455dd');
  expect(root.querySelector('.pn.est .glyph')!.textContent).toBe('✦');
  expect(root.querySelector('.pn.shout-pn .glyph')).not.toBeNull();
  expect(root.querySelector('.pn.impact .glyph')).not.toBeNull();
  expect(root.querySelector('.pn.talk .glyph')).toBeNull();
});
test('沒有團體時沒有任何點綴', () => {
  const root = renderComic(ep, syntheticBoard(), art, { bgUrl: () => null, unit: null });
  expect(root.classList.contains('has-unit')).toBe(false);
  expect(root.querySelector('.glyph')).toBeNull();
});
test('目錄缺 unit 欄位不丟例外', () =>
  expect(() => renderComic(ep, syntheticBoard(), art, { bgUrl: () => null, unit: unitFlavor(undefined) })).not.toThrow());
test('25時 的心聲格用 whisper', () => {
  const root = renderComic(ep, syntheticBoard(), art, { bgUrl: () => null, unit: unitFlavor('school_refusal') });
  expect(root.querySelector('[data-r="4"]')!.classList.contains('bb-whisper')).toBe(true);
});

test('字型 CSS 晚到：掛上畫面後每次 loadingdone 都重畫泡泡框；換頁（signal abort）後不再重畫', async () => {
  const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() });
  const desc = Object.getOwnPropertyDescriptor(document, 'fonts');
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  const page = new AbortController();
  try {
    const root = renderComic(ep, syntheticBoard(), art, { ...opts, signal: page.signal });
    document.body.append(root);
    const bb = root.querySelector('.bb') as HTMLElement;
    let w = 200;
    Object.defineProperty(bb, 'offsetWidth', { configurable: true, get: () => w });
    Object.defineProperty(bb, 'offsetHeight', { configurable: true, get: () => 60 });
    expect(bb.querySelector('svg.bo path')).toBeNull();
    fonts.dispatchEvent(new Event('loadingdone'));
    const svg = bb.querySelector('svg.bo')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 232 92');
    page.abort();
    w = 300;
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(svg.getAttribute('viewBox')).toBe('0 0 232 92');
    root.remove();
  } finally {
    if (desc) Object.defineProperty(document, 'fonts', desc);
    else delete (document as { fonts?: unknown }).fonts;
  }
});

test('沒有 page signal 時不掛全域字型監聽（避免留住離開的漫畫）', () => {
  const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() });
  const added: string[] = [];
  const add = fonts.addEventListener.bind(fonts);
  fonts.addEventListener = (t: string, l: EventListenerOrEventListenerObject | null, o?: AddEventListenerOptions | boolean) => { added.push(t); add(t, l, o); };
  const desc = Object.getOwnPropertyDescriptor(document, 'fonts');
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  try {
    render();
    expect(added).toEqual([]);
  } finally {
    if (desc) Object.defineProperty(document, 'fonts', desc);
    else delete (document as { fonts?: unknown }).fonts;
  }
});
test('每個人物帶說話者鍵與站位（尾巴與斜邊下緣用）', () => {
  const root = render();
  const figs = [...root.querySelectorAll<HTMLElement>('.cc')];
  expect(figs.length).toBeGreaterThan(0);
  for (const f of figs) {
    expect(f.dataset.who).toBeTruthy();
    expect([...f.classList].some(c => /^at-[lrc]$/.test(c))).toBe(true);
  }
  const whos = new Set([...root.querySelectorAll<HTMLElement>('.bb[data-who]')].map(b => b.dataset.who));
  // Shout casts may list people who do not speak in that panel; every other figure belongs to a speaker.
  for (const f of figs.filter(x => !x.closest('.cast'))) expect(whos.has(f.dataset.who)).toBe(true);
});

test('合併的說話者：主要角色各自站出來，配角掛名牌；群像格不畫配角', () => {
  const e = syntheticEpisode();
  const merged = e.lines.find(l => l.r === 3)!;               // 「眾人」 in a close-up
  merged.who = '咲希、真堂';
  const b = syntheticBoard();
  b.panels[1] = { t: 'talk', l: [0, 3] };
  b.panels[3] = { t: 'shout', l: [], cast: ['一歌', '真堂', '咲希'] };
  const root = renderComic(e, b, art, opts);
  const talk = root.querySelectorAll('.pn')[1];
  expect([...talk.querySelectorAll('.cc')].map(c => (c as HTMLElement).dataset.who)).toEqual(['1', '2']);
  expect(talk.querySelector('[data-r="3"] .np')!.textContent).toBe('真堂');
  expect(talk.querySelector<HTMLElement>('.bb[data-r="3"]')!.dataset.who).toBe('2');   // the tail aims at 咲希
  const shout = root.querySelector('.shout-pn')!;
  expect([...shout.querySelectorAll('.cc')].map(c => [(c as HTMLElement).dataset.who, c.classList.contains('at-l') ? 'l' : 'r'])).toEqual([['1', 'l'], ['2', 'r']]);
  expect(rsOf(root).sort((x, y) => x - y)).toEqual(e.lines.map(l => l.r).sort((x, y) => x - y));
});

test('合喊：只有一段引號才去掉括號，多段時全部保留', () => {
  const e = syntheticEpisode();
  e.lines.find(l => l.r === 3)!.body = '「嗯！」\n「當然！」';
  e.lines.find(l => l.r === 0)!.body = '「上吧！」';
  const b = syntheticBoard();
  b.panels[1] = { t: 'shout', l: [0, 3], cast: ['一歌'] };
  b.panels[3] = { t: 'talk', l: [] };
  const root = renderComic(e, b, art, opts);
  expect(root.querySelector('.bb[data-r="3"] .bt')!.textContent).toBe('「嗯！」\n「當然！」');
  expect(root.querySelector('.bb[data-r="0"] .bt')!.textContent).toBe('上吧！');
});

test('衝擊格：合併台詞的每個人都站出來，面向中間', () => {
  const e = syntheticEpisode();
  e.lines.find(l => l.r === 3)!.who = '一歌、一歌';
  const b = syntheticBoard();
  b.panels[3] = { t: 'impact', l: [3] };
  const root = renderComic(e, b, art, opts);
  const figs = [...root.querySelectorAll('.pn.impact .cc')] as HTMLElement[];
  expect(figs.map(f => [f.dataset.who, f.classList.contains('at-l') ? 'l' : f.classList.contains('at-r') ? 'r' : 'c'])).toEqual([['1', 'l'], ['1', 'r']]);
});

test('同一格同一位配角連說兩句：名牌只掛在第一句', () => {
  const e = syntheticEpisode();
  for (const r of [0, 3]) e.lines.find(l => l.r === r)!.who = '真堂';
  const b = syntheticBoard();
  b.panels[1] = { t: 'talk', l: [0, 3] };
  b.panels[3] = { t: 'talk', l: [] };
  const root = renderComic(e, b, art, opts);
  const pn = root.querySelectorAll('.pn')[1];
  expect([...pn.querySelectorAll('.bb')].map(bb => bb.querySelector('.np')?.textContent ?? null)).toEqual(['真堂', null]);
});

test('分鏡群像名單裡的合併名字（「一歌、咲希」）也拆開畫出', () => {
  const b = syntheticBoard();
  b.panels[4] = { t: 'shout', l: [], cast: ['一歌、咲希', '真堂'] };
  const root = renderComic(ep, b, art, opts);
  expect([...root.querySelectorAll('.shout-pn .cc')].map(c => (c as HTMLElement).dataset.who)).toEqual(['1', '2']);
});

test('只畫一人的格子：合併台詞沒畫出來的主要角色寫在名牌上', () => {
  const e = syntheticEpisode();
  e.lines.find(l => l.r === 3)!.who = '一歌、咲希、真堂';
  const root = renderComic(e, syntheticBoard(), art, opts);   // line 3 is a close-up
  const close = root.querySelector('.closeup')!;
  expect([...close.querySelectorAll('.cc')].map(c => (c as HTMLElement).dataset.who)).toEqual(['1']);
  expect(close.querySelector('.bb[data-r="3"] .np')!.textContent).toBe('咲希、真堂');
  expect(close.querySelector('.bb[data-r="3"]')!.firstElementChild!.classList.contains('np')).toBe(true);
});

test('相鄰兩句名牌文字相同但說話者不同：兩句都掛名牌', () => {
  const e = syntheticEpisode();
  e.lines.find(l => l.r === 0)!.who = '一歌、真堂';
  e.lines.find(l => l.r === 3)!.who = '咲希、真堂';
  const b = syntheticBoard();
  b.panels[1] = { t: 'talk', l: [0, 3] };
  b.panels[3] = { t: 'talk', l: [] };
  const root = renderComic(e, b, art, opts);
  const pn = root.querySelectorAll('.pn')[1];
  expect([...pn.querySelectorAll('.bb')].map(bb => bb.querySelector('.np')?.textContent ?? null)).toEqual(['真堂', '真堂']);
});

test('獨白格不畫人物，所以說話者（主要角色也一樣）掛名牌；同一人連想只掛第一句，換人再掛', () => {
  const e = syntheticEpisode();
  const [a, b2, c] = e.lines.slice(0, 3);
  a.who = '一歌'; b2.who = '一歌'; c.who = '咲希';
  for (const l of [a, b2, c]) l.body = `（${l.body.replace(/^（|）$/g, '')}）`;
  const b = syntheticBoard();
  b.panels = [{ t: 'mono', l: [a.r, b2.r, c.r] }, { t: 'talk', l: e.lines.slice(3).map(l => l.r) }];
  const root = renderComic(e, b, art, opts);
  const pn = root.querySelector('.pn.mono')!;
  expect(pn.querySelector('.cc')).toBeNull();
  expect([...pn.querySelectorAll('.bb')].map(bb => bb.querySelector('.np')?.textContent ?? null)).toEqual(['一歌', null, '咲希']);
});

test('獨白格不畫尾巴；同一人連想留在同一側，換人才換邊，旁白不算換人', () => {
  const e = syntheticEpisode();
  const [a, b2, n, c] = e.lines.slice(0, 4);
  a.who = '一歌'; b2.who = '一歌'; n.who = ''; c.who = '咲希';
  const b = syntheticBoard();
  b.panels = [{ t: 'mono', l: [a.r, b2.r, n.r, c.r] }, { t: 'talk', l: e.lines.slice(4).map(l => l.r) }];
  const bbs = [...renderComic(e, b, art, opts).querySelectorAll<HTMLElement>('.pn.mono .bb')];
  expect(bbs.map(bb => bb.dataset.tail)).toEqual(['none', 'none', 'none', 'none']);
  expect(bbs.map(bb => ['l', 'r', 'c'].find(s => bb.classList.contains(s)))).toEqual(['l', 'l', 'l', 'r']);
});

test('只有一人的獨白格整組置中', () => {
  const e = syntheticEpisode();
  const [a, b2] = e.lines.slice(0, 2);
  a.who = '一歌'; b2.who = '一歌';
  const b = syntheticBoard();
  b.panels = [{ t: 'mono', l: [a.r, b2.r] }, { t: 'talk', l: e.lines.slice(2).map(l => l.r) }];
  const bbs = [...renderComic(e, b, art, opts).querySelectorAll<HTMLElement>('.pn.mono .bb')];
  expect(bbs.every(bb => bb.classList.contains('c') && bb.dataset.tail === 'none')).toBe(true);
});

test('「年幼的一歌」的名牌也用一歌的代表色；沒有小人的特寫格不畫臉紅', () => {
  const young = structuredClone(ep);
  const b = syntheticBoard();
  const close = b.panels.find(x => x.t === 'close')!;
  young.lines.find(l => l.r === close.l![0])!.who = '年幼的一歌';
  close.fx = 'blush';
  const pn = renderComic(young, b, art, opts).querySelector('.closeup')!;
  expect(pn.classList.contains('nofig')).toBe(true);
  expect(pn.querySelector<HTMLElement>('.np.own')!.style.getPropertyValue('--plate')).toBe(plateColor(resolveCharacter('一歌')!.color));
  expect(pn.querySelector('.blush')).toBeNull();
});

test('「繪名的聲音」掛繪名代表色的名牌、名牌寫全名、不畫小人；「瑞希母親的聲音」維持灰色', () => {
  const e = structuredClone(ep);
  const b = syntheticBoard();
  const [r1, r2] = e.lines.slice(0, 2).map(l => l.r);
  b.panels = [{ t: 'talk', l: [r1, r2] }, { t: 'talk', l: e.lines.slice(2).map(l => l.r) }];
  e.lines.find(l => l.r === r1)!.who = '繪名的聲音';
  e.lines.find(l => l.r === r2)!.who = '瑞希母親的聲音';
  const root = renderComic(e, b, art, opts);
  const voice = root.querySelector<HTMLElement>(`[data-r="${r1}"]`)!, other = root.querySelector<HTMLElement>(`[data-r="${r2}"]`)!;
  expect(voice.querySelector('.np')!.textContent).toBe('繪名的聲音');
  expect(voice.querySelector<HTMLElement>('.np.own')!.style.getPropertyValue('--plate')).toBe(plateColor(resolveCharacter('繪名')!.color));
  expect(other.querySelector('.np')!.classList.contains('own')).toBe(false);
  expect(voice.closest('.pn')!.querySelector(`.cc[data-who="${resolveCharacter('繪名')!.id}"]`)).toBeNull();
});
