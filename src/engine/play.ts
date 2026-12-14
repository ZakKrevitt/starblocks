import { z } from 'zod';
import { CYCLE, type Gait, type Primitive, type Rig } from './rig';

// Pure character movement rules: gait speeds, pose blending, turning, camera-relative input,
// and spawn placement. Used by play-engine.ts and play-physics.ts with no DOM or WebGL dependency.

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// ---- Speeds and gaits ---------------------------------------------------------------------------

/** Walk and trot duty factors from the rig's gait solver: a stance foot travels one stride in this share of a cycle. */
const DUTY = { walk: 0.75, trot: 0.5 } as const;
/** Running is a trot with a longer stride. */
export const RUN_STRIDE = 1.45;

export type Speeds = { walk: number; trot: number; run: number };

/**
 * Ground speeds, metres a second, at which each gait's feet stay planted (stance feet move back at
 * exactly the body's speed): stride / (duty x cycle), times the machine's display scale.
 */
export function gaitSpeeds(rig: Pick<Rig, 'stride'>, scale = 1): Speeds {
  const natural = (stride: number, duty: number) => (stride / (duty * CYCLE)) * scale;
  const walk = clamp(natural(rig.stride, DUTY.walk), 0.25, 3);
  const trot = Math.max(walk * 1.2, natural(rig.stride, DUTY.trot));
  const run = Math.max(trot * 1.2, natural(rig.stride * RUN_STRIDE, DUTY.trot));
  return { walk, trot, run };
}

/** One of the two poses being blended: a gait on the rig or on its run variant (longer stride). */
export type GaitPose = { gait: Gait; run: boolean };
export type Motion = {
  a: GaitPose;
  b: GaitPose;
  /** 0 is all `a`, 1 is all `b`. */
  mix: number;
  /** How fast the gait clock runs against real time, so feet stay planted at this speed. */
  rate: number;
  /** The gait a person would name for this speed. */
  label: 'idle' | 'walk' | 'trot' | 'run';
};

/** The moving gait a machine without legs uses (wheels drive, a snake slithers, rotors fly). */
export function movingGait(rig: Pick<Rig, 'gaits' | 'locomotion'>): Gait {
  for (const g of ['walk', 'drive', 'slither', 'fly', 'work'] as const) if (rig.gaits.includes(g)) return g;
  return 'stand';
}

/**
 * Which gaits show at a ground speed, and how they blend: standing to walking up to walk speed,
 * walking to trotting up to trot speed, trotting to running (a longer stride) up to run speed.
 * Machines without legs blend standing into their one moving gait.
 */
