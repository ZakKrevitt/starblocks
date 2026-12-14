import { z } from 'zod';
import { checkPlan } from './worldshop-plan-check';
import { pick, sentence } from './shop-spec';
import { SIZES, normalizeWorld, worldPrefix, worldSlug, type WorldSpec } from './worldshop';

// WorldShop's second and third stages. The scene plan is AnyScene's `Plan` (endpoint/schema.py at
// github.com/apekshik/anyscene, copied field for field below so plan.json also fits its hosted
// endpoint), drawn up by the director from the spec and the picked concept. Prop references are one
// image per generated asset with AnyScene's exact scan template (SKILL.md step 4). Everything that
// must hold (ids, asset keys, positions inside the room, which assets are drawn) is fixed here.

// ---- AnyScene's Plan (endpoint/schema.py) ---------------------------------------------------------
// Metres, Z up. Origin = floor at the room's front-left corner seen from the entrance: X right along
// the front wall, Y into the room. Walls: front (y=0), back (y=depth), left (x=0), right (x=width).
// rot 0 = object faces -Y.

const Source = z.enum(['reference', 'invented']);
const Wall = z.enum(['front', 'back', 'left', 'right']);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const RoomSchema = z.object({ width: z.number(), depth: z.number(), height: z.number() });
export const OpeningSchema = z.object({
  wall: Wall,
  kind: z.enum(['door', 'window', 'shopfront', 'opening']),
  center: z.number(),
  width: z.number(),
  height: z.number(),
  sill: z.number().default(0),
});
export const OBJECT_CATEGORIES = ['structure', 'furniture', 'fixture', 'prop', 'clutter', 'decal', 'signage'] as const;
export const SceneObjectSchema = z.object({
  id: z.string(),
  label: z.string(),
  asset: z.string().default(''),
  category: z.enum(OBJECT_CATEGORIES),
  x: z.number(),
  y: z.number(),
  z: z.number().default(0),
  w: z.number(),
  d: z.number(),
  h: z.number(),
  rot: z.number().default(0),
  source: Source,
  generate: z.boolean(),
  prompt: z.string().default(''),
  material: z.string().default(''),
  crop: z.array(z.number()).length(4).nullable().default(null),
});
export const LightSchema = z.object({
  id: z.string(),
  kind: z.enum(['practical', 'neon', 'window', 'street', 'screen', 'fire', 'fill']),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  color: hex,
  power: z.enum(['low', 'medium', 'high']),
  attached_to: z.string().default(''),
  source: Source,
});
export const CameraSchema = z.object({
  position: z.array(z.number()).length(3),
  look_at: z.array(z.number()).length(3),
  lens_mm: z.number(),
});
export const PlanSchema = z.object({
  name: z.string(),
  summary: z.string(),
  setting: z.enum(['interior', 'semi_outdoor', 'exterior']),
  time_of_day: z.string(),
  mood: z.array(z.string()),
  palette: z.array(hex),
  room: RoomSchema,
  openings: z.array(OpeningSchema),
  objects: z.array(SceneObjectSchema),
  lights: z.array(LightSchema),
  reference_camera: CameraSchema,
  notes: z.array(z.string()),
});
export type Plan = z.infer<typeof PlanSchema>;
export type SceneObject = z.infer<typeof SceneObjectSchema>;

// ---- WorldShop's stored plan ---------------------------------------------------------------------

export const MAX_OBJECTS = 120;
export const DEPTHS = ['heroes', 'all'] as const;
export type PropDepth = (typeof DEPTHS)[number];
/** All props is the default, matching MachineShop's Full (docs/prd/worldshop.md). */
export const DEFAULT_DEPTH: PropDepth = 'all';

/**
 * The plan as WorldShop stores it: AnyScene's Plan untouched, plus which assets are heroes (for the
 * Heroes only depth). Heroes stay outside the Plan so plan.json is exactly AnyScene's format.
 */
