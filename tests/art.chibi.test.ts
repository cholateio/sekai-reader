import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { artRequest, type ArtRequest, type ArtSize, type CharacterArt } from '../src/art/CharacterArt';
import { emotionOf, episodeKinds, kindOf, mirrored, pickAnimations, POSE_DEFAULT, startPose } from '../src/art/chibiPose';
import { SpineChibiArt, type ChibiPlayer, type ChibiTarget } from '../src/art/SpineChibiArt';
import { StaticChibiArt } from '../src/art/StaticChibiArt';
import { renderComic } from '../src/render/comic';
import type { Line } from '../src/scenario/types';
import type { Storyboard } from '../src/storyboard/types';
import { publishChibis } from '../scripts/publish_chibis';
import { syntheticEpisode } from './helpers';

const line = (o: Partial<Line>): Line => ({ r: 0, who: '一歌', phone: false, group: false, body: 'x', face: '', motion: '', bg: null, flash: false, shake: false, ...o });
const ANIMS = ['v2_w_cute_talk01_f', 'v2_w_cute_joy02_f', 'v2_w_cute_joy01_f', 'v2_w_cute_idle01_f', 'v2_w_normal_idle01_f', 'v2_w_normal_sad01_f',
  'v2_w_normal_talk01_f', 'v2_m_cool_idle01_f', 'v2_m_cool_talk01_f', 'v2_w_adult_talk01_f2', POSE_DEFAULT];

test('kindOf 從劇本動作名取性別與個性；s-common 與空字串沒有', () => {
  expect(kindOf('w-cute11-tilthead')).toEqual({ g: 'w', kind: 'cute' });
  expect(kindOf('m-cool03-nod')).toEqual({ g: 'm', kind: 'cool' });
  expect(kindOf('s-common-nod01')).toBeNull();
  expect(kindOf('')).toBeNull();
});

test('episodeKinds 取每個小人在這一話最常出現的個性', () => {
  const k = episodeKinds([
    line({ chibi: 'a', motion: 'w-cute01-nod' }), line({ chibi: 'a', motion: 'w-adult01-nod' }), line({ chibi: 'a', motion: 'w-adult02-nod' }),
    line({ chibi: 'a', motion: 's-common-nod01' }), line({ chibi: 'b', motion: 'w-cute01-nod' }), line({ motion: 'w-pure01-nod' }),
  ]);
  expect([...k]).toEqual([['a', { g: 'w', kind: 'adult' }], ['b', { g: 'w', kind: 'cute' }]]);
});

test('情緒對照：開心大笑、微笑 joy、低落 sad、沒有表情就說話', () => {
  expect([emotionOf('開心'), emotionOf('微笑'), emotionOf('低落'), emotionOf('驚訝'), emotionOf(null), emotionOf('認真')])
    .toEqual(['laugh', 'joy', 'sad', 'surprise', 'talk', 'talk']);
});

test('pickAnimations：先播情緒一次，再回同個性的待機；找不到依序退', () => {
  const none = new Map();
  expect(pickAnimations(ANIMS, 'v2_sd_01ichika_school', 'w-cute11-tilthead', '微笑', none)).toEqual({ once: 'v2_w_cute_joy01_f', idle: 'v2_w_cute_idle01_f' });
  // cute has no sad: falls to cute talk before normal sad.
  expect(pickAnimations(ANIMS, 'v2_sd_01ichika_school', 'w-cute11-tilthead', '低落', none).once).toBe('v2_w_cute_talk01_f');
  // pure is missing entirely: normal's emotion, idle from normal.
  expect(pickAnimations(ANIMS, 'v2_sd_01ichika_school', 'w-pure01-nod', '低落', none)).toEqual({ once: 'v2_w_normal_sad01_f', idle: 'v2_w_normal_idle01_f' });
  // `_f2` variants are not picked.
  expect(pickAnimations(ANIMS, 'v2_sd_07airi_school', 'w-adult01-nod', null, none).once).toBe('v2_w_normal_talk01_f');
  // No motion: the episode's kind, else the character's gender with normal.
  expect(pickAnimations(ANIMS, 'x', 's-common-nod01', null, new Map([['x', { g: 'w' as const, kind: 'cute' }]])).once).toBe('v2_w_cute_talk01_f');
  expect(pickAnimations(ANIMS, 'v2_sd_13tsukasa_school', '', null, none)).toEqual({ once: POSE_DEFAULT, idle: POSE_DEFAULT });
  expect(pickAnimations([POSE_DEFAULT], 'v2_sd_01ichika_school', 'w-cute01-nod', '開心', none)).toEqual({ once: POSE_DEFAULT, idle: POSE_DEFAULT });
});