export function motionFor(rig: Pick<Rig, 'gaits' | 'locomotion'>, speeds: Speeds, speed: number): Motion {
  const s = Math.max(0, speed);
  const still = (label: Motion['label']): Motion => ({ a: { gait: 'stand', run: false }, b: { gait: 'stand', run: false }, mix: 0, rate: 1, label });
  if (s < 0.02) return still('idle');
  const legs = rig.locomotion === 'legs' && rig.gaits.includes('walk');
  if (!legs) {
    const g = movingGait(rig);
    if (g === 'stand') return still('idle');
    return { a: { gait: 'stand', run: false }, b: { gait: g, run: false }, mix: clamp(s / (speeds.walk * 0.5), 0, 1), rate: s / speeds.walk, label: s > speeds.trot ? 'run' : 'walk' };
  }
  const trot = rig.gaits.includes('trot');
  if (s <= speeds.walk || !trot) {
    // Below walking speed the walk slows down and fades into standing.
    const mix = clamp(s / (speeds.walk * 0.6), 0, 1);
    return { a: { gait: 'stand', run: false }, b: { gait: 'walk', run: false }, mix, rate: s / speeds.walk, label: 'walk' };
  }
  if (s <= speeds.trot) {
    const mix = (s - speeds.walk) / (speeds.trot - speeds.walk);
    return { a: { gait: 'walk', run: false }, b: { gait: 'trot', run: false }, mix, rate: s / (speeds.walk + (speeds.trot - speeds.walk) * mix), label: mix < 0.5 ? 'walk' : 'trot' };
  }
  const mix = clamp((s - speeds.trot) / (speeds.run - speeds.trot), 0, 1);
  const natural = speeds.trot + (speeds.run - speeds.trot) * mix;
  return { a: { gait: 'trot', run: false }, b: { gait: 'trot', run: true }, mix, rate: s / natural, label: mix < 0.5 ? 'trot' : 'run' };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * Two poses of the same machine blended part by part. Poses from one rig list the same parts in the
 * same order whatever the gait; if they do not match, the nearer pose wins.
 */
export function blendPrims(a: Primitive[], b: Primitive[], t: number): Primitive[] {
  if (t <= 0) return a;
  if (t >= 1) return b;
  if (a.length !== b.length || a.some((p, i) => p.kind !== b[i].kind)) return t < 0.5 ? a : b;
  return a.map((p, i) => {
    const q = b[i];
    if (p.kind === 'limb' && q.kind === 'limb') return { ...p, a: lerp3(p.a, q.a, t), b: lerp3(p.b, q.b, t), r: lerp(p.r, q.r, t) };
    if (p.kind === 'sphere' && q.kind === 'sphere') return { ...p, c: lerp3(p.c, q.c, t), r: lerp(p.r, q.r, t) };
    if (p.kind === 'box' && q.kind === 'box') return { ...p, c: lerp3(p.c, q.c, t), yaw: lerp(p.yaw, q.yaw, t), pitch: lerp(p.pitch, q.pitch, t) };
    if (p.kind === 'wheel' && q.kind === 'wheel') return { ...p, c: lerp3(p.c, q.c, t), spin: lerp(p.spin, q.spin, t) };
    return t < 0.5 ? p : q;
  });
}

// ---- Turning and input --------------------------------------------------------------------------

/** The signed shortest turn from one heading to another, in (-pi, pi]. */
export const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** A heading turned toward a target by at most `maxStep` radians. */
export function turnToward(current: number, target: number, maxStep: number) {
  const d = angleDelta(current, target);
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}

/**
 * The direction to move on the ground for stick or key input (x right, y forward, each -1 to 1),
 * relative to where the camera looks. The camera sits at `yaw` around the character (0 is behind
 * it on +z, looking toward -z). Returns a ground vector of length 0 to 1 and the heading it faces.
 */
export function moveFromInput(x: number, y: number, yaw: number): { dx: number; dz: number; amount: number; heading: number } {
  let len = Math.hypot(x, y);
  if (len < 0.08) return { dx: 0, dz: 0, amount: 0, heading: 0 };
  if (len > 1) {
    x /= len;
    y /= len;
    len = 1;
  }
  // Forward is from the camera toward the character; right is forward turned a quarter clockwise.
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const dx = fx * y + Math.cos(yaw) * x;
  const dz = fz * y - Math.sin(yaw) * x;
  return { dx, dz, amount: len, heading: Math.atan2(dx, dz) };
}

/** Keys to a stick: WASD or arrows, with Shift to run. */
export function keysToStick(keys: ReadonlySet<string>): { x: number; y: number; run: boolean } {
  // A Set keeps press order. The newest direction wins on each axis until released.
  let x = 0, y = 0;
  for (const code of keys) {
    if (code === 'KeyA' || code === 'ArrowLeft') x = -1;
    if (code === 'KeyD' || code === 'ArrowRight') x = 1;
    if (code === 'KeyS' || code === 'ArrowDown') y = -1;
    if (code === 'KeyW' || code === 'ArrowUp') y = 1;
  }
  return { x, y, run: keys.has('ShiftLeft') || keys.has('ShiftRight') };
}

/** A joystick knob offset in pixels to a stick reading, with a dead zone; past 85% of the ring is a run. */
export function joystick(dx: number, dy: number, radius: number): { x: number; y: number; run: boolean } {
  const len = Math.hypot(dx, dy);
  if (len < radius * 0.12 || radius <= 0) return { x: 0, y: 0, run: false };
  const k = Math.min(len, radius) / len;
  return { x: (dx * k) / radius, y: (-dy * k) / radius, run: len >= radius * 0.85 };
}

/** The target ground speed for a stick reading: walk for a light push or a key, run for Shift or a full push. */
export function targetSpeed(amount: number, run: boolean, speeds: Speeds) {
  if (amount <= 0) return 0;
  return run ? speeds.run * amount : speeds.walk * Math.min(1, amount * 1.15);
}

// ---- Uploaded characters -----------------------------------------------------------------------

/**
 * A GLB's actions matched to idle, walk and run by name (AnyMachine bakes "Idle", "Walk", "Trot",
 * "Run"; Mixamo and most packs use similar words). Missing ones fall back sensibly: walk to the
 * only action, run to walk. -1 is none.
 */
export function pickActions(names: string[]): { idle: number; walk: number; run: number } {
  const find = (re: RegExp, skip: number[] = []) => names.findIndex((n, i) => re.test(n) && !skip.includes(i));
  const idle = find(/idle|stand|rest|breath|wait/i);
  let walk = find(/walk|stroll|step|move|locomot/i, [idle]);
  let run = find(/run|sprint|jog|trot|gallop|dash/i, [idle, walk]);
  if (walk < 0) walk = run >= 0 ? run : names.findIndex((_, i) => i !== idle);
  if (run < 0) run = walk;
  return { idle, walk, run };
}

/** Weights for idle, walk and run actions at a speed, summing to 1. */
export function actionWeights(speed: number, speeds: Speeds, has: { idle: boolean; run: boolean }) {
  const walkW = clamp(speed / (speeds.walk * 0.7), 0, 1);
  const runW = has.run ? clamp((speed - speeds.walk) / (speeds.run - speeds.walk), 0, 1) : 0;
  const idle = has.idle ? 1 - walkW : 0;
  const moving = has.idle ? walkW : 1;
  return { idle, walk: moving * (1 - runW), run: moving * runW };
}

/**
 * A GLB character's display scale: kept at its own size in metres unless that is implausible for
 * something to pilot (under 5 cm or over 30 m tall, usually centimetre units or a scene), then 1.75 m.
 */
export function characterScale(height: number) {
  if (!(height > 0) || !Number.isFinite(height)) return 1;
  return height < 0.05 || height > 30 ? 1.75 / height : 1;
}

// ---- Where to start -----------------------------------------------------------------------------

/**
 * How much to shrink a robot so there is room to play: at most 45% of the room's height and an
 * eighth of its narrower side across, so it can turn between furniture and the camera fits behind
 * it. 1 when it already fits at true scale. (The walk-through view's fitScale is roomier.)
 */
export function playScale(height: number, radius: number, room: { width: number; depth: number; height: number }) {
  return Math.min(1, (room.height * 0.45) / Math.max(height, 1e-6), Math.min(room.width, room.depth) / 8 / Math.max(radius, 1e-6));
}


/**
 * The floor height to drop a character on, from what a ray straight down found under the spawn
 * point: the upward-facing `floors` and every surface hit (any order). The lowest floor with room
 * for the character before the next surface above it, so it lands inside a room, not on its roof.
 * Null when there is no floor under it.
 */
export function spawnHeight(floors: number[], surfaces: number[], height: number): number | null {
  const ys = [...new Set(floors.filter(Number.isFinite))].sort((a, b) => a - b);
  for (const y of ys) {
    const above = Math.min(Infinity, ...surfaces.filter((s) => s > y + 1e-4));
    if (above - y >= height) return y;
  }
  return ys.length ? ys[ys.length - 1] : null;
}

// ---- Camera ---------------------------------------------------------------------------------------

/** The camera's offset from the point it looks at, for a yaw (0 behind on +z), pitch (up from level) and distance. */
export function orbitOffset(yaw: number, pitch: number, distance: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c * distance, Math.sin(pitch) * distance, Math.cos(yaw) * c * distance];
}
export const PITCH = { min: -0.35, max: 1.25 } as const;
export const clampPitch = (p: number) => clamp(p, PITCH.min, PITCH.max);

