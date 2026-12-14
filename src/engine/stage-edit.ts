import { z } from 'zod';
import { ids } from './shop-spec';
import { BODY_PLANS, PAINTS, SCALES } from './machineshop';
import { TIMES, WEATHERS } from './worldshop';
import { OBJECT_CATEGORIES, PlanSchema, type Plan, type SceneObject } from './worldshop-plan';

// Structured scene edit operations (move, turn, resize, delete, lighting, weather),
// applied cleanly to the plan and look in place and clamped to the room bounds.

const num = () => z.number().finite();

export const EditOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('look'), time: z.enum(ids(TIMES)).optional(), weather: z.enum(ids(WEATHERS)).optional() }),
  z.object({ op: z.literal('room'), width: num().optional(), depth: num().optional(), height: num().optional() }),
  z.object({ op: z.literal('add'), label: z.string().min(1).max(80), category: z.enum(OBJECT_CATEGORIES), x: num(), y: num(), z: num().optional(), w: num(), d: num(), h: num(), rot: num().optional() }),
  z.object({ op: z.literal('move'), id: z.string().max(120), x: num().optional(), y: num().optional(), z: num().optional(), rot: num().optional() }),
  z.object({ op: z.literal('resize'), id: z.string().max(120), w: num().optional(), d: num().optional(), h: num().optional() }),
  z.object({ op: z.literal('replace'), id: z.string().max(120), label: z.string().min(1).max(80), category: z.enum(OBJECT_CATEGORIES).optional(), w: num().optional(), d: num().optional(), h: num().optional() }),
  z.object({ op: z.literal('remove'), id: z.string().max(120) }),
  z.object({
    op: z.literal('character'),
    kind: z.enum(['person', 'robot', 'picture']).optional(),
    /** For a picture: one of the user's pictures by its exact name. */
    name: z.string().max(80).optional(),
    plan: z.enum(ids(BODY_PLANS)).optional(),
    scale: z.enum(ids(SCALES)).optional(),
    primary: z.enum(ids(PAINTS)).optional(),
  }),
]);
export type EditOp = z.infer<typeof EditOpSchema>;

export const EditAnswerSchema = z.object({
  /** One short sentence back to the user: what changed. */
  reply: z.string().max(240),
  ops: z.array(EditOpSchema).max(40),
});
export type EditAnswer = z.infer<typeof EditAnswerSchema>;

export const EDIT_INSTRUCTIONS = `You edit a small 3D blockout scene for a browser stage. You get the request, the room (metres, Z up: X along the front wall where the entrance is, Y into the room), the objects (id, label, category, x, y centre, w along X, d along Y, h, rot in degrees), the look (time, weather), the character and, when the user selected one, the selected object's id.
Answer only with the JSON the schema asks for: a short reply and the fewest edits that do what was asked. Keep everything else as it is.
- move, resize, replace and remove name an existing id. "Move the stalls" moves every object whose label is a stall.
- add gives a new object at true size inside the room, on free floor where it makes sense.
- replace swaps what an object is (a new label, and size if it changes), at the same place. To regenerate the selected object, replace it with a fresh take on what it is.
- look sets time or weather ("add rain" is weather rain).
- character changes the character: a robot's body plan, scale (desk, pet, human, vehicle, building, titan; "taller" goes up one), main colour, or a picture by its exact name, or a person.
- room changes its size.`;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round = (n: number) => Math.round(n * 1000) / 1000;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'object';

export type StageLook = { time: (typeof TIMES)[number]['id']; weather: (typeof WEATHERS)[number]['id'] };
export type CharacterChange = Extract<EditOp, { op: 'character' }>;
export type Edited = { plan: Plan; look: StageLook; character: CharacterChange | null; changed: string[] };

/** Keeps an object inside the room and at least a little size. */
function fit(o: SceneObject, room: Plan['room']): SceneObject {
  const w = clamp(Math.abs(o.w), 0.05, room.width);
  const d = clamp(Math.abs(o.d), 0.05, room.depth);
  const h = clamp(Math.abs(o.h), 0.02, room.height);
  return {
    ...o,
    w: round(w),
    d: round(d),
    h: round(h),
    x: round(clamp(o.x, w / 2, room.width - w / 2)),
    y: round(clamp(o.y, d / 2, room.depth - d / 2)),
    z: round(clamp(o.z, 0, room.height - h)),
    rot: round((((o.rot % 360) + 360) % 360)),
  };
}

