import type { Plan, SceneObject } from './worldshop-plan';

// A free, deterministic check of a scene plan, run whenever a plan is proposed or saved, before any
// reference is drawn (owner report, 23 November 2026: the kit's agent found three furniture
// overlaps and three cameras standing inside shelves). Solid objects standing on the floor must not
// overlap: the smaller of two is moved clear, sizes kept, and everything stays inside the room.
// Cameras must stand in open floor with room around them: a camera inside or against a solid object
// is moved along its own line of sight until it is clear. Plan coordinates: metres, Z up.

/** One object moved by the check, and what it was moved clear of. */
export type PlanMove = { id: string; label: string; dx: number; dy: number; clearOf: string; /** Moved with the object it stands on, by this label. */ with?: string; /** Turned a quarter to fit the room where it stood. */ turned?: boolean };

type Box = { minX: number; maxX: number; minY: number; maxY: number };
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Space left between objects the check separates, and around a camera. */
const GAP = 0.02;
export const CAMERA_CLEARANCE = 0.3;

/** The footprint of a (possibly turned) object, as an axis-aligned box. */
export function footprint(o: Pick<SceneObject, 'x' | 'y' | 'w' | 'd' | 'rot'>): Box {
  const a = (o.rot * Math.PI) / 180;
  const hw = (Math.abs(o.w * Math.cos(a)) + Math.abs(o.d * Math.sin(a))) / 2;
  const hd = (Math.abs(o.w * Math.sin(a)) + Math.abs(o.d * Math.cos(a))) / 2;
  return { minX: o.x - hw, maxX: o.x + hw, minY: o.y - hd, maxY: o.y + hd };
}

/**
 * Objects that take up floor: standing on the floor, with some height, and not the floor, ceiling or
 * a rug (anything covering most of the room). Things on a counter, decals and clutter may overlap.
 */
export function isSolid(o: SceneObject, room: Plan['room']) {
  if (o.category === 'decal' || o.category === 'clutter') return false;
  if (o.z > 0.05 || o.h < 0.15) return false;
  return o.w * o.d < room.width * room.depth * 0.5;
}

const overlap = (a: Box, b: Box) => Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > 0.005 && Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > 0.005;

type Footed = Pick<SceneObject, 'x' | 'y' | 'w' | 'd' | 'rot'>;
/** The four corners of an object's true (turned) footprint. rot turns counter-clockwise in plan coordinates. */
function corners(o: Footed): number[][] {
  const a = (o.rot * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => [o.x + (u * o.w * c) / 2 - (v * o.d * s) / 2, o.y + (u * o.w * s) / 2 + (v * o.d * c) / 2]);
}

/**
 * True when two objects' real footprints overlap: their boxes overlap and no edge of either turned
 * rectangle separates them. Two tables turned 45 degrees side by side have overlapping boxes but are
 * clear of each other, and stay where they are.
 */
export function collides(a: Footed, b: Footed) {
  if (!overlap(footprint(a), footprint(b))) return false;
  const [ca, cb] = [corners(a), corners(b)];
  for (const rect of [ca, cb])
    for (let i = 0; i < 2; i++) {
      const ax = [rect[i + 1][0] - rect[i][0], rect[i + 1][1] - rect[i][1]];
      const len = Math.hypot(ax[0], ax[1]) || 1;
      const proj = (pts: number[][]) => pts.map((p) => (p[0] * ax[0] + p[1] * ax[1]) / len);
      const [pa, pb] = [proj(ca), proj(cb)];
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= 0.005) return false;
    }
  return true;
}

const fits = (f: Box, room: Plan['room']) => f.minX >= -0.005 && f.minY >= -0.005 && f.maxX <= room.width + 0.005 && f.maxY <= room.depth + 0.005;

/**
 * An object that pokes through a wall but fits where it stands when turned a quarter is turned, not
 * slid across the room: a counter meant to run along a wall, given the wrong rotation, stays at that
 * wall (the director's Small shop 1 plan, 23 November 2026).
 */
function turnToFit(o: SceneObject, room: Plan['room']): SceneObject {
  if (fits(footprint(o), room)) return o;
  const turned = { ...o, rot: (o.rot + 90) % 360 };
  return fits(footprint(turned), room) ? turned : o;
}

