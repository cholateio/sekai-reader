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
// One hidden WebGL canvas renders every chibi in turn and each frame is copied into that figure's own 2D canvas:
// iOS caps live WebGL contexts, so the page never holds more than one. Only figures on screen advance, at 30 fps.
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

interface SetData { data: SkeletonData; stateData: AnimationStateData; pma: boolean; anims: string[] }
interface Figure {
  t: ChibiTarget; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; w: number; h: number;
  skeleton: Skeleton; state: AnimationState; pma: boolean;
  cam: { x: number; y: number; zoom: number };
  once: string; idle: string; shown: boolean; visible: boolean;
}

const promise = <T>(f: (ok: (v: T) => void, err: (e: unknown) => void) => void) => new Promise<T>(f);
/** SpineChibiArt hides the static image while the animation loads; a figure that will not animate shows it. */
const reveal = (t: ChibiTarget) => t.host.classList.remove(WAIT);
const CHARACTER = /^v2_sd_\d{2}/;

/** signal: the page's lifetime; abort frees the WebGL context even while the skeleton is still loading. */
export async function createPlayer(src: ChibiSource, kinds: Map<string, Kind>, framing = { upper: UPPER, headroom: HEADROOM }, signal?: AbortSignal): Promise<ChibiPlayer> {
  if (signal?.aborted) throw new Error('page left before the chibi player started');
  const gl_canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  gl_canvas.width = Math.ceil(WIDTH.lg * dpr);
  gl_canvas.height = Math.ceil(WIDTH.lg * ASPECT * dpr);
  // Throws without WebGL; SpineChibiArt then keeps the static images.
  const context = new ManagedWebGLRenderingContext(gl_canvas, { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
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
  gl_canvas.addEventListener('webglcontextlost', () => {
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
    renderer = parts.renderer = new SceneRenderer(gl_canvas, context, true);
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

  function frame(f: Figure) {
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
    f.ctx.clearRect(0, 0, f.w, f.h);
    // WebGL's origin is bottom-left: the viewport sits at the bottom of the shared canvas.
    f.ctx.drawImage(gl_canvas, 0, gl_canvas.height - f.h, f.w, f.h, 0, 0, f.w, f.h);
  }

  let last = 0;
  function tick(now: number) {
    raf = 0;
    if (lost) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    if (!last || now - last >= 1000 / FPS - 2) {
      last = now;
      for (let i = figures.length - 1; i >= 0; i--) {
        const f = figures[i];
        if (!f.t.host.isConnected) { observer.unobserve(f.t.host); figures.splice(i, 1); continue; }
        if (!f.visible) continue;
        if (!f.shown) {
          // First time on screen: play the line's emotion once, then loop the idle (owner 2026-11-18).
          startPose(f.state, f);
          f.shown = true;
        } else f.state.update(dt);
        f.state.apply(f.skeleton);
        f.skeleton.updateWorldTransform();
        frame(f);
        if (f.canvas.parentNode !== f.t.host) f.t.img.replaceWith(f.canvas);
      }
    }
    if (figures.some(f => f.visible)) raf = requestAnimationFrame(tick);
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
        const ctx = canvas.getContext('2d');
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
