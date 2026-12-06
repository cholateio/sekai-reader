// Player lifecycle against a fake spine-webgl (jsdom has no WebGL): context loss before and after the skeleton
// loads, and the swap back to static images.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  canvas: null as HTMLCanvasElement | null,
  binary: [] as { ok: () => void; err: (p: string, e: string) => void }[],
  atlases: [] as string[],
  freed: [] as string[],
  mixes: [] as number[],
  parses: 0,
  draws: 0,
  updates: [] as number[],
}));

vi.mock('@esotericsoftware/spine-webgl', () => {
  class ManagedWebGLRenderingContext {
    gl = { viewport() {}, clearColor() {}, clear() {}, COLOR_BUFFER_BIT: 0, getExtension: () => ({ loseContext: () => { h.freed.push('context'); } }) };
    constructor(canvas: HTMLCanvasElement) { h.canvas = canvas; }
  }
  class SceneRenderer { camera = { setViewport() {}, position: { set() {} }, zoom: 1 }; begin() {} drawSkeleton() { h.draws++; } end() {} dispose() { h.freed.push('renderer'); } }
  class AssetManager {
    loadBinary(_p: string, ok: () => void, err: (p: string, e: string) => void) { h.binary.push({ ok, err }); }
    loadTextureAtlas(p: string, ok: (p: string, a: unknown) => void) { h.atlases.push(p); ok(p, { pages: [{ pma: true }] }); }
    require() { return new Uint8Array(); }
    dispose() { h.freed.push('assets'); }
  }
  class SkeletonBinary { readSkeletonData() { h.parses++; return { animations: [{ name: 'v2_pose_default', duration: 2 }], skins: [], defaultSkin: null }; } }
  class Skeleton {
    scaleX = 1;
    setToSetupPose() {} updateWorldTransform() {}
    getBounds(off: { x: number; y: number }, size: { x: number; y: number }) { off.x = -50; off.y = 0; size.x = 100; size.y = 200; }
  }
  class AnimationState { constructor(d: { defaultMix: number }) { h.mixes.push(d.defaultMix); } setAnimation() {} addAnimation() {} update(dt: number) { h.updates.push(dt); } apply() {} }
  class AnimationStateData { defaultMix = 0; }
  class AtlasAttachmentLoader {}
  class Vector2 { x = 0; y = 0; }
  return { ManagedWebGLRenderingContext, SceneRenderer, AssetManager, SkeletonBinary, Skeleton, AnimationState, AnimationStateData, AtlasAttachmentLoader, Vector2 };
});

import { createPlayer } from '../src/art/spine/player';
import type { ChibiTarget } from '../src/art/SpineChibiArt';

let ioCallback: ((e: { target: Element; isIntersecting: boolean }[]) => void) | null = null;
beforeEach(() => {
  document.body.replaceChildren();   // earlier tests' figures leave the page, so their players stop drawing
  h.canvas = null; h.draws = 0; h.updates.length = 0; h.mixes.length = 0; h.parses = 0; h.binary.length = 0; h.atlases.length = 0; h.freed.length = 0; ioCallback = null;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof ioCallback) { ioCallback = cb; }
    observe() {} unobserve() {} disconnect() {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    return kind === '2d' ? ({ clearRect() {}, drawImage() {} } as unknown as CanvasRenderingContext2D) : null;
  } as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const SRC = { base: '/chibi', available: new Set(['v2_sd_01ichika_school']), noflip: new Set<string>() };
const target = (): ChibiTarget => {
  const host = document.createElement('span');
  const img = document.createElement('img');
  img.className = 'sd';
  host.append(img);
  document.body.append(host);
  return { host, img, size: 'sm', req: { name: '一歌', face: '', motion: '', mood: null, chibi: 'v2_sd_01ichika_school', side: 'l' } };
};
const tick = () => new Promise(r => setTimeout(r, 80));

test('骨架還在下載時 WebGL 掉了：播放器建立失敗（閱讀器維持靜態圖）', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.canvas!.dispatchEvent(new Event('webglcontextlost'));
  expect(h.freed).toEqual(['assets', 'renderer', 'context']);   // a lost context frees the rest at once
  h.binary[0].ok();
  await expect(p).rejects.toThrow(/context lost/);
});