/** Keeps an object's whole footprint inside the room. */
function inside(o: SceneObject, room: Plan['room']): SceneObject {
  const f = footprint(o);
  const hw = (f.maxX - f.minX) / 2;
  const hd = (f.maxY - f.minY) / 2;
  return { ...o, x: r2(Math.min(room.width - hw, Math.max(hw, o.x))), y: r2(Math.min(room.depth - hd, Math.max(hd, o.y))) };
}

/**
 * Moves solid objects apart until none overlap. For each overlapping pair the smaller one moves, on
 * the axis that needs the shorter move, away from the other; if the room's walls stop it, the other
 * axis is tried. Returns the fixed objects and one entry per object moved (summed over passes).
 */
export function separateObjects(objects: SceneObject[], room: Plan['room']): { objects: SceneObject[]; moved: PlanMove[] } {
  const out = objects.map((o) => (isSolid(o, room) ? inside(turnToFit(o, room), room) : o));
  const start = new Map(objects.map((o) => [o.id, o]));
  const clearOf = new Map<string, string>();
  const carried = new Map<string, string>();
  for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (let i = 0; i < out.length; i++) {
      if (!isSolid(out[i], room)) continue;
      for (let j = i + 1; j < out.length; j++) {
        if (!isSolid(out[j], room)) continue;
        if (!collides(out[i], out[j])) continue;
        // The smaller footprint moves.
        const [mi, si] = out[i].w * out[i].d <= out[j].w * out[j].d ? [i, j] : [j, i];
        const m = out[mi];
        const fm = footprint(m);
        const fs = footprint(out[si]);
        // The four ways out (right, left, back, forward), shortest first; walls may rule some out.
        const tries = [
          [fs.maxX - fm.minX + GAP, 0],
          [-(fm.maxX - fs.minX + GAP), 0],
          [0, fs.maxY - fm.minY + GAP],
          [0, -(fm.maxY - fs.minY + GAP)],
        ].sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]));
        // Prefer a move that lands clear of every solid object; else one clear of this partner.
        const others = out.filter((o, k) => k !== mi && isSolid(o, room));
        const options = tries.map(([dx, dy]) => inside({ ...m, x: m.x + dx, y: m.y + dy }, room)).filter((n) => !collides(n, out[si]));
        const next = options.find((n) => !others.some((o) => collides(n, o))) ?? options[0];
        if (next) {
          out[mi] = next;
          clearOf.set(m.id, out[si].label);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Things standing on a moved or turned object (a register on a counter, stock on a shelf) move and
  // turn with it, so nothing is left floating beside its support.
  for (let k = 0; k < out.length; k++) {
    const was = start.get(out[k].id)!;
    const now = out[k];
    if (!isSolid(was, room) || (was.x === now.x && was.y === now.y && was.rot === now.rot)) continue;
    const top = was.z + was.h + 0.1;
    const turn = ((now.rot - was.rot) * Math.PI) / 180;
    for (let q = 0; q < out.length; q++) {
      const o = out[q];
      const orig = start.get(o.id)!;
      if (q === k || isSolid(orig, room) || orig.z <= 0.05 || orig.z > top) continue;
      if (!collides({ x: orig.x, y: orig.y, w: 0.01, d: 0.01, rot: 0 }, was)) continue;
      const [ox, oy] = [orig.x - was.x, orig.y - was.y];
      out[q] = {
        ...o,
        x: r2(now.x + ox * Math.cos(turn) - oy * Math.sin(turn)),
        y: r2(now.y + ox * Math.sin(turn) + oy * Math.cos(turn)),
        rot: (((orig.rot + now.rot - was.rot) % 360) + 360) % 360,
      };
      carried.set(o.id, now.label);
    }
  }
  const moved = out.flatMap((o) => {
    const was = start.get(o.id)!;
    const dx = r2(o.x - was.x);
    const dy = r2(o.y - was.y);
    const turned = o.rot !== was.rot;
    return dx || dy || turned ? [{ id: o.id, label: o.label, dx, dy, clearOf: clearOf.get(o.id) ?? 'the room walls', ...(carried.has(o.id) ? { with: carried.get(o.id) } : {}), ...(turned ? { turned } : {}) }] : [];
  });
  return { objects: out, moved };
}

/** A camera in plan coordinates, as the plan and the look-around set store one. */
export type PlanCamera = { position: number[]; look_at: number[]; lens_mm: number };

