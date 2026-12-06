/*! Spine Runtimes (@esotericsoftware/spine-webgl, spine-core), bundled into this chunk.
 * Spine Runtimes License Agreement
 * Last updated July 28, 2023. Replaces all prior versions.
 *
 * Copyright (c) 2013-2023, Esoteric Software LLC
 *
 * Integration of the Spine Runtimes into software or otherwise creating
 * derivative works of the Spine Runtimes is permitted under the terms and
 * conditions of Section 2 of the Spine Editor License Agreement:
 * http://esotericsoftware.com/spine-editor-license
 *
 * Otherwise, it is permitted to integrate the Spine Runtimes into software or
 * otherwise create derivative works of the Spine Runtimes (collectively,
 * "Products"), provided that each user of the Products must obtain their own
 * Spine Editor license and redistribution of the Products in any form must
 * include this license and copyright notice.
 *
 * THE SPINE RUNTIMES ARE PROVIDED BY ESOTERIC SOFTWARE LLC "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL ESOTERIC SOFTWARE LLC BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES,
 * BUSINESS INTERRUPTION, OR LOSS OF USE, DATA, OR PROFITS) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THE
 * SPINE RUNTIMES, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *************************************************************************/
// The minifier drops the runtime's own header; the notice above (/*! is kept) is the copy its terms require.
// The only module that imports spine-webgl; SpineChibiArt loads it with a dynamic import after the first paint.
// One hidden WebGL canvas renders every chibi in turn and each frame goes to that figure's own canvas: iOS caps
// live WebGL contexts, so the page never holds more than one. Only figures on screen advance, at 30 fps.
// The frame is handed over as an ImageBitmap (OffscreenCanvas -> bitmaprenderer) where the browser can: drawImage
// from a WebGL canvas into a small 2D canvas reads the pixels back from the GPU on every frame, which was 21% of
// the main thread with three figures on screen and heated phones (owner's Pixel, 2026-12-06). Other browsers
// (see bitmapHandOver) keep the 2D copy.
import {
  AnimationState, AnimationStateData, AssetManager, AtlasAttachmentLoader, ManagedWebGLRenderingContext, SceneRenderer,
  Skeleton, SkeletonBinary, Vector2, type SkeletonData, type TextureAtlas,
} from '@esotericsoftware/spine-webgl';
import type { ArtSize } from '../CharacterArt';
import { MIX, mirrored, pickAnimations, startPose, type Kind } from '../chibiPose';
import { WAIT, type ChibiPlayer, type ChibiSource, type ChibiTarget } from '../SpineChibiArt';
import { reskin } from './reskin';

const SKELETON = 'v2_sd_main.skel';
const FPS = 30;
/** CSS width of each figure size (comic.css .cc .sd); the box keeps the static image's 160:136 aspect. */
const WIDTH: Record<ArtSize, number> = { sm: 120, md: 150, lg: 160 };
const ASPECT = 136 / 160;
/** Upper-body framing (spec 「大小」, to be tuned on the owner's phone): the top UPPER of the setup-pose height,
 *  starting HEADROOM above the head. */
export const UPPER = 0.85;
export const HEADROOM = 0.03;
/** How far into the emotion animation a frozen figure (效能模式) is drawn. */
const HOLD_AT = 0.5;

interface SetData { data: SkeletonData; stateData: AnimationStateData; pma: boolean; anims: string[] }
interface Figure {
  t: ChibiTarget; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | ImageBitmapRenderingContext; w: number; h: number;
  skeleton: Skeleton; state: AnimationState; pma: boolean;
  cam: { x: number; y: number; zoom: number };
  once: string; idle: string; shown: boolean; visible: boolean;
  /** Seconds into the emotion a frozen figure is drawn at; held: drawn and not redrawn while frozen. */
  hold: number; held: boolean;
}

const promise = <T>(f: (ok: (v: T) => void, err: (e: unknown) => void) => void) => new Promise<T>(f);
/** SpineChibiArt hides the static image while the animation loads; a figure that will not animate shows it. */
const reveal = (t: ChibiTarget) => t.host.classList.remove(WAIT);
const CHARACTER = /^v2_sd_\d{2}/;
/** Whether frames can leave the WebGL canvas as ImageBitmaps (no GPU read-back). Chromium only for now
 *  (navigator.userAgentData exists nowhere else): the hand-over was never run on a real iPhone, where the 2D copy
 *  is proven (owner 2026-12-06). Drop the userAgentData test once Safari is checked on a device. */
const bitmapHandOver = () => 'userAgentData' in navigator && typeof OffscreenCanvas === 'function'
  && 'transferToImageBitmap' in OffscreenCanvas.prototype && typeof ImageBitmapRenderingContext === 'function';