test('startPose：情緒播一次再接循環的待機；兩個相同（只有待機或預設姿勢）就直接循環，不會停住', () => {
  const calls: unknown[][] = [];
  const track = { setAnimation: (...a: unknown[]) => calls.push(['set', ...a]), addAnimation: (...a: unknown[]) => calls.push(['add', ...a]) };
  startPose(track, { once: 'joy', idle: 'idle' });
  expect(calls).toEqual([['set', 0, 'joy', false], ['add', 0, 'idle', true, 0]]);
  calls.length = 0;
  startPose(track, { once: POSE_DEFAULT, idle: POSE_DEFAULT });
  expect(calls).toEqual([['set', 0, POSE_DEFAULT, true]]);
});

test('朝向：站左邊的鏡像朝右；右邊、置中與遊戲不翻的小人不鏡像', () => {
  const noflip = new Set(['v2_sd_21miku_band']);
  expect(mirrored('l', 'v2_sd_01ichika_school', noflip)).toBe(true);
  expect(mirrored('r', 'v2_sd_01ichika_school', noflip)).toBe(false);
  expect(mirrored('c', 'v2_sd_01ichika_school', noflip)).toBe(false);
  expect(mirrored(undefined, 'v2_sd_01ichika_school', noflip)).toBe(false);
  expect(mirrored('l', 'v2_sd_21miku_band', noflip)).toBe(false);
});

test('artRequest 帶上小人名與站位；沒有就省略', () => {
  expect(artRequest(line({ chibi: 'v2_sd_01ichika_school' }), 'l')).toMatchObject({ chibi: 'v2_sd_01ichika_school', side: 'l' });
  const r = artRequest(line({}));
  expect('chibi' in r || 'side' in r).toBe(false);
});

class Recorder implements CharacterArt {
  calls: (ArtRequest & { size: ArtSize })[] = [];
  render(req: ArtRequest, size: ArtSize) { this.calls.push({ ...req, size }); const el = document.createElement('span'); return el; }
}

test('每種格子把站位傳給小人：特寫在左、pair 左右、一排多人左半朝右', () => {
  const ep = syntheticEpisode();
  const rs = ep.lines.filter(l => l.who && !l.group).map(l => l.r);
  const board: Storyboard = { sid: ep.sid, v: 1, panels: [
    { t: 'close', l: [rs[0]] }, { t: 'pair', l: [rs[1], rs[2]] }, { t: 'split', l: [rs[3], rs[4]] },
    { t: 'shout', l: [rs[5]], cast: ['一歌', '咲希', '穗波'] },
  ] } as unknown as Storyboard;
  const art = new Recorder();
  renderComic(ep, board, art, { bgUrl: () => null });
  expect(art.calls.map(c => [c.side, c.size])).toEqual([['l', 'lg'], ['l', 'sm'], ['r', 'sm'], ['c', 'md'], ['c', 'md'], ['l', 'sm'], ['c', 'sm'], ['r', 'sm']]);
});

afterEach(() => { vi.unstubAllGlobals(); });

const flush = () => new Promise(r => setTimeout(r, 60));
const still = new StaticChibiArt('/sd');
const req = (o: Partial<ArtRequest> = {}): ArtRequest => ({ name: '一歌', face: '', motion: '', mood: null, chibi: 'v2_sd_01ichika_school', ...o });

test('SpineChibiArt：先回靜態圖；播放器載好後才接手，之後的直接接', async () => {
  const attached: ChibiTarget[] = [];
  const player: ChibiPlayer = { attach: t => attached.push(t), dispose: () => {}, release: () => {} };
  let loads = 0;
  const art = new SpineChibiArt(still, [], async () => { loads++; return player; });
  const el = art.render(req(), 'sm');
  expect(el.querySelector('img.sd')).not.toBeNull();
  art.render(req({ name: '咲希', chibi: 'v2_sd_02saki_school' }), 'md');
  expect(attached).toEqual([]);
  await flush();
  expect(loads).toBe(1);
  expect(attached.map(t => [t.req.chibi, t.size])).toEqual([['v2_sd_01ichika_school', 'sm'], ['v2_sd_02saki_school', 'md']]);
  art.render(req(), 'lg');
  expect(attached.length).toBe(3);
});