/** True when a camera stands inside, or within the clearance of, a solid object taller than its floor. */
export function cameraBlocked(position: number[], objects: SceneObject[], room: Plan['room']) {
  const [x, y, z] = position;
  if (x < CAMERA_CLEARANCE * 0.5 || y < CAMERA_CLEARANCE * 0.5 || x > room.width - CAMERA_CLEARANCE * 0.5 || y > room.depth - CAMERA_CLEARANCE * 0.5) return true;
  // The camera with its clearance, as a small square, against each solid object's real footprint.
  const around = { x, y, w: CAMERA_CLEARANCE * 2, d: CAMERA_CLEARANCE * 2, rot: 0 };
  return objects.some((o) => isSolid(o, room) && o.z <= z && collides(around, o));
}

/**
 * A camera moved out of furniture: stepped along its own line of sight (on the floor plane) until
 * it stands clear, keeping its height and direction. If its line of sight never clears, it is
 * stepped toward the room's middle, then each of eight compass directions. Null when it was clear
 * already, or when no direction clears it (cameraBlocked then still reports it).
 */
export function freeCamera<C extends PlanCamera>(camera: C, objects: SceneObject[], room: Plan['room']): C | null {
  if (!cameraBlocked(camera.position, objects, room)) return null;
  const [x, y, z] = camera.position;
  const dx = camera.look_at[0] - x;
  const dy = camera.look_at[1] - y;
  const len = Math.hypot(dx, dy);
  const toMiddle = [room.width / 2 - x, room.depth / 2 - y];
  const ml = Math.hypot(toMiddle[0], toMiddle[1]) || 1;
  const compass = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
  const directions = [len > 0.05 ? [dx / len, dy / len] : null, [toMiddle[0] / ml, toMiddle[1] / ml], ...compass].filter(Boolean) as number[][];
  for (const [ux, uy] of directions)
    for (let step = 0.1; step <= Math.max(room.width, room.depth); step += 0.1) {
      const p = [r2(x + ux * step), r2(y + uy * step), z];
      if (!cameraBlocked(p, objects, room))
        return { ...camera, position: p, look_at: [r2(camera.look_at[0] + ux * step), r2(camera.look_at[1] + uy * step), camera.look_at[2]] };
    }
  return null;
}

/** What the check changed in a plan, for the plan step to show. */
export type PlanCheck = { moved: PlanMove[]; camera: boolean; /** The reference camera is still inside furniture: nothing nearby was clear. */ cameraStuck?: boolean };

/** Fixes a plan's overlaps and its reference camera. Pure; the same plan always gives the same result. */
export function checkPlan(plan: Plan): { plan: Plan; check: PlanCheck } {
  const { objects, moved } = separateObjects(plan.objects, plan.room);
  const cam = freeCamera(plan.reference_camera, objects, plan.room);
  const cameraStuck = !cam && cameraBlocked(plan.reference_camera.position, objects, plan.room);
  return { plan: { ...plan, objects, reference_camera: cam ?? plan.reference_camera }, check: { moved, camera: Boolean(cam), ...(cameraStuck ? { cameraStuck } : {}) } };
}

/** Problems the check could not fix, for the plan step: the user moves these by hand. */
export function checkProblems(check: PlanCheck) {
  return check.cameraStuck ? ['The reference camera stands inside furniture and no open floor is near it. Move the camera or the furniture in the plan.'] : [];
}

/** One plain line per change, for the plan step. */
export function checkLines(check: PlanCheck) {
  const m = (n: number) => `${Math.abs(n).toFixed(2).replace(/0$/, '')} m`;
  return [
    ...check.moved.map((c) => {
      const shift = [c.dx ? `${m(c.dx)} ${c.dx > 0 ? 'right' : 'left'}` : '', c.dy ? `${m(c.dy)} ${c.dy > 0 ? 'back' : 'forward'}` : ''].filter(Boolean).join(' and ');
      if (c.with) return `${c.label} moved with the ${c.with.toLowerCase()} it stands on.`;
      if (c.turned) return `${c.label} turned a quarter to fit along the wall where it stood${shift ? `, and moved ${shift} clear of ${c.clearOf.toLowerCase()}` : ''}.`;
      return `${c.label} moved ${shift}, clear of ${c.clearOf.toLowerCase()}.`;
    }),
    ...(check.camera ? ['The reference camera moved out of the furniture to open floor.'] : []),
  ];
}
