import { assetParts, type Part } from './stage-assets';
import type { Plan, SceneObject } from './worldshop-plan';
import type { WorldSpec } from './worldshop';

// The code world (docs/prd/3d-playground.md, option 1b): a WorldShop scene plan built procedurally
// in three.js. Pure data here; the view draws it. Plan coordinates (metres, Z up, X along the
// entrance wall, Y into the space) map to three.js as x = X, y = Z, z = -Y, which keeps handedness,
// so the plan's rotation about Z is the same angle about three.js's y.

export type V3 = [number, number, number];
export const toThree = (x: number, y: number, z = 0): V3 => [x, z, -y];

export type WorldBox = { parts?: Part[]; id: string; c: V3; size: V3; yaw: number; color: string; emissive?: string; label?: string; generated: boolean };
export type WorldLight = { c: V3; color: string; intensity: number; range: number };
export type CodeWorld = {
  room: { width: number; depth: number; height: number };
  floor: string;
  walls: WorldBox[];
  objects: WorldBox[];
  lights: WorldLight[];
  /** Overall daylight: 1 at noon, near 0 at 1 AM. */
  daylight: number;
  sky: string;
  fog: { color: string; density: number } | null;
  rain: boolean;
  grass: boolean;
  market?: boolean;
  plain?: boolean;
  outdoor: boolean;
  camera: { position: V3; target: V3; fov: number };
};

const WALL = 0.12;
const DAYLIGHT: Record<WorldSpec['time'], number> = { dawn: 0.45, day: 1, golden: 0.7, dusk: 0.35, night: 0.08, '1am': 0.05 };
const SKY: Record<WorldSpec['time'], string> = { dawn: '#c9b8b0', day: '#b9cde0', golden: '#e9c9a0', dusk: '#6b5f78', night: '#141b29', '1am': '#0d121c' };
const CATEGORY: Record<SceneObject['category'], string> = {
  structure: '#8e8a84',
  furniture: '#8a7563',
  fixture: '#9a9a96',
  prop: '#b0a690',
  clutter: '#a39883',
  decal: '#c8c2b5',
  signage: '#d9cfae',
};

/** A stable colour for an asset from the plan's palette, so identical objects match. */
function paletteColour(key: string, palette: string[], fallback: string) {
  if (!palette.length) return fallback;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

/** Wall pieces for one wall with its openings cut out (doors to the floor, windows above a sill). */
function wallPieces(wall: 'front' | 'back' | 'left' | 'right', plan: Plan, color: string): WorldBox[] {
  const { width: W, depth: D, height: H } = plan.room;
  const along = wall === 'front' || wall === 'back' ? W : D;
  const holes = plan.openings
    .filter((o) => o.wall === wall)
    .map((o) => ({ a: Math.max(0, o.center - o.width / 2), b: Math.min(along, o.center + o.width / 2), sill: Math.max(0, o.sill), top: Math.min(H, o.sill + o.height) }))
    .sort((x, y) => x.a - y.a);
  // Spans along the wall from 0 to `along`, each with its vertical solid ranges.
  const cuts = [...new Set([0, along, ...holes.flatMap((h) => [h.a, h.b])])].sort((x, y) => x - y);
  const out: WorldBox[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b - a < 1e-3) continue;
    const mid = (a + b) / 2;
    const hole = holes.find((h) => mid > h.a && mid < h.b);
    const solids: [number, number][] = hole ? [[0, hole.sill], [hole.top, H]] : [[0, H]];
    for (const [z0, z1] of solids) {
      if (z1 - z0 < 1e-3) continue;
      const len = b - a;
      const zc = (z0 + z1) / 2;
      const [px, py] = wall === 'front' ? [mid, 0] : wall === 'back' ? [mid, D] : wall === 'left' ? [0, mid] : [W, mid];
      const size: V3 = wall === 'front' || wall === 'back' ? [len, z1 - z0, WALL] : [WALL, z1 - z0, len];
      out.push({ id: `${wall}_${i}_${z0}`, c: toThree(px, py, zc), size, yaw: 0, color, generated: false });
    }
  }
  return out;
}