/** signal: the page's lifetime; abort frees the WebGL context even while the skeleton is still loading. */
export async function createPlayer(src: ChibiSource, kinds: Map<string, Kind>, framing = { upper: UPPER, headroom: HEADROOM }, signal?: AbortSignal): Promise<ChibiPlayer> {
  if (signal?.aborted) throw new Error('page left before the chibi player started');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W0 = Math.ceil(WIDTH.lg * dpr), H0 = Math.ceil(WIDTH.lg * ASPECT * dpr);
  const config = { alpha: true, premultipliedAlpha: true };
  let gl_canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  let made: ManagedWebGLRenderingContext | null = null;
  if (bitmapHandOver()) {
    // A browser may have OffscreenCanvas without WebGL on it (no context, or a throw): then the 2D copy is used.
    try { gl_canvas = new OffscreenCanvas(W0, H0); made = new ManagedWebGLRenderingContext(gl_canvas as unknown as HTMLCanvasElement, config); }
    catch { made = null; }
    if (!made?.gl) { gl_canvas = null; made = null; }
  }
  let bitmap = !!made;
  if (!gl_canvas || !made) {
    gl_canvas = document.createElement('canvas');
    gl_canvas.width = W0;
    gl_canvas.height = H0;
    // Throws without WebGL; SpineChibiArt then keeps the static images.
    made = new ManagedWebGLRenderingContext(gl_canvas, { ...config, preserveDrawingBuffer: true });
  }
  const context = made, glc = gl_canvas;
  const gl = context.gl;
  // Filled in below; dispose may run before either exists (a constructor that throws, an early abort).
  const parts: { renderer?: SceneRenderer; assets?: AssetManager } = {};

  let lost = false;
  let raf = 0;
  let io: IntersectionObserver | null = null;
  const figures: Figure[] = [];
  // Idempotent and registered right after the context exists: the page's abort, a lost context, a failed
  // skeleton load, a failed setup and SpineChibiArt all end here.
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    io?.disconnect();
    figures.length = 0;
    // Each step on its own: a throw in one must not keep the context alive.
    for (const step of [() => parts.assets?.dispose(), () => parts.renderer?.dispose(), () => gl.getExtension('WEBGL_lose_context')?.loseContext()]) {
      try { step(); } catch (e) { console.warn('chibi player cleanup', e); }
    }
  };
  // A lost context ends the player for this page: every figure goes back to its static image. Registered before
  // the first await so a loss during the skeleton download is not missed.
  glc.addEventListener('webglcontextlost', () => {
    lost = true;
    for (const f of figures.splice(0)) {
      if (f.canvas.parentNode) f.canvas.replaceWith(f.t.img);
      reveal(f.t);
    }
    dispose();
  });
  signal?.addEventListener('abort', dispose, { once: true });

  let renderer: SceneRenderer, assets: AssetManager;
  try {
    renderer = parts.renderer = new SceneRenderer(glc as HTMLCanvasElement, context, true);
    assets = parts.assets = new AssetManager(context, `${src.base}/`);
  } catch (e) { dispose(); throw e; }

  try {
    await promise<unknown>((ok, err) => assets.loadBinary(SKELETON, ok, (_p, e) => err(new Error(e))));
  } catch (e) { dispose(); throw e; }
  if (lost) { dispose(); throw new Error('chibi player ended while loading the skeleton (context lost or page left)'); }

  const sets = new Map<string, Promise<SetData>>();
  // The first costume parsed on this page; later costumes reuse it (reskin.ts). Lives and dies with this player.
  let base: SkeletonData | null = null;
  const setOf = (name: string) => {
    let p = sets.get(name);
    if (!p) {
      p = promise<TextureAtlas>((ok, err) => assets.loadTextureAtlas(`${name}/sekai_atlas.atlas.txt`, (_p, a) => ok(a), (_p, e) => err(new Error(e))))
        .then(atlas => {
          const data = (base && reskin(base, atlas))
            ?? new SkeletonBinary(new AtlasAttachmentLoader(atlas)).readSkeletonData(assets.require(SKELETON) as Uint8Array);
          base ??= data;
          const stateData = new AnimationStateData(data);
          stateData.defaultMix = MIX;
          return { data, stateData, pma: atlas.pages[0]?.pma ?? true, anims: data.animations.map(a => a.name) };
        });
      sets.set(name, p);
    }
    return p;
  };

  const observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      const f = figures.find(x => x.canvas === e.target || x.t.host === e.target);
      if (f) f.visible = e.isIntersecting;
    }
    kick();
  });
  io = observer;

  // The hand-over is checked once, on the first frame of the page: a browser where it shows nothing (untested
  // engines) goes back to the 2D copy for every figure instead of leaving empty boxes.
  let proven = false;
  const drawn = (c: HTMLCanvasElement): boolean => {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 16;
    const x = probe.getContext('2d');
    if (!x) return false;
    x.drawImage(c, 0, 0, 16, 16);
    return x.getImageData(0, 0, 16, 16).data.some((v, i) => i % 4 === 3 && v > 0);
  };
  /** Gives the figure a 2D canvas and repaints it; later figures get one in attach. Always true. */
  const fallBack = (f: Figure): true => {
    bitmap = false;
    glc.width = W0;   // the 2D copy reads each figure from the bottom of a canvas big enough for the largest
    glc.height = H0;
    for (const g of figures) {
      const canvas = g.canvas.cloneNode() as HTMLCanvasElement, ctx = canvas.getContext('2d');
      if (!ctx) continue;
      if (g.canvas.parentNode) g.canvas.replaceWith(canvas);
      g.canvas = canvas;
      g.ctx = ctx;
    }
    frame(f);
    return true;
  };

  function frame(f: Figure) {
    // Handed-over bitmaps are the whole canvas, so it takes the figure's size (sizes rarely mix on one screen).
    if (bitmap && (glc.width !== f.w || glc.height !== f.h)) { glc.width = f.w; glc.height = f.h; }
    gl.viewport(0, 0, f.w, f.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const cam = renderer.camera;
    cam.setViewport(f.w, f.h);
    cam.position.set(f.cam.x, f.cam.y, 0);
    cam.zoom = f.cam.zoom;
    renderer.begin();
    renderer.drawSkeleton(f.skeleton, f.pma);
    renderer.end();
    if (bitmap && f.ctx instanceof ImageBitmapRenderingContext) {
      f.ctx.transferFromImageBitmap((glc as OffscreenCanvas).transferToImageBitmap());
      if (!proven) proven = drawn(f.canvas) || fallBack(f);
      return;
    }
    const ctx = f.ctx as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, f.w, f.h);
    // WebGL's origin is bottom-left: the viewport sits at the bottom of the shared canvas.
    ctx.drawImage(glc, 0, glc.height - f.h, f.w, f.h, 0, 0, f.w, f.h);
  }

  let last = 0;
  // 效能模式: each figure is drawn once when it first comes on screen and then left alone, so nothing renders
  // while the reader reads. The animation loop was the load that heated phones (owner's Pixel, 2026-12-06).
  let frozen = false;
  function tick(now: number) {
    raf = 0;
    if (lost) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    if (!last || now - last >= 1000 / FPS - 2) {
      last = now;
      for (let i = figures.length - 1; i >= 0; i--) {
        const f = figures[i];
        if (!f.t.host.isConnected) { observer.unobserve(f.t.host); figures.splice(i, 1); continue; }
        if (!f.visible || (frozen && f.held)) continue;
        if (!f.shown) {
          // First time on screen: play the line's emotion once, then loop the idle (owner 2026-11-18).
          startPose(f.state, f);
          f.shown = true;
          if (frozen) f.state.update(f.hold);
        } else if (!frozen) f.state.update(dt);
        f.held = frozen;
        f.state.apply(f.skeleton);
        f.skeleton.updateWorldTransform();
        frame(f);
        if (f.canvas.parentNode !== f.t.host) f.t.img.replaceWith(f.canvas);
      }
    }
    if (figures.some(f => f.visible && !(frozen && f.held))) raf = requestAnimationFrame(tick);
    else last = 0;
  }
  const kick = () => { if (!raf && !lost) raf = requestAnimationFrame(tick); };
  /** The requested set, else another deployed costume of the same character (the lane fetches a few sets an
   *  hour; a costume not here yet should not leave the old static image in an animated page). */
  const pick = (want: string): string | undefined => {
    if (src.available.has(want)) return want;
    const who = CHARACTER.exec(want)?.[0];
    return who ? [...src.available].filter(n => n.startsWith(who)).sort()[0] : undefined;
  };

  return {
    dispose,
    setFrozen(on) {
      frozen = on;
      if (!on) for (const f of figures) f.held = false;
      kick();
    },
    attach(t) {
      const chibi = pick(t.req.chibi);
      if (lost || !chibi) { reveal(t); return; }
      setOf(chibi).then(set => {
        if (lost || !t.host.isConnected) { reveal(t); return; }
        const w = Math.round(WIDTH[t.size] * dpr), h = Math.round(WIDTH[t.size] * ASPECT * dpr);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.className = 'sd';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', t.img.alt);
        const ctx = bitmap ? canvas.getContext('bitmaprenderer') : canvas.getContext('2d');
        if (!ctx) { reveal(t); return; }
        const skeleton = new Skeleton(set.data);
        if (mirrored(t.req.side, chibi, src.noflip)) skeleton.scaleX = -1;
        skeleton.setToSetupPose();
        skeleton.updateWorldTransform();
        const off = new Vector2(), size = new Vector2();
        skeleton.getBounds(off, size, []);
        const cropH = size.y * framing.upper;
        const top = off.y + size.y * (1 + framing.headroom);
        const { once, idle } = pickAnimations(set.anims, chibi, t.req.motion, t.req.mood, kinds);
        const f: Figure = {
          t, canvas, ctx, w, h, skeleton, state: new AnimationState(set.stateData), pma: set.pma,
          cam: { x: off.x + size.x / 2, y: top - cropH / 2, zoom: cropH / h }, once, idle, shown: false, visible: false,
          hold: (set.data.animations.find(a => a.name === once)?.duration ?? 0) * HOLD_AT, held: false,
        };
        figures.push(f);
        observer.observe(t.host);
      }, err => {
        reveal(t);
        if (!lost) console.warn(`chibi ${chibi} failed to load; keeping the static image`, err);
      });
    },
  };
}
