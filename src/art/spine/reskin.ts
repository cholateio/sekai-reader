// Every chibi costume shares one skeleton file; only the atlas differs. Parsing it per costume kept ~27 MB per
// costume alive (measured 218 MB for 8), so after the first costume the page reuses that parse: same bones, slots
// and Animation objects, new skin attachments bound to the costume's own atlas regions (measured 29 MB for 8).
// Type-only spine imports: player.ts stays the one module that pulls in the runtime.
import type { Attachment, MeshAttachment, RegionAttachment, SkeletonData, Skin, TextureAtlas } from '@esotericsoftware/spine-webgl';

type Textured = (RegionAttachment | MeshAttachment) & { sequence: unknown };
const textured = (a: Attachment): a is Textured => 'region' in a;
const isMesh = (a: Textured): a is MeshAttachment & { sequence: unknown } => 'newLinkedMesh' in a;

/**
 * `base` re-dressed in `atlas`, or null when it uses image sequences (none in today's skeleton), whose regions
 * this does not rebind: the caller then parses the skeleton for this atlas. Throws for a region the atlas lacks,
 * as the runtime's own loader does.
 * Meshes are linked copies: they share the base's vertices and keep its `timelineAttachment`, which is what the
 * shared deform timelines match on (spine-core Animation.js, DeformTimeline.apply).
 */
export function reskin(base: SkeletonData, atlas: TextureAtlas): SkeletonData | null {
  for (const s of base.skins) for (const e of s.getAttachments()) if (textured(e.attachment) && e.attachment.sequence) return null;
  const skins = base.skins.map(s => {
    const c: Skin = new (s.constructor as new (name: string) => Skin)(s.name);
    c.bones = s.bones;
    c.constraints = s.constraints;
    for (const e of s.getAttachments()) {
      let a = e.attachment;
      if (textured(a)) {
        const region = atlas.findRegion(a.path);
        if (!region) throw new Error(`Region not found in atlas: ${a.path} (attachment: ${a.name})`);
        const copy = isMesh(a) ? a.newLinkedMesh() : a.copy() as RegionAttachment;
        copy.region = region;
        copy.updateRegion();
        a = copy;
      }
      c.setAttachment(e.slotIndex, e.name, a);
    }
    return c;
  });
  const data: SkeletonData = Object.assign(Object.create(Object.getPrototypeOf(base)), base);
  data.skins = skins;
  data.defaultSkin = base.defaultSkin ? skins[base.skins.indexOf(base.defaultSkin)] : null;
  return data;
}