/** The edits applied in order. Unknown ids are skipped and reported, never guessed. */
export function applyEdits(plan: Plan, look: StageLook, ops: EditOp[]): Edited {
  let p: Plan = structuredClone(plan);
  let l = { ...look };
  let character: CharacterChange | null = null;
  const changed: string[] = [];
  const at = (id: string) => p.objects.findIndex((o) => o.id === id);
  const freshId = (label: string) => {
    const base = slug(label);
    let n = 1;
    while (p.objects.some((o) => o.id === `${base}_${n}`)) n++;
    return `${base}_${n}`;
  };
  for (const op of ops) {
    if (op.op === 'look') {
      l = { time: op.time ?? l.time, weather: op.weather ?? l.weather };
      changed.push('look');
    } else if (op.op === 'room') {
      p.room = { width: round(clamp(op.width ?? p.room.width, 2, 60)), depth: round(clamp(op.depth ?? p.room.depth, 2, 60)), height: round(clamp(op.height ?? p.room.height, 2, 20)) };
      p.objects = p.objects.map((o) => fit(o, p.room));
      changed.push('room');
    } else if (op.op === 'add') {
      const id = freshId(op.label);
      p.objects.push(fit({ id, label: op.label, asset: slug(op.label), category: op.category, x: op.x, y: op.y, z: op.z ?? 0, w: op.w, d: op.d, h: op.h, rot: op.rot ?? 0, source: 'invented', generate: op.category !== 'structure' && op.category !== 'decal', prompt: '', material: '', crop: null }, p.room));
      changed.push(`add:${id}`);
    } else if (op.op === 'character') {
      character = { ...(character ?? { op: 'character' }), ...op };
      changed.push('character');
    } else {
      const i = at(op.id);
      if (i < 0) {
        changed.push(`missing:${op.id}`);
        continue;
      }
      const o = p.objects[i];
      if (op.op === 'remove') {
        p.objects.splice(i, 1);
        changed.push(`remove:${op.id}`);
      } else if (op.op === 'move') {
        p.objects[i] = fit({ ...o, x: op.x ?? o.x, y: op.y ?? o.y, z: op.z ?? o.z, rot: op.rot ?? o.rot }, p.room);
        changed.push(`move:${op.id}`);
      } else if (op.op === 'resize') {
        p.objects[i] = fit({ ...o, w: op.w ?? o.w, d: op.d ?? o.d, h: op.h ?? o.h }, p.room);
        changed.push(`resize:${op.id}`);
      } else if (op.op === 'replace') {
        // A new thing in the same place: its picture (asset) no longer applies.
        p.objects[i] = fit({ ...o, label: op.label, asset: slug(op.label), category: op.category ?? o.category, w: op.w ?? o.w, d: op.d ?? o.d, h: op.h ?? o.h }, p.room);
        changed.push(`replace:${op.id}`);
      }
    }
  }
  p = PlanSchema.parse(p);
  return { plan: p, look: l, character, changed };
}

/** What the director is shown of the scene: compact, so a request stays under a cent. */
export function sceneForEdit(plan: Plan, look: StageLook, character: string, selected: string | null) {
  return {
    room: plan.room,
    setting: plan.setting,
    look,
    character,
    selected,
    objects: plan.objects.map((o) => ({ id: o.id, label: o.label, category: o.category, x: o.x, y: o.y, w: o.w, d: o.d, h: o.h, rot: o.rot })),
  };
}

/** Undo and redo over whole states: small, and an edit can touch several objects at once. */
export type History<T> = { past: T[]; present: T; future: T[] };
export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });
export const pushHistory = <T>(h: History<T>, next: T, limit = 50): History<T> => ({ past: [...h.past, h.present].slice(-limit), present: next, future: [] });
export const undo = <T>(h: History<T>): History<T> => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h);
export const redo = <T>(h: History<T>): History<T> => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h);