/** The world a plan and its spec describe, ready to draw. */
export function buildCodeWorld(plan: Plan, spec: Pick<WorldSpec, 'time' | 'weather' | 'setting'>, plain = false): CodeWorld {
  const { width: W, depth: D, height: H } = plan.room;
  const outdoor = plan.setting !== 'interior';
  const market = plan.name === 'Market street' && plan.objects.some(o=>o.asset==='starblocks_stall');
  const wallColour = plain ? '#e5e4dd' : plan.palette[0] ?? '#a6a19a';
  const walls =
    plan.setting === 'exterior'
      ? []
      : (['back', 'left', 'right', ...(plan.setting === 'interior' ? (['front'] as const) : [])] as const).flatMap((w) => wallPieces(w, plan, wallColour));
  const objects: WorldBox[] = plan.objects
    .filter((o) => o.category !== 'decal')
    .map((o) => {
      const color = o.generate ? paletteColour(o.asset, plan.palette.slice(1), CATEGORY[o.category]) : CATEGORY[o.category];
      return {
        id: o.id,
        parts: assetParts(o.asset, o.w, o.d, o.h, plain),
        c: toThree(o.x, o.y, o.z + o.h / 2),
        size: [Math.max(o.w, 0.02), Math.max(o.h, 0.01), Math.max(o.d, 0.02)] as V3,
        yaw: (o.rot * Math.PI) / 180,
        color: plain ? paletteColour(o.asset, ['#d7dfe0', '#a5b4bc', '#c3bdb1', '#e3dfd4'], '#c3c7c8') : color,
        emissive: o.category === 'signage' ? '#e9d9a0' : undefined,
        label: o.label,
        generated: o.generate,
      };
    });
  const power = { low: 0.6, medium: 1.4, high: 2.6 } as const;
  const lights: WorldLight[] = plan.lights
    .filter((l) => l.kind !== 'fill')
    .slice(0, 12)
    .map((l) => ({ c: toThree(l.x, l.y, Math.min(l.z, H - 0.05)), color: l.color, intensity: power[l.power], range: Math.max(W, D) * 0.9 }));
  const wet = spec.weather === 'rain' || spec.weather === 'after-rain';
  const cam = plan.reference_camera;
  return {
    room: { width: W, depth: D, height: H },
    floor: wet ? '#4a4a4c' : plain ? '#d4d4cf' : (plan.palette[2] ?? '#7d7770'),
    walls,
    objects,
    lights,
    daylight: DAYLIGHT[spec.time] * (plan.setting === 'interior' ? 0.5 : 1),
    sky: market && !plain && spec.time==='day' ? '#90d4f4': SKY[spec.time],
    fog: spec.weather === 'fog' ? { color: SKY[spec.time], density: 0.12 } : spec.weather === 'haze' ? { color: '#d8c9a8', density: 0.05 } : null,
    rain: spec.weather === 'rain',
    plain,
    grass: !plain && !market && plan.setting === 'exterior',
    market,
    outdoor,
    camera: {
      position: toThree(cam.position[0], cam.position[1], cam.position[2]),
      target: toThree(cam.look_at[0], cam.look_at[1], cam.look_at[2]),
      // Horizontal 36 mm sensor to a vertical field of view at 16:9.
      fov: (2 * Math.atan(36 / 16 * 9 / (2 * Math.max(cam.lens_mm, 8))) * 180) / Math.PI,
    },
  };
}

// ---- Where the machine walks -------------------------------------------------------------------

/**
 * A walk across the floor that avoids every object on the floor, as points in three.js x, z. A grid
 * at `cell` metres marks floor objects (grown by the machine's radius) as blocked; the walk goes
 * from the free cell nearest the entrance to the farthest free cell it can reach. Null when the
 * floor has no room for the machine.
 */