/**
 * How far the camera may sit back: just short of the first thing between the character and the
 * camera, never closer than `near`. The view pulls in at once and eases back out.
 */
export function cameraDistance(wanted: number, hit: number | null, current: number, dt: number, near = 0.3) {
  const limit = hit === null ? wanted : Math.max(near, Math.min(wanted, hit - 0.18));
  if (limit < current) return limit;
  return Math.min(limit, current + (limit - current) * Math.min(1, dt * 4));
}

// ---- What a play link carries --------------------------------------------------------------------

/** Prop files in a play link: fixed names, never the user's. */
export const PROP_IMAGE = /^prop-\d{1,3}\.(png|jpg|webp)$/;
export const PROP_MODEL = /^prop-\d{1,3}\.glb$/;
export const MAX_PROPS = 80;

/** Characters and worlds a play link can carry. Files ride along in the export as named files. */
export const PlaySetupSchema = z.object({
  character: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('robot'), spec: z.record(z.string(), z.unknown()), colours: z.boolean().optional(), name: z.string().max(80) }),
    z.object({ kind: z.literal('sprite'), file: z.string().max(80), name: z.string().max(80) }),
    z.object({ kind: z.literal('glb'), file: z.string().max(80), name: z.string().max(80) }),
  ]),
  world: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('plan'),
      plan: z.record(z.string(), z.unknown()),
      look: z.record(z.string(), z.unknown()).optional(),
      /** WorldShop prop references: a picture per planned object, and its 3D model when made. */
      props: z
        .array(z.object({ object: z.string().max(120), file: z.string().regex(PROP_IMAGE), model: z.string().regex(PROP_MODEL).nullable().optional() }))
        .max(MAX_PROPS)
        .optional(),
      name: z.string().max(80),
    }),
    z.object({ kind: z.literal('glb'), file: z.string().max(80), name: z.string().max(80) }),
    z.object({
      kind: z.literal('splat'),
      file: z.string().max(80),
      collider: z.string().max(80).nullable(),
      flip: z.boolean(),
      scale: z.number().positive().max(1000),
      ground: z.number().min(-1000).max(1000),
      name: z.string().max(80),
    }),
  ]),
});
export type PlaySetup = z.infer<typeof PlaySetupSchema>;