export const WorldPlanSchema = z.object({
  plan: PlanSchema,
  heroes: z.array(z.string()).max(MAX_OBJECTS),
  basedOn: z.enum(['director', 'user']),
  /** What the free plan check moved when the plan was last proposed or saved (src/lib/worldshop-plan-check.ts). */
  check: z
    .object({
      moved: z.array(z.object({ id: z.string(), label: z.string(), dx: z.number(), dy: z.number(), clearOf: z.string(), with: z.string().optional(), turned: z.boolean().optional() })),
      camera: z.boolean(),
      cameraStuck: z.boolean().optional(),
    })
    .optional(),
});
export type WorldPlan = z.infer<typeof WorldPlanSchema>;

const snake = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48);
const round = (n: number, places = 3) => Math.round(n * 10 ** places) / 10 ** places;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

/** The room the spec asks for, in Plan form. */
export const specRoom = (spec: WorldSpec) => {
  const size = pick(SIZES, spec.size);
  return { width: size.width, depth: size.depth, height: size.height };
};

/**
 * Fixes a plan instead of trusting it: kebab-case name; unique snake_case ids; every generated
 * object has an asset key (its id when none was given) and a prompt, every scripted one a material
 * and no asset; sizes positive; footprints inside the room; a room within half to one and a half
 * times the spec's size. Heroes are only assets that exist and are generated.
 */
/** The smallest WorldShop size whose room range (half to one and a half times) holds this room. */
export function sizeForRoom(room: { width: number; depth: number }): WorldSpec['size'] {
  return (SIZES.find((s) => s.width * 1.5 >= room.width && s.depth * 1.5 >= room.depth) ?? SIZES[SIZES.length - 1]).id;
}

/** The larger of two sizes. */
export function largerSize(a: WorldSpec['size'], b: WorldSpec['size']): WorldSpec['size'] {
  const rank = (id: string) => SIZES.findIndex((s) => s.id === id);
  return rank(a) >= rank(b) ? a : b;
}

export function normalizePlan(input: WorldPlan, spec: WorldSpec): WorldPlan {
  const s = normalizeWorld(spec);
  const want = specRoom(s);
  const p = input.plan;
  const room = {
    width: round(clamp(p.room.width, want.width * 0.5, want.width * 1.5), 2),
    depth: round(clamp(p.room.depth, want.depth * 0.5, want.depth * 1.5), 2),
    height: round(clamp(p.room.height, 2, Math.max(3, want.height * 1.5)), 2),
  };
  const seen = new Set<string>();
  const unique = (base: string) => {
    let id = base || 'object';
    for (let n = 2; seen.has(id); n++) id = `${base}_${n}`;
    seen.add(id);
    return id;
  };
  const objects = p.objects.slice(0, MAX_OBJECTS).map((o): SceneObject => {
    const id = unique(snake(o.id) || snake(o.label));
    const w = round(clamp(o.w, 0.02, room.width));
    const d = round(clamp(o.d, 0.02, room.depth));
    const label = o.label.trim().slice(0, 80) || id.replace(/_/g, ' ');
    return {
      ...o,
      id,
      label,
      asset: o.generate ? snake(o.asset) || id : '',
      x: round(clamp(o.x, 0, room.width)),
      y: round(clamp(o.y, 0, room.depth)),
      z: round(clamp(o.z, 0, room.height)),
      w,
      d,
      h: round(clamp(o.h, 0.005, room.height)),
      rot: round(((o.rot % 360) + 360) % 360, 1),
      prompt: o.generate ? (o.prompt.trim() || sentence(label)).slice(0, 600) : '',
      material: o.generate ? '' : (o.material.trim() || 'plain matte painted surface').slice(0, 200),
      crop: o.crop && o.crop.every((n) => n >= 0 && n <= 1) ? o.crop.map((n) => round(n)) : null,
    };
  });
  const assets = new Set(objects.filter((o) => o.generate).map((o) => o.asset));
  const objectIds = new Set(objects.map((o) => o.id));
  const plan: Plan = {
    ...p,
    name: worldSlug(s) || p.name,
    room,
    objects,
    openings: p.openings.map((o) => ({ ...o, center: round(clamp(o.center, 0, o.wall === 'front' || o.wall === 'back' ? room.width : room.depth)) })),
    lights: p.lights.map((l) => ({
      ...l,
      id: snake(l.id) || 'light',
      x: round(clamp(l.x, 0, room.width)),
      y: round(clamp(l.y, 0, room.depth)),
      z: round(clamp(l.z, 0, room.height)),
      attached_to: objectIds.has(l.attached_to) ? l.attached_to : '',
    })),
  };
  // The free plan check: no solid objects overlapping, the reference camera in open floor.
  const checked = checkPlan(PlanSchema.parse(plan));
  return { plan: checked.plan, heroes: [...new Set(input.heroes.map(snake))].filter((h) => assets.has(h)), basedOn: input.basedOn, check: checked.check };
}