export function walkPath(plan: Plan, radius: number, cell = 0.2): [number, number][] | null {
  const { width: W, depth: D } = plan.room;
  const nx = Math.max(1, Math.round(W / cell));
  const ny = Math.max(1, Math.round(D / cell));
  const cx = W / nx;
  const cy = D / ny;
  const blocked = new Uint8Array(nx * ny);
  const margin = Math.max(radius, cell / 2);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * cx;
      const y = (j + 0.5) * cy;
      if (x < margin || x > W - margin || (plan.setting !== 'exterior' && (y > D - margin)) || y < 0) {
        blocked[j * nx + i] = 1;
        continue;
      }
      for (const o of plan.objects) {
        if (o.z > 0.3 || o.h < 0.05 || o.category === 'decal') continue;
        // The object's footprint, turned, grown by the margin: test the cell centre in its frame.
        const a = (-o.rot * Math.PI) / 180;
        const dx = x - o.x;
        const dy = y - o.y;
        const lx = dx * Math.cos(a) - dy * Math.sin(a);
        const ly = dx * Math.sin(a) + dy * Math.cos(a);
        if (Math.abs(lx) <= o.w / 2 + margin && Math.abs(ly) <= o.d / 2 + margin) {
          blocked[j * nx + i] = 1;
          break;
        }
      }
    }
  // Start: the free cell nearest the middle of the entrance.
  let start = -1;
  let best = Infinity;
  for (let k = 0; k < nx * ny; k++) {
    if (blocked[k]) continue;
    const i = k % nx;
    const j = Math.floor(k / nx);
    const d = Math.hypot((i + 0.5) * cx - W / 2, (j + 0.5) * cy);
    if (d < best) [best, start] = [d, k];
  }
  if (start < 0) return null;
  const prev = new Int32Array(nx * ny).fill(-2);
  const dist = new Int32Array(nx * ny).fill(-1);
  const queue = [start];
  prev[start] = -1;
  dist[start] = 0;
  let far = start;
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    if (dist[k] > dist[far]) far = k;
    const i = k % nx;
    const j = Math.floor(k / nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const n = jj * nx + ii;
      if (blocked[n] || dist[n] >= 0) continue;
      dist[n] = dist[k] + 1;
      prev[n] = k;
      queue.push(n);
    }
  }
  const cells: number[] = [];
  for (let k = far; k !== -1; k = prev[k]) cells.unshift(k);
  if (cells.length < 2) return null;
  // Keep only the turns, so the walk is straight lines between corners.
  const pts = cells.map((k) => [((k % nx) + 0.5) * cx, (Math.floor(k / nx) + 0.5) * cy] as [number, number]);
  const corners = pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const a = pts[i - 1];
    const b = pts[i + 1];
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
  });
  return corners.map(([x, y]) => {
    const t = toThree(x, y);
    return [t[0], t[2]];
  });
}

/** A point and heading at a distance along a path that goes there and back. */
export function alongPath(path: [number, number][], distance: number): { x: number; z: number; heading: number } {
  const segs = path.slice(1).map((p, i) => ({ a: path[i], b: p, len: Math.hypot(p[0] - path[i][0], p[1] - path[i][1]) }));
  const total = segs.reduce((n, s) => n + s.len, 0);
  if (!total) return { x: path[0][0], z: path[0][1], heading: 0 };
  let d = ((distance % (2 * total)) + 2 * total) % (2 * total);
  const back = d > total;
  if (back) d = 2 * total - d;
  for (const s of segs) {
    if (d <= s.len) {
      const f = d / s.len;
      const x = s.a[0] + (s.b[0] - s.a[0]) * f;
      const z = s.a[1] + (s.b[1] - s.a[1]) * f;
      const dx = (s.b[0] - s.a[0]) * (back ? -1 : 1);
      const dz = (s.b[1] - s.a[1]) * (back ? -1 : 1);
      return { x, z, heading: Math.atan2(dx, dz) };
    }
    d -= s.len;
  }
  const last = path[path.length - 1];
  return { x: last[0], z: last[1], heading: 0 };
}

/**
 * How much to shrink the machine so it fits the space: at most 0.7 of the room's height and a third
 * of its narrower side across. 1 when it already fits at true scale.
 */
export function fitScale(height: number, radius: number, room: { width: number; depth: number; height: number }) {
  return Math.min(1, (room.height * 0.7) / Math.max(height, 1e-6), Math.min(room.width, room.depth) / 3 / Math.max(radius, 1e-6));
}
