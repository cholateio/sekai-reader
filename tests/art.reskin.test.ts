// reskin against the real spine runtime, on an original two-attachment skeleton (no game assets): a costume built
// from the first costume's parse must pose, deform and texture exactly like its own parse.
import {
  AnimationState, AnimationStateData, AtlasAttachmentLoader, FakeTexture, MeshAttachment, RegionAttachment, Skeleton,
  SkeletonJson, TextureAtlas, type SkeletonData, type TextureAtlasRegion,
} from '@esotericsoftware/spine-core';
import { expect, test } from 'vitest';
import { reskin } from '../src/art/spine/reskin';

const SKELETON = {
  skeleton: { spine: '4.1.23' },
  bones: [{ name: 'root' }, { name: 'arm', parent: 'root', length: 20 }],
  slots: [{ name: 'body', bone: 'root', attachment: 'body' }, { name: 'hand', bone: 'arm', attachment: 'hand' }],
  skins: [{
    name: 'default',
    attachments: {
      body: { body: { width: 16, height: 16 } },
      hand: { hand: { type: 'mesh', uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], vertices: [0, 0, 10, 0, 0, 10], hull: 3, width: 16, height: 16 } },
    },
  }],
  animations: {
    wave: {
      bones: { arm: { rotate: [{ time: 0, value: 0 }, { time: 1, value: 90 }] } },
      attachments: { default: { hand: { hand: { deform: [{ time: 0 }, { time: 1, vertices: [5, 5, 5, 5, 5, 5] }] } } } },
    },
  },
};
const atlas = (body: string, hand: string) => {
  const a = new TextureAtlas(`page.png\nsize: 64,64\nfilter: Linear,Linear\nbody\nbounds: ${body}\nhand\nbounds: ${hand}\n`);
  for (const p of a.pages) p.setTexture(new FakeTexture({} as HTMLImageElement));
  return a;
};
const parse = (a: TextureAtlas) => new SkeletonJson(new AtlasAttachmentLoader(a)).readSkeletonData(SKELETON);

/** World vertices, uvs and region of every attachment over 30 frames of `wave`, mixed in from the setup pose. */
function film(d: SkeletonData): unknown[] {
  const sk = new Skeleton(d);
  sk.setToSetupPose();
  const sd = new AnimationStateData(d);
  sd.defaultMix = 0.2;
  const st = new AnimationState(sd);
  st.setAnimation(0, 'wave', true);
  const out: unknown[] = [], wv: number[] = [];
  for (let f = 0; f < 30; f++) {
    st.update(1 / 15);
    st.apply(sk);
    sk.updateWorldTransform();
    for (const s of sk.slots) {
      const a = s.attachment;
      if (a instanceof RegionAttachment) { a.computeWorldVertices(s, wv, 0, 2); out.push(...wv.slice(0, 8), ...Array.from(a.uvs), (a.region as TextureAtlasRegion).name); }
      if (a instanceof MeshAttachment) { a.computeWorldVertices(s, 0, a.worldVerticesLength, wv, 0, 2); out.push(...wv.slice(0, 6), ...Array.from(a.uvs), (a.region as TextureAtlasRegion).name, s.deform.length); }
    }
  }
  return out;
}

const FIRST = atlas('0,0,16,16', '16,0,16,16');
const OTHER = atlas('32,32,16,16', '0,48,16,16');

test('換裝後的姿勢、網格變形與貼圖座標，和該服裝自己解析的結果相同', () => {
  const base = parse(FIRST);
  const before = film(base);
  const dressed = reskin(base, OTHER)!;
  expect(film(dressed)).toEqual(film(parse(OTHER)));
  expect(film(dressed)).not.toEqual(before);   // the other atlas really moved the uvs
  expect(film(base)).toEqual(before);          // the base costume is untouched
});

test('動作與骨架資料共用，不再各存一份', () => {
  const base = parse(FIRST);
  const dressed = reskin(base, OTHER)!;
  expect(dressed.animations).toBe(base.animations);
  expect(dressed.bones).toBe(base.bones);
  expect(dressed.defaultSkin).not.toBe(base.defaultSkin);
});

test('圖集缺少某個圖塊：和執行環境的載入器一樣丟錯', () => {
  const partial = new TextureAtlas('page.png\nsize: 64,64\nfilter: Linear,Linear\nbody\nbounds: 0,0,16,16\n');
  expect(() => reskin(parse(FIRST), partial)).toThrow(/Region not found.*hand/);
});

test('用到圖片序列的骨架不換裝，交回呼叫端自己解析', () => {
  const base = parse(FIRST);
  (base.defaultSkin!.getAttachment(1, 'hand') as MeshAttachment).sequence = {} as never;
  expect(reskin(base, OTHER)).toBeNull();
});