/** One generated asset: identical objects share a key and are drawn once. */
export type Asset = { key: string; label: string; prompt: string; category: SceneObject['category']; h: number; dims: [number, number, number]; count: number; hero: boolean };

/** Every generated asset of a plan, in plan order, heroes first. */
export function planAssets(wp: WorldPlan): Asset[] {
  const out = new Map<string, Asset>();
  for (const o of wp.plan.objects) {
    if (!o.generate) continue;
    const a = out.get(o.asset);
    if (a) a.count += 1;
    else out.set(o.asset, { key: o.asset, label: o.label, prompt: o.prompt, category: o.category, h: o.h, dims: [o.w, o.d, o.h], count: 1, hero: wp.heroes.includes(o.asset) });
  }
  const list = [...out.values()];
  return [...list.filter((a) => a.hero), ...list.filter((a) => !a.hero)];
}

/** The assets a depth draws. */
export const assetsFor = (wp: WorldPlan, depth: PropDepth) => planAssets(wp).filter((a) => depth === 'all' || a.hero);

// ---- Prompts --------------------------------------------------------------------------------------

/** AnyScene's scan template, SKILL.md step 4: "This is the exact text the reference scenes used." */
export const SCAN_TEMPLATE =
  'No real-world brand names or logos. Product reference photograph for 3D scanning. The entire object fully visible and centered, three-quarter front view from slightly above, plain seamless light-grey background, soft even diffuse studio lighting, no harsh shadows, no other objects, no hands, realistic used and worn condition, sharp focus, true-to-life materials.';

/** A prop reference prompt: the asset's own one-object description, then the scan template. */
export const propPrompt = (asset: Pick<Asset, 'prompt'>) => `${sentence(asset.prompt)} ${SCAN_TEMPLATE}`;

/** Concept variations: AnyScene step 2 makes a wide shot and a detail shot; WorldShop makes two of each. */
export const CONCEPT_VARIATIONS = 2;
export type ConceptShot = 'wide' | 'detail';
export const SHOT_NAMES: Record<ConceptShot, string> = { wide: 'wide', detail: 'detail' };
export const variationLetter = (v: number) => String.fromCharCode(64 + v);

const NO_MARKS = 'No people. No captions, text overlays or watermark; any signage uses invented names, never a real brand.';

/** The prompt for one concept shot. The detail is drawn from its variation's wide shot as image 1. */
export function conceptPrompt(spec: WorldSpec, shot: ConceptShot): string {
  const s = normalizeWorld(spec);
  const job =
    shot === 'wide'
      ? [
          'A wide cinematic concept photograph of this place, from near the entrance at eye height (about 1.6 m) with a 24 mm lens, showing most of the space: its layout, furniture, clutter, surfaces and every light source.',
          'Photoreal, natural film grade, believable and specific to this place.',
          NO_MARKS,
        ]
      : [
          'Image 1 is the approved wide shot of this place.',
          'A detail photograph inside the same place: a close view (about 50 mm) of one dense, characterful corner or work surface and the props on it.',
          'The same light, palette, materials, condition and era as image 1; it must read as the same room.',
          NO_MARKS,
        ];
  return `${worldPrefix(s)}\n\n${job.join(' ')}`;
}