test('骨架還在下載時離開頁面：立刻釋放 WebGL，播放器建立失敗；已離開的頁面不再建立', async () => {
  const ctrl = new AbortController();
  const p = createPlayer(SRC, new Map(), undefined, ctrl.signal);
  await Promise.resolve();
  ctrl.abort();
  expect(h.freed).toEqual(['assets', 'renderer', 'context']);
  h.binary[0].ok();
  await expect(p).rejects.toThrow(/page left/);
  expect(h.freed.length).toBe(3);                                // dispose is idempotent
  await expect(createPlayer(SRC, new Map(), undefined, ctrl.signal)).rejects.toThrow(/page left/);
});

test('骨架下載失敗：釋放 WebGL 後回報失敗', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].err('v2_sd_main.skel', 'HTTP 404');
  await expect(p).rejects.toThrow(/404/);
  expect(h.freed).toEqual(['assets', 'renderer', 'context']);
});

test('建立 renderer 失敗：已建立的 WebGL 也釋放', async () => {
  const mod = await import('@esotericsoftware/spine-webgl');
  const orig = mod.AssetManager;
  // AssetManager's constructor throwing stands in for any setup failure after the context exists.
  (mod as unknown as { AssetManager: unknown }).AssetManager = class { constructor() { throw new Error('setup failed'); } };
  try {
    await expect(createPlayer(SRC, new Map())).rejects.toThrow(/setup failed/);
    expect(h.freed).toEqual(['renderer', 'context']);
  } finally { (mod as unknown as { AssetManager: unknown }).AssetManager = orig; }
});

test('掉了之後再加的角色不載入；掉之前已換成動畫的，換回靜態圖', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const t = target();
  player.attach(t);
  await tick();
  expect(h.atlases).toEqual(['v2_sd_01ichika_school/sekai_atlas.atlas.txt']);
  ioCallback!([{ target: t.host, isIntersecting: true }]);
  await tick();
  expect(t.host.querySelector('canvas.sd')).not.toBeNull();
  expect(t.host.querySelector('img.sd')).toBeNull();
  expect(h.mixes).toEqual([0.2]);   // emotion -> idle crossfades instead of snapping

  h.canvas!.dispatchEvent(new Event('webglcontextlost'));
  expect(t.host.querySelector('img.sd')).toBe(t.img);
  expect(t.host.querySelector('canvas')).toBeNull();

  const later = target();
  player.attach({ ...later, req: { ...later.req, chibi: 'v2_sd_01ichika_school' } });
  await tick();
  expect(h.atlases.length).toBe(1);
  expect(later.host.querySelector('img.sd')).toBe(later.img);
});

test('沒有在清單裡的小人不載入', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const t = target();
  player.attach({ ...t, req: { ...t.req, chibi: 'v2_sd_02saki_school' } });
  await tick();
  expect(h.atlases).toEqual([]);
});

test('同一頁第二套服裝沿用第一套的骨架解析，不再解析一次', async () => {
  const p = createPlayer({ ...SRC, available: new Set(['v2_sd_01ichika_school', 'v2_sd_02saki_school']) }, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const a = target(), b = target();
  player.attach(a);
  player.attach({ ...b, req: { ...b.req, chibi: 'v2_sd_02saki_school' } });
  await tick();
  expect(h.atlases).toEqual(['v2_sd_01ichika_school/sekai_atlas.atlas.txt', 'v2_sd_02saki_school/sekai_atlas.atlas.txt']);
  expect(h.parses).toBe(1);
  ioCallback!([{ target: a.host, isIntersecting: true }, { target: b.host, isIntersecting: true }]);
  await tick();
  expect(b.host.querySelector('canvas.sd')).not.toBeNull();
});

test('服裝還沒上線：改用同角色已上線的另一套；同角色都沒有就顯示靜態圖', async () => {
  const p = createPlayer({ ...SRC, available: new Set(['v2_sd_01ichika_school']) }, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const a = target(), b = target();
  a.host.classList.add('wait'); b.host.classList.add('wait');
  player.attach({ ...a, req: { ...a.req, chibi: 'v2_sd_01ichika_casual' } });
  player.attach({ ...b, req: { ...b.req, name: '咲希', chibi: 'v2_sd_02saki_school' } });
  await tick();
  expect(h.atlases).toEqual(['v2_sd_01ichika_school/sekai_atlas.atlas.txt']);
  expect(a.host.classList.contains('wait')).toBe(true);    // still hidden: its animation is on the way
  expect(b.host.classList.contains('wait')).toBe(false);   // nothing to play: the static image shows
});

test('WebGL 掉了：換回靜態圖的人物不再隱藏', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const t = target();
  t.host.classList.add('wait');
  player.attach(t);
  await tick();
  h.canvas!.dispatchEvent(new Event('webglcontextlost'));
  expect(t.host.querySelector('img.sd')).toBe(t.img);
  expect(t.host.classList.contains('wait')).toBe(false);
});

// Zero-copy hand-over (OffscreenCanvas -> bitmaprenderer): jsdom has neither, so both are faked here.
function fakeHandOver(alpha: number, chromium = true) {
  const log = { transfers: 0, shown: 0, copies: 0 };
  class Off extends EventTarget { constructor(public width: number, public height: number) { super(); } transferToImageBitmap() { log.transfers++; return {}; } }
  class Bitmap { transferFromImageBitmap() { log.shown++; } }
  vi.stubGlobal('OffscreenCanvas', Off);
  vi.stubGlobal('ImageBitmapRenderingContext', Bitmap);
  if (chromium) vi.stubGlobal('navigator', { userAgentData: {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind === 'bitmaprenderer') return new Bitmap();
    // The 16px probe reads back what the hand-over showed; figure canvases only get drawImage in the 2D copy.
    const probe = this.width === 16;
    return { clearRect() {}, drawImage() { if (!probe) log.copies++; }, getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4).fill(alpha) }) };
  } as never);
  return log;
}
async function shown() {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  const t = target();
  player.attach(t);
  await tick();
  ioCallback!([{ target: t.host, isIntersecting: true }]);
  await tick();
  return { player, t };
}