test('SpineChibiArt：等動畫時藏起靜態圖；配角、減少動態效果、載入失敗都顯示靜態圖', async () => {
  const attached: ChibiTarget[] = [];
  const ok = new SpineChibiArt(still, [], async () => ({ attach: t => attached.push(t), dispose: () => {}, release: () => {} }));
  const waiting = ok.render(req(), 'sm');
  expect(waiting.classList.contains('wait')).toBe(true);        // hidden until the player swaps in the animation
  ok.render(req({ chibi: undefined }), 'sm');                    // costume unknown: the player picks one of hers
  const side = ok.render(req({ name: '真堂' }), 'sm');           // side character: a name circle, no image box to swap
  expect(side.classList.contains('wait')).toBe(false);
  await flush();
  expect(attached.map(t => t.req.chibi)).toEqual(['v2_sd_01ichika_school', 'v2_sd_01']);

  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
  let loads = 0;
  new SpineChibiArt(still, [], async () => { loads++; return { attach: () => {}, dispose: () => {}, release: () => {} }; }).render(req(), 'sm');
  await flush();
  expect(loads).toBe(0);
  vi.unstubAllGlobals();

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const bad = new SpineChibiArt(still, [], async () => { throw new Error('no webgl'); });
  const el = bad.render(req(), 'sm');
  expect(el.classList.contains('wait')).toBe(true);
  await flush();
  expect(el.querySelector('img.sd')).not.toBeNull();
  expect(el.classList.contains('wait')).toBe(false);             // no player: the static image shows
  let again = 0;
  const after = new SpineChibiArt(still, [], async () => { again++; throw new Error('x'); });
  after.render(req(), 'sm'); await flush(); after.render(req(), 'sm'); await flush();
  expect(again).toBe(1);                                         // a failed load is not retried per figure
  warn.mockRestore();
});

test('離開頁面時釋放播放器；載入途中離開的，載好就立刻釋放，之後的人物維持靜態圖', async () => {
  const still = new StaticChibiArt('/sd', [1, 2]);
  let disposed = 0;
  const attached: ChibiTarget[] = [];
  const make = async () => ({ attach: (t: ChibiTarget) => { attached.push(t); }, dispose: () => { disposed++; }, release: () => {} });
  const ctrl = new AbortController();
  const art = new SpineChibiArt(still, [], make, ctrl.signal);
  art.render(req(), 'sm'); await flush();
  expect(attached.length).toBe(1);
  ctrl.abort();
  expect(disposed).toBe(1);
  art.render(req(), 'sm'); await flush();
  expect(attached.length).toBe(1);

  const slow = new AbortController();
  let resolve!: (p: ChibiPlayer) => void;
  let given: AbortSignal | undefined;
  const late = new SpineChibiArt(still, [], (_k, sig) => { given = sig; return new Promise<ChibiPlayer>(r => { resolve = r; }); }, slow.signal);
  late.render(req(), 'sm'); await flush();
  expect(given!.aborted).toBe(false);
  slow.abort();
  expect(given!.aborted).toBe(true);   // createPlayer frees its context on abort even before it resolves
  resolve(await make()); await flush();
  expect(disposed).toBe(2);
  expect(attached.length).toBe(1);
});

test('發布小人：骨架在、兩個檔都在的套組才複製並列進 manifest；noflip 只列已發布的；已有的不重複複製', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chibi-pub-'));
  const raw = path.join(dir, 'raw'), pub = path.join(dir, 'public'), cat = path.join(dir, 'index.json');
  fs.writeFileSync(cat, JSON.stringify({ noflip: ['v2_sd_21miku_band', 'v2_sd_21miku_school'] }));
  const set = (n: string, files: string[]) => { fs.mkdirSync(path.join(raw, 'chibi', n), { recursive: true }); for (const f of files) fs.writeFileSync(path.join(raw, 'chibi', n, f), n + f); };
  set('v2_sd_01ichika_school', ['sekai_atlas.atlas.txt', 'sekai_atlas.png']);
  set('v2_sd_21miku_band', ['sekai_atlas.atlas.txt', 'sekai_atlas.png']);
  set('v2_sd_02saki_school', ['sekai_atlas.atlas.txt']);
  set('not_a_chibi', ['sekai_atlas.atlas.txt', 'sekai_atlas.png']);
  const manifest = () => JSON.parse(fs.readFileSync(path.join(pub, 'manifest.json'), 'utf8'));
  expect(publishChibis(raw, pub, cat)).toEqual({ copied: 0, changed: true, sets: 0 });   // no skeleton yet
  expect(manifest().chibis).toBeUndefined();
  fs.writeFileSync(path.join(raw, 'chibi', 'v2_sd_main.skel'), 'skel');
  expect(publishChibis(raw, pub, cat)).toEqual({ copied: 5, changed: true, sets: 2 });
  expect(manifest()).toMatchObject({ chibis: ['v2_sd_01ichika_school', 'v2_sd_21miku_band'], chibiNoflip: ['v2_sd_21miku_band'] });
  expect(fs.readFileSync(path.join(pub, 'chibi', 'v2_sd_21miku_band', 'sekai_atlas.png'), 'utf8')).toBe('v2_sd_21miku_bandsekai_atlas.png');
  expect(fs.existsSync(path.join(pub, 'chibi', 'v2_sd_02saki_school'))).toBe(false);
  expect(fs.existsSync(path.join(pub, 'chibi', 'not_a_chibi'))).toBe(false);
  expect(fs.existsSync(path.join(dir, '.chibi-tmp'))).toBe(false);
  expect(publishChibis(raw, pub, cat)).toEqual({ copied: 0, changed: false, sets: 2 });
});