// ---- The director's plan ----------------------------------------------------------------------------

export const PlanAnswerSchema = z.object({ plan: PlanSchema, heroes: z.array(z.string()).max(MAX_OBJECTS) });

export const PLAN_INSTRUCTIONS = [
  'You are the art department for a 3D scene builder (AnyScene). You get the world spec, its brief and the approved concept images (image 1 is the main reference).',
  'Write the scene plan: the room, its openings, every object, the practical lights and the reference camera for image 1.',
  'Coordinates: metres, Z up. The origin is the floor at the front-left corner seen from the entrance; X runs right along the front wall (y = 0), Y runs into the room, Z up. rot 0 means the object faces the entrance (-Y). x and y are footprint centres; z is the base height (0 on the floor, higher for something on a counter).',
  'Use the room size the spec gives unless the images clearly show otherwise. Real places are small and dense: fill them the way the concept does.',
  'Tiers, from AnyScene: furniture and architecture that is simple and exact (walls, counters, shelving, boxes, cables, paper, glass panes, signage text) is scripted: generate false, with a material described as a texture. Anything with character (appliances, tools, electronics, crockery, food, bins, lamps) is generated: generate true, with a prompt describing one object, its condition and its materials, never a brand name.',
  'Identical objects (a row of stools, matching mugs) share one asset key so they are generated once; every distinct design gets its own key. Give real heights (h) and real footprints (w, d).',
  'heroes: the 3 to 8 generated asset keys that most define this place and that the camera will dwell on.',
  'Lights are only the fixtures that would really be there; colours as hex. palette: 3 to 6 hex colours from the concept. crop: where an object appears in image 1 as [x0, y0, x1, y1] fractions, or null. notes: what you invented beyond the images.',
].join(' ');

// ---- Review checklists --------------------------------------------------------------------------------

export function conceptChecklist(shot: ConceptShot): string[] {
  return shot === 'wide'
    ? ['a wide view of one believable real place', 'the layout, furniture and light sources are readable', 'no people', 'no captions, watermark or real brand names or logos']
    : ['a close detail of the same place as image 2 (same light, palette and materials)', 'dense, specific props on a surface', 'no people', 'no captions, watermark or real brand names or logos'];
}

export const PROP_CHECKLIST = [
  'exactly one object, the one described, fully visible and centred, nothing cropped',
  'three-quarter front view from slightly above',
  'plain seamless light-grey background, no other objects, no hands',
  'no real brand names, logos or readable trademark text anywhere on the object',
];

/**
 * A prop reference's checklist: the fixed items plus its own row in the plan, so the director also
 * fails a picture of the wrong thing or the wrong kind of object for its size (owner report,
 * 23 November 2026: a vending machine, a pack of cans and a freezer came back wrong).
 */
export function propChecklist(asset: Pick<Asset, 'label' | 'prompt' | 'dims' | 'count'>): string[] {
  const [w, d, h] = asset.dims;
  return [
    ...PROP_CHECKLIST,
    `it is ${asset.label.toLowerCase()} as described (${asset.prompt.replace(/\.$/, '')}), one single object${asset.count > 1 ? ' (the plan places several identical ones; the picture shows one)' : ''}, believable at about ${w} x ${d} x ${h} m (width x depth x height)`,
  ];
}

export const WORLD_REVIEW_INSTRUCTIONS = [
  'You are the reviewer for a 3D scene reference pipeline. You see one generated image, what it was meant to show, and a checklist.',
  'Check every item strictly. Look hard for real brand names and logos: any readable real brand is a fail.',
  'Pass only when every item holds. When it fails, give only the single most important reason, in at most 12 words, for example "brand logo on the front panel" or "object cropped at the top".',
].join(' ');