test('瀏覽器支援時每一幀以 ImageBitmap 交給人物的畫布，不做 2D 複製', async () => {
  const log = fakeHandOver(255);
  const { player, t } = await shown();
  expect(h.canvas).toBeInstanceOf(OffscreenCanvas);
  expect(t.host.querySelector('canvas.sd')).not.toBeNull();
  expect(log.transfers).toBeGreaterThan(0);
  expect(log.shown).toBe(log.transfers);
  expect(log.copies).toBe(0);
  // The shared canvas takes the figure's size: the bitmap is the whole canvas.
  expect(h.canvas!.width).toBe(t.host.querySelector('canvas')!.width);
  player.dispose();
});

test('交出去的第一幀是空的：整頁改回 2D 複製，人物照樣畫出來', async () => {
  const log = fakeHandOver(0);
  const { player, t } = await shown();
  expect(log.transfers).toBe(1);
  expect(log.copies).toBeGreaterThan(0);
  expect(t.host.querySelector('canvas.sd')).not.toBeNull();
  expect(h.canvas!.width).toBeGreaterThan(t.host.querySelector('canvas')!.width);   // back to the largest figure's size
  player.dispose();
});

test('不是 Chromium（沒有 navigator.userAgentData）：維持 2D 複製，不走 ImageBitmap', async () => {
  const log = fakeHandOver(255, false);
  const { player, t } = await shown();
  expect(h.canvas).toBeInstanceOf(HTMLCanvasElement);
  expect(log.transfers).toBe(0);
  expect(log.copies).toBeGreaterThan(0);
  expect(t.host.querySelector('canvas.sd')).not.toBeNull();
  player.dispose();
});

test('效能模式（setFrozen）：人物進畫面時在表情動作的中段畫一次就停；關掉後繼續動', async () => {
  const p = createPlayer(SRC, new Map());
  await Promise.resolve();
  h.binary[0].ok();
  const player = await p;
  await tick(); await tick();                                    // let players of earlier tests notice their figures are gone
  h.draws = 0; h.updates.length = 0;
  player.setFrozen(true);
  const t = target();
  player.attach(t);
  await tick();
  ioCallback!([{ target: t.host, isIntersecting: true }]);
  await tick(); await tick();
  expect(t.host.querySelector('canvas.sd')).not.toBeNull();     // still the Spine chibi, not the stock image
  expect(h.draws).toBe(1);
  expect(h.updates).toEqual([1]);                                // half of the 2 s animation
  player.setFrozen(false);
  await tick(); await tick();
  expect(h.draws).toBeGreaterThan(1);
  const moving = h.draws;
  player.setFrozen(true);                                        // already on screen: one more frame, then held
  await tick(); await tick(); await tick();
  expect(h.draws).toBeLessThanOrEqual(moving + 2);
  const held = h.draws;
  await tick(); await tick();
  expect(h.draws).toBe(held);
  player.dispose();
});
