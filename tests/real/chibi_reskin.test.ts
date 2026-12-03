// reskin on the real chibi skeleton: costumes dressed from the first costume's parse pose, deform and texture exactly
// like their own parse. Skips without the fetched chibis (assets/ is git-ignored).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import {
  AnimationState, AnimationStateData, AtlasAttachmentLoader, FakeTexture, MeshAttachment, RegionAttachment, Skeleton,
  SkeletonBinary, TextureAtlas, type SkeletonData, type TextureAtlasRegion,
} from '@esotericsoftware/spine-core';
import { describe, expect, test } from 'vitest';
import { MIX } from '../../src/art/chibiPose';
import { reskin } from '../../src/art/spine/reskin';

const DIR = 'assets/raw/chibi';
const SKEL = `${DIR}/v2_sd_main.skel`;
const sets = existsSync(SKEL) ? readdirSync(DIR).filter(n => existsSync(`${DIR}/${n}/sekai_atlas.atlas.txt`)) : [];

describe.skipIf(sets.length < 2)('真實小人換裝（素材不在 repo 時跳過）', () => {
  const skel = sets.length ? new Uint8Array(readFileSync(SKEL)) : new Uint8Array();
  const atlasOf = (n: string) => {
    const a = new TextureAtlas(readFileSync(`${DIR}/${n}/sekai_atlas.atlas.txt`, 'utf8'));
    for (const p of a.pages) p.setTexture(new FakeTexture({} as HTMLImageElement));
    return a;
  };
  const parse = (n: string) => new SkeletonBinary(new AtlasAttachmentLoader(atlasOf(n))).readSkeletonData(skel);

  /** Emotion once then idle (as startPose plays them), cut to a third animation mid-way, optionally mirrored. */
  function film(d: SkeletonData, once: string, idle: string, cut: string, flip: boolean): unknown[] {
    const sk = new Skeleton(d);
    if (flip) sk.scaleX = -1;
    sk.setToSetupPose();
    const sd = new AnimationStateData(d);
    sd.defaultMix = MIX;
    const st = new AnimationState(sd);
    st.setAnimation(0, once, false);
    st.addAnimation(0, idle, true, 0);
    const out: unknown[] = [], wv: number[] = [];
    for (let f = 0; f < 60; f++) {
      if (f === 40) st.setAnimation(0, cut, true);
      st.update(1 / 10);
      st.apply(sk);
      sk.updateWorldTransform();
      for (const s of sk.drawOrder) {
        const a = s.attachment;
        out.push(s.data.index, a?.name ?? null, s.color.r, s.color.g, s.color.b, s.color.a);
        if (a instanceof RegionAttachment) { a.computeWorldVertices(s, wv, 0, 2); out.push(...wv.slice(0, 8), ...Array.from(a.uvs), (a.region as TextureAtlasRegion).name); }
        if (a instanceof MeshAttachment) { a.computeWorldVertices(s, 0, a.worldVerticesLength, wv, 0, 2); out.push(...wv.slice(0, a.worldVerticesLength), ...Array.from(a.uvs), (a.region as TextureAtlasRegion).name); }
      }
    }
    return out;
  }

  test('幾套服裝 × 幾組動作，換裝與各自解析逐格相同', () => {
    const base = parse(sets[0]);
    const names = base.animations.map(a => a.name);
    const pick = (re: RegExp) => { const n = names.find(x => re.test(x)); if (!n) throw new Error(`no animation ${re}`); return n; };
    const cases: [string, string, string][] = [
      [pick(/^v2_w_cute_laugh\d+_f$/), pick(/^v2_w_cute_idle\d+_f$/), pick(/^v2_w_cool_talk\d+_f$/)],
      [pick(/^v2_m_normal_surprise\d+_f$/), pick(/^v2_m_normal_idle\d+_f$/), pick(/^v2_m_normal_angry\d+_f$/)],
    ];
    const step = Math.max(1, Math.floor(sets.length / 5));
    for (const n of sets.slice(1).filter((_, i) => i % step === 0)) {
      const dressed = reskin(base, atlasOf(n))!, own = parse(n);
      expect(dressed.animations).toBe(base.animations);
      cases.forEach(([once, idle, cut], i) => expect(film(dressed, once, idle, cut, i % 2 === 1)).toEqual(film(own, once, idle, cut, i % 2 === 1)));
    }
  });
});