test('效能模式：一開始就開著時不載入播放器、圖不藏；關掉後頁面上的人物才開始動，再開又換回靜態圖', async () => {
  const attached: ChibiTarget[] = [];
  let loads = 0, released = 0, disposed = 0;
  const make = async (): Promise<ChibiPlayer> => { loads++; return { attach: t => { attached.push(t); }, dispose: () => { disposed++; }, release: () => { released++; } }; };
  const art = new SpineChibiArt(still, [], make, undefined, true);
  const a = art.render(req(), 'sm'), gone = art.render(req(), 'sm');
  document.body.append(a);                                       // `gone` never reached the page
  await flush();
  expect(loads).toBe(0);
  expect(a.classList.contains('wait')).toBe(false);

  art.setStill(false);
  expect(a.classList.contains('wait')).toBe(true);
  expect(gone.classList.contains('wait')).toBe(false);
  await flush();
  expect(loads).toBe(1);
  expect(attached.map(t => t.host)).toEqual([a]);

  art.setStill(true);
  expect(released).toBe(1);                                      // the player swaps its canvases back itself
  const b = art.render(req(), 'sm');
  expect(b.classList.contains('wait')).toBe(false);
  await flush();
  expect(loads).toBe(1);

  // Switched on while the player is still loading: the waiting images show, the late player is freed unused.
  let resolve!: (p: ChibiPlayer) => void;
  const slow = new SpineChibiArt(still, [], () => new Promise<ChibiPlayer>(r => { resolve = r; }));
  const c = slow.render(req(), 'sm');
  await flush();
  slow.setStill(true);
  expect(c.classList.contains('wait')).toBe(false);
  const before = disposed, n = attached.length;
  resolve(await make()); await flush();
  expect(disposed).toBe(before + 1);
  expect(attached.length).toBe(n);
  a.remove();
});

test('效能模式：排定還沒開始的載入不會開始；載入中的被取消且不算失敗；等服裝下載的人物立刻顯示靜態圖', async () => {
  // Switched on before the after-paint callback runs: the loader is never called.
  let loads = 0;
  const early = new SpineChibiArt(still, [], async () => { loads++; return { attach: () => {}, dispose: () => {}, release: () => {} }; });
  const e = early.render(req(), 'sm');
  early.setStill(true);
  await flush();
  expect(loads).toBe(0);
  expect(e.classList.contains('wait')).toBe(false);

  // Switched on while the player loads: its signal aborts, the rejection is not a failure, and switching off loads again.
  const signals: AbortSignal[] = [];
  let reject!: (e: Error) => void;
  const attached: ChibiTarget[] = [];
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const mid = new SpineChibiArt(still, [], (_k, sig) => {
    signals.push(sig!);
    return signals.length === 1 ? new Promise<ChibiPlayer>((_r, j) => { reject = j; })
      : Promise.resolve({ attach: (t: ChibiTarget) => { attached.push(t); }, dispose: () => {}, release: () => {} });
  });
  const m = mid.render(req(), 'sm');
  document.body.append(m);
  await flush();
  mid.setStill(true);
  expect(signals[0].aborted).toBe(true);
  reject(new Error('page left before the chibi player started')); await flush();
  expect(warn).not.toHaveBeenCalled();
  mid.setStill(false);
  await flush();
  expect(signals.length).toBe(2);
  expect(attached.map(t => t.host)).toEqual([m]);

  // Attached but still waiting for its costume inside the player: the image shows as soon as the switch flips.
  mid.setStill(true);
  expect(m.classList.contains('wait')).toBe(false);
  warn.mockRestore();
  m.remove();
});
