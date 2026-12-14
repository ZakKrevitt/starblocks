import { PAINTS, SCALES, normalizeSpec, planOf, type MachineSpec } from './machineshop';
import { pick } from './shop-spec';

// The rig preview (docs/prd/3d-playground.md, option 1): a procedural machine built from a
// MachineSpec alone, at true scale, posed by joint sliders (0 to 1, like AnyMachine's custom
// properties) or by a simple gait from a two-bone IK solver. Everything here is pure: the rig is
// data, a pose is a list of primitives in metres, and the three.js view only draws them.
// Axes: y up, the machine faces +z, x is its left.

export type Vec3 = [number, number, number];
export type Slot = 'primary' | 'secondary' | 'accent' | 'light' | 'dark';
export type Primitive =
  | { kind: 'limb'; a: Vec3; b: Vec3; r: number; widthScale?: number; slot: Slot }
  | { kind: 'sphere'; c: Vec3; r: number; widthScale?: number; slot: Slot }
  | { kind: 'box'; c: Vec3; size: Vec3; yaw: number; pitch: number; slot: Slot }
  | { kind: 'wheel'; c: Vec3; r: number; w: number; axis: 'x' | 'y'; spin: number; slot: Slot };

export type Gait = 'stand' | 'walk' | 'trot' | 'crouch' | 'drive' | 'slither' | 'fly' | 'work';
export const GAIT_NAMES: Record<Gait, string> = {
  stand: 'Stand',
  walk: 'Walk',
  trot: 'Trot',
  crouch: 'Crouch',
  drive: 'Drive',
  slither: 'Slither',
  fly: 'Fly',
  work: 'Work',
};

/** A joint the user can pose: a slider from 0 to 1 over [min, max] radians. */
export type Joint = { id: string; name: string; min: number; max: number; rest: number };
export type Leg = {
  id: string;
  name: string;
  /** Hip, on the body, relative to the root (body centre on the ground). */
  hip: Vec3;
  /** Horizontal unit vector the knee points toward; the leg bends in the plane of it and up. */
  toward: Vec3;
  upper: number;
  lower: number;
  /** The third segment (ankle to ground) when the leg has three joints; 0 otherwise. */
  ankle: number;
  /** Where the foot rests, horizontally from the hip along `toward`. */
  reach: number;
  side: 1 | -1;
  /** Gait phase offset, 0 to 1. */
  walkPhase: number;
  trotPhase: number;
};
export type Arm = { id: string; shoulder: Vec3; upper: number; lower: number; side: 1 | -1 };

export type Rig = {
  plan: MachineSpec['plan'];
  locomotion: ReturnType<typeof planOf>['locomotion'];
  /** Overall size from the spec, in metres, and what it measures. */
  metres: number;
  measure: 'tall' | 'long' | 'across';
  hipY: number;
  body: { size: Vec3; y: number; upright: boolean };
  legs: Leg[];
  arms: Arm[];
  head: { kind: MachineSpec['head']; size: number; at: Vec3 } | null;
  joints: Joint[];
  gaits: Gait[];
  colours: Record<Slot, string>;
  /** Stride length for one gait cycle, metres. */
  stride: number;
  /** Limb thickness, metres. */
  thick: number;
};

const deg = (d: number) => (d * Math.PI) / 180;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const BUILD = { slender: 0.8, balanced: 1, heavy: 1.3 } as const;
const CARRY = { low: 0.35, mid: 0.55, high: 0.72 } as const;

// Body length and width as fractions of the overall size, per plan.
const BODY: Partial<Record<MachineSpec['plan'], [number, number]>> = {
  quadruped: [1.15, 0.42],
  hexapod: [1.0, 0.5],
  spider: [0.5, 0.46],
  stalker: [0.42, 0.3],
  tripod: [0.5, 0.5],
};

/** Builds the rig for a spec. Pure: the same spec gives the same rig. */
export function buildRig(input: MachineSpec): Rig {
  const s = normalizeSpec(input);
  const plan = planOf(s);
  const H = pick(SCALES, s.scale).metres;
  const k = BUILD[s.build];
  const paint = (id: string) => pick(PAINTS, id).hex;
  const colours: Record<Slot, string> = {
    primary: paint(s.colours.primary),
    secondary: paint(s.colours.secondary),
    accent: paint(s.colours.accent),
    light: '#e8eef4',
    dark: '#2b2d31',
  };
  const thick = H * 0.035 * k;
  const base = {
    plan: s.plan,
    locomotion: plan.locomotion,
    metres: H,
    measure: plan.measure,
    colours,
    thick,
    arms: [] as Arm[],
    legs: [] as Leg[],
  };
  const headSize = H * (s.plan === 'biped' ? 0.12 : 0.15);
  const head = (at: Vec3) => (s.head === 'none' ? null : { kind: s.head, size: headSize, at });

  if (plan.locomotion === 'legs') {
    const biped = s.plan === 'biped';
    const hipY = biped ? H * 0.5 : H * CARRY[s.carry];
    const [bl, bw] = biped ? [0.22, 0.4] : (BODY[s.plan] ?? [0.8, 0.45]);
    const bodyH = biped ? H * 0.32 : H * 0.16 * k;
    const size: Vec3 = biped ? [H * bw * k, bodyH, H * bl * k] : [H * bw * k, bodyH, H * bl * k];
    const bodyY = biped ? hipY + bodyH / 2 + H * 0.02 : hipY + bodyH * 0.2;
    const n = s.legs.count;
    const splayed = s.legs.knees === 'splayed';
    const three = s.legs.joints === 3;
    const legs: Leg[] = [];
    // Hip positions: pairs along the body sides, or three evenly round it.
    const hips: { x: number; z: number; side: 1 | -1; dir: number }[] = [];
    if (n === 3) {
      for (let i = 0; i < 3; i++) {
        const a = deg(90 + i * 120);
        hips.push({ x: Math.cos(a) * size[0] * 0.45, z: Math.sin(a) * size[2] * 0.45, side: Math.cos(a) >= 0 ? 1 : -1, dir: a });
      }
    } else {
      const per = n / 2;
      for (let i = 0; i < per; i++) {
        const z = per === 1 ? 0 : size[2] * (0.42 - (0.84 * i) / (per - 1));
        for (const side of [1, -1] as const) hips.push({ x: (side * size[0]) / 2, z, side, dir: side === 1 ? 0 : Math.PI });
      }
    }
    const ankle = three ? hipY * 0.16 : 0;
    hips.forEach((h, i) => {
      // Splayed legs reach out from the body; others stand under it with the knee to the front or back.
      let toward: Vec3;
      let reach: number;
      let kneeU: number;
      let kneeY: number;
      if (splayed) {
        const spreadZ = n === 3 ? 0 : (h.z / Math.max(size[2], 1e-6)) * 0.9;
        const vx = n === 3 ? Math.cos(h.dir) : h.side;
        const vz = n === 3 ? Math.sin(h.dir) : spreadZ;
        const len = Math.hypot(vx, vz);
        toward = [vx / len, 0, vz / len];
        reach = H * (n === 3 ? 0.45 : 0.55);
        kneeU = reach * 0.42;
        kneeY = Math.min(H * 0.98, hipY + H * 0.3);
      } else {
        toward = [0, 0, s.legs.knees === 'backward' ? -1 : 1];
        reach = 0;
        kneeU = hipY * 0.16;
        kneeY = (hipY + ankle) / 2;
      }
      const upper = Math.hypot(kneeU, kneeY - hipY);
      const lower = Math.hypot(reach - kneeU, kneeY - ankle);
      // Walk: a wave front to back, left before right; trot: diagonal pairs.
      const per = Math.max(1, n / 2);
      const row = n === 3 ? i : Math.floor(i / 2);
      const walkPhase = n === 3 ? i / 3 : ((row / per) * 0.5 + (h.side === 1 ? 0 : 0.5)) % 1;
      const trotPhase = n === 3 ? i / 3 : (row + (h.side === 1 ? 0 : 1)) % 2 === 0 ? 0 : 0.5;
      const name = n === 3 ? `Leg ${i + 1}` : `${['Front', 'Middle', 'Rear', 'Back'][per === 1 ? 0 : row === per - 1 ? 2 : row === 0 ? 0 : 1]} ${h.side === 1 ? 'left' : 'right'}${per > 3 && row > 0 && row < per - 1 ? ` ${row}` : ''}`;
      legs.push({ id: `leg${i}`, name, hip: [h.x, hipY, h.z], toward, upper, lower, ankle, reach, side: h.side, walkPhase, trotPhase });
    });
    const arms: Arm[] = [];
    if (s.arms !== 'none') {
      const pairs = s.arms === 'four' ? 2 : 1;
      const len = biped ? H * 0.42 : H * 0.32;
      for (let p = 0; p < pairs; p++)
        for (const side of [1, -1] as const) {
          const y = biped ? bodyY + bodyH * (0.4 - p * 0.3) : bodyY + bodyH / 2;
          const z = biped ? 0 : size[2] / 2 - p * size[2] * 0.2;
          arms.push({ id: `arm${arms.length}`, shoulder: [(side * size[0]) / 2 + side * thick, y, z], upper: len * 0.5, lower: len * (s.arms === 'tool' ? 0.4 : 0.5), side });
        }
    }
    const headAt: Vec3 = biped ? [0, bodyY + bodyH / 2 + headSize * 0.6, 0] : [0, bodyY + bodyH * 0.3, size[2] / 2 + headSize * 0.5];
    const joints: Joint[] = [
      { id: 'hip_turn', name: 'Hip turn', min: deg(-35), max: deg(35), rest: 0 },
      splayed
        ? { id: 'hip', name: 'Hip lift', min: deg(20), max: deg(150), rest: legAngles(legs[0]).hip }
        : { id: 'hip', name: 'Hip swing', min: deg(-60), max: deg(80), rest: legAngles(legs[0]).hip },
      { id: 'knee', name: 'Knee', min: 0, max: deg(160), rest: legAngles(legs[0]).knee },
      ...(three ? [{ id: 'ankle', name: 'Ankle', min: deg(-60), max: deg(60), rest: legAngles(legs[0]).ankle }] : []),
      ...(arms.length
        ? [
            { id: 'shoulder', name: 'Shoulder', min: deg(-60), max: deg(150), rest: deg(10) },
            { id: 'elbow', name: 'Elbow', min: 0, max: deg(140), rest: deg(25) },
          ]
        : []),
      ...(s.head !== 'none' ? [{ id: 'neck', name: 'Head turn', min: deg(-70), max: deg(70), rest: 0 }] : []),
    ];
    return {
      ...base,
      legs,
      arms,
      hipY,
      body: { size, y: bodyY, upright: biped },
      head: head(headAt),
      joints,
      gaits: ['stand', 'walk', 'trot', 'crouch'],
      stride: Math.max(...legs.map((l) => l.upper + l.lower)) * 0.5,
    };
  }

  // Machines without legs.
  const loco = plan.locomotion;
  const size: Vec3 =
    loco === 'wheels' ? [H * 0.5 * k, H * 0.18 * k, H] : loco === 'tracks' ? [H * 0.55 * k, H * 0.22 * k, H] : loco === 'rotors' ? [H * 0.28, H * 0.1, H * 0.28] : loco === 'base' ? [H * 0.25, H * 0.08, H * 0.25] : [H * 0.05, H * 0.05, H];
  const y = loco === 'wheels' ? H * 0.28 : loco === 'tracks' ? H * 0.28 : loco === 'rotors' ? H * 0.12 : loco === 'base' ? H * 0.04 : H * 0.03;
  const arms: Arm[] =
    s.arms !== 'none' && loco !== 'base' && loco !== 'segments'
      ? ([1, -1] as const).map((side, i) => ({ id: `arm${i}`, shoulder: [(side * size[0]) / 2, y + size[1] / 2, size[2] * 0.35] as Vec3, upper: H * 0.18, lower: H * 0.16, side }))
      : [];
  const joints: Joint[] =
    loco === 'base'
      ? [
          { id: 'base_turn', name: 'Base turn', min: deg(-170), max: deg(170), rest: 0 },
          { id: 'shoulder', name: 'Shoulder', min: deg(-80), max: deg(80), rest: deg(10) },
          { id: 'elbow', name: 'Elbow', min: 0, max: deg(150), rest: deg(40) },
          { id: 'wrist', name: 'Wrist', min: deg(-90), max: deg(90), rest: 0 },
        ]
      : [
          ...(arms.length
            ? [
                { id: 'shoulder', name: 'Shoulder', min: deg(-60), max: deg(150), rest: deg(10) },
                { id: 'elbow', name: 'Elbow', min: 0, max: deg(140), rest: deg(25) },
              ]
            : []),
          ...(s.head !== 'none' ? [{ id: 'neck', name: 'Head turn', min: deg(-70), max: deg(70), rest: 0 }] : []),
        ];
  const headAt: Vec3 = loco === 'segments' ? [0, y + H * 0.02, H / 2] : [0, y + size[1] / 2 + headSize * 0.4, size[2] / 2 - headSize * 0.3];
  return {
    ...base,
    arms,
    hipY: y,
    body: { size, y, upright: false },
    head: loco === 'base' ? null : head(headAt),
    joints,
    gaits: loco === 'wheels' || loco === 'tracks' ? ['stand', 'drive'] : loco === 'segments' ? ['stand', 'slither'] : loco === 'rotors' ? ['stand', 'fly'] : ['stand', 'work'],
    stride: H * 0.5,
  };
}

// ---- Legs: forward kinematics and two-bone IK, in the leg's plane --------------------------------
// The plane is spanned by the leg's `toward` (u, after the hip turn) and up (y). Angles: the upper
// segment's angle from straight down toward u is `hip`; `knee` bends the lower segment back by that
// much; `ankle` turns the third segment from the lower one's direction.

export type LegAngles = { turn: number; hip: number; knee: number; ankle: number };
type P2 = [number, number];
const dir = (a: number): P2 => [Math.sin(a), -Math.cos(a)];

/** The joint points of a leg in its plane, from the hip at (0, 0). */
export function legPoints(leg: Pick<Leg, 'upper' | 'lower' | 'ankle'>, a: Pick<LegAngles, 'hip' | 'knee' | 'ankle'>) {
  const d1 = dir(a.hip);
  const knee: P2 = [leg.upper * d1[0], leg.upper * d1[1]];
  const lowerAngle = a.hip - a.knee;
  const d2 = dir(lowerAngle);
  const ankle: P2 = [knee[0] + leg.lower * d2[0], knee[1] + leg.lower * d2[1]];
  const d3 = dir(lowerAngle + a.ankle);
  const foot: P2 = [ankle[0] + leg.ankle * d3[0], ankle[1] + leg.ankle * d3[1]];
  return { knee, ankle, foot };
}

/**
 * Two-bone IK: the hip and knee angles that put the end of the lower segment at `target` (u, y from
 * the hip), with the knee on the side of `toward` (or up, for splayed legs). Out-of-reach targets
 * are pulled onto the reachable circle, so a pose is always valid.
 */
export function solveTwoBone(upper: number, lower: number, target: P2, kneeUp = false): { hip: number; knee: number } {
  let [tu, ty] = target;
  let d = Math.hypot(tu, ty);
  const max = (upper + lower) * 0.999;
  const min = Math.abs(upper - lower) * 1.001 + 1e-6;
  if (d < 1e-9) [tu, ty, d] = [0, -min, min];
  if (d > max || d < min) {
    const want = clamp(d, min, max);
    tu *= want / d;
    ty *= want / d;
    d = want;
  }
  const a = (upper * upper - lower * lower + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, upper * upper - a * a));
  const px = (a * tu) / d;
  const py = (a * ty) / d;
  const nx = -ty / d;
  const ny = tu / d;
  const k1: P2 = [px + h * nx, py + h * ny];
  const k2: P2 = [px - h * nx, py - h * ny];
  const score = (k: P2) => (kneeUp ? k[1] + 0.3 * k[0] : k[0]);
  const knee = score(k1) >= score(k2) ? k1 : k2;
  const hip = Math.atan2(knee[0], -knee[1]);
  const lowerAngle = Math.atan2(tu - knee[0], -(ty - knee[1]));
  return { hip, knee: hip - lowerAngle };
}

/** The rest angles of a leg (its standing pose). */
export function legAngles(leg: Leg): LegAngles {
  return legIK(leg, [leg.reach, -leg.hip[1]]);
}

/** IK for a foot target in the leg plane (u, y from the hip), keeping a third segment vertical. */
export function legIK(leg: Leg, foot: P2, turn = 0): LegAngles {
  const kneeUp = leg.reach > 0;
  const t: P2 = [foot[0], foot[1] + leg.ankle];
  const { hip, knee } = solveTwoBone(leg.upper, leg.lower, t, kneeUp);
  // The ankle segment stays vertical: it undoes the lower segment's angle.
  return { turn, hip, knee, ankle: leg.ankle ? -(hip - knee) : 0 };
}

/** A joint value (radians) as a slider position, and back. Sliders always stay inside [0, 1]. */
export const toSlider = (j: Joint, angle: number) => clamp((angle - j.min) / (j.max - j.min), 0, 1);
export const fromSlider = (j: Joint, v: number) => j.min + clamp(v, 0, 1) * (j.max - j.min);
export const clampJoint = (j: Joint, angle: number) => clamp(angle, j.min, j.max);

/** The rest pose as slider values. */
export function restSliders(rig: Rig): Record<string, number> {
  return Object.fromEntries(rig.joints.map((j) => [j.id, toSlider(j, j.rest)]));
}

// ---- Poses -----------------------------------------------------------------------------------------

export type PoseInput = {
  gait: Gait;
  /** Time in seconds; a gait cycle lasts `CYCLE` seconds. */
  t: number;
  /** Slider values, used when the gait is Stand. */
  sliders: Record<string, number>;
  /** Root position on the ground and heading (radians, 0 faces +z). */
  at?: { x: number; z: number; heading: number };
};
export const CYCLE = 1.2;

const rotY = (v: Vec3, a: number): Vec3 => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/** The foot target of a leg at a gait time, in the leg plane, plus a hip turn and the body drop. */
function gaitFoot(leg: Leg, gait: Gait, t: number, stride: number): { foot: P2; turn: number } {
  const hipY = leg.hip[1];
  // Targets are from the standing hip; the caller corrects for the body's drop and bob.
  if (gait === 'crouch') return { foot: [leg.reach * 1.15, -hipY], turn: 0 };
  if (gait !== 'walk' && gait !== 'trot') return { foot: [leg.reach, -hipY], turn: 0 };
  const duty = gait === 'walk' ? 0.75 : 0.5;
  const phase = (((t / CYCLE + (gait === 'walk' ? leg.walkPhase : leg.trotPhase)) % 1) + 1) % 1;
  // Stance: the foot slides back under the moving body; swing: it lifts and comes forward.
  let along: number;
  let lift = 0;
  if (phase < duty) along = stride / 2 - (phase / duty) * stride;
  else {
    const p = (phase - duty) / (1 - duty);
    along = -stride / 2 + p * stride;
    lift = Math.sin(p * Math.PI) * hipY * 0.22;
  }
  // `along` is forward (+z). Split it into the leg plane (u) and a hip turn for sideways legs.
  const fwdInPlane = leg.toward[2];
  if (Math.abs(fwdInPlane) > 0.7) return { foot: [along * Math.sign(fwdInPlane) + leg.reach, -hipY + lift], turn: 0 };
  // The foot's horizontal target: out along `toward` by the reach, plus `along` forward. The hip turns
  // `toward` onto it (rotY turns a vector by minus its angle in the x-z plane).
  const tx = leg.toward[0] * leg.reach;
  const tz = leg.toward[2] * leg.reach + along;
  const angle = (x: number, z: number) => Math.atan2(z, x);
  let turn = angle(leg.toward[0], leg.toward[2]) - angle(tx, tz);
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  return { foot: [Math.hypot(tx, tz), -hipY + lift], turn: clamp(turn, deg(-35), deg(35)) };
}

/** Every primitive of the machine in a pose, in metres, in world space. */
export function pose(rig: Rig, input: PoseInput): Primitive[] {
  const { gait, t, sliders } = input;
  const at = input.at ?? { x: 0, z: 0, heading: 0 };
  const jv = (id: string) => {
    const j = rig.joints.find((x) => x.id === id);
    return j ? fromSlider(j, sliders[id] ?? toSlider(j, j.rest)) : 0;
  };
  const out: Primitive[] = [];
  const world = (v: Vec3): Vec3 => add(rotY(v, at.heading), [at.x, 0, at.z]);
  const limb = (a: Vec3, b: Vec3, r: number, slot: Slot) => out.push({ kind: 'limb', a: world(a), b: world(b), r, slot });
  const ball = (c: Vec3, r: number, slot: Slot) => out.push({ kind: 'sphere', c: world(c), r, slot });
  const box = (c: Vec3, size: Vec3, slot: Slot, yaw = 0, pitch = 0) => out.push({ kind: 'box', c: world(c), size, yaw: yaw + at.heading, pitch, slot });
  const T = rig.thick;
  const bob = gait === 'walk' || gait === 'trot' ? Math.sin((t / CYCLE) * Math.PI * 4) * rig.hipY * 0.015 : 0;

  if (rig.locomotion === 'legs') {
    const drop = gait === 'crouch' ? rig.hipY * 0.32 : 0;
    const pose = (gait === 'stand' ? 'sliders' : 'gait') as 'sliders' | 'gait';
    const body = rig.body;
    box([0, body.y - drop + bob, 0], body.size, 'primary');
    for (const leg of rig.legs) {
      const hip: Vec3 = [leg.hip[0], leg.hip[1] - drop + bob, leg.hip[2]];
      let a: LegAngles;
      if (pose === 'sliders') a = { turn: jv('hip_turn'), hip: jv('hip'), knee: jv('knee'), ankle: leg.ankle ? jv('ankle') : 0 };
      else {
        const g = gaitFoot(leg, gait, t, rig.stride);
        a = legIK({ ...leg, hip: hip }, [g.foot[0], g.foot[1] + drop - bob], g.turn);
      }
      const p = legPoints(leg, a);
      // The plane's u axis, after the hip turn.
      const u = rotY(leg.toward, a.turn);
      const to3 = (q: P2): Vec3 => add(hip, add(scale(u, q[0]), [0, q[1], 0]));
      const knee = to3(p.knee);
      const ankle = to3(p.ankle);
      const foot = to3(p.foot);
      ball(hip, T * 1.35, 'secondary');
      limb(hip, knee, T, 'secondary');
      ball(knee, T * 1.25, 'accent');
      limb(knee, ankle, T * 0.9, 'secondary');
      if (leg.ankle) {
        ball(ankle, T * 1.1, 'accent');
        limb(ankle, foot, T * 0.8, 'secondary');
      }
      ball(foot, T * 1.15, 'dark');
    }
  } else if (rig.locomotion === 'base') {
    const H = rig.metres;
    out.push({ kind: 'wheel', c: world([0, H * 0.04, 0]), r: H * 0.14, w: H * 0.08, axis: 'y', spin: 0, slot: 'secondary' });
    const work = gait === 'work' ? Math.sin((t / CYCLE) * Math.PI * 0.8) : 0;
    const turn = jv('base_turn') + work * 0.8;
    const sh = jv('shoulder') + work * 0.25;
    const el = jv('elbow') + work * 0.3;
    const wr = jv('wrist');
    const base: Vec3 = [0, H * 0.1, 0];
    const fwd = (a: number, len: number): Vec3 => rotY([0, Math.cos(a) * len, Math.sin(a) * len], turn);
    const elbow = add(base, fwd(sh, H * 0.42));
    const wrist = add(elbow, fwd(sh + el, H * 0.36));
    const tip = add(wrist, fwd(sh + el + wr, H * 0.12));
    ball(base, H * 0.06, 'accent');
    limb(base, elbow, H * 0.04, 'primary');
    ball(elbow, H * 0.05, 'accent');
    limb(elbow, wrist, H * 0.034, 'primary');
    ball(wrist, H * 0.035, 'accent');
    limb(wrist, tip, H * 0.025, 'secondary');
  } else if (rig.locomotion === 'segments') {
    const H = rig.metres;
    const n = 12;
    const wave = gait === 'slither' ? 1 : 0.15;
    for (let i = 0; i < n; i++) {
      const z = H / 2 - (i / (n - 1)) * H;
      const x = Math.sin(i * 0.7 - (t / CYCLE) * Math.PI * 2 * (gait === 'slither' ? 1 : 0)) * H * 0.06 * wave;
      ball([x, H * 0.03, z], H * 0.035 * (1 - i / (n * 2.2)), i % 2 ? 'secondary' : 'primary');
    }
  } else {
    const body = rig.body;
    const fly = rig.locomotion === 'rotors' && gait === 'fly';
    const lift = fly ? rig.metres * 0.4 + Math.sin(t * 2) * rig.metres * 0.03 : 0;
    const pitch = fly ? 0.08 : 0;
    box([0, body.y + lift + bob, 0], body.size, 'primary', 0, pitch);
    const H = rig.metres;
    const moving = gait === 'drive';
    const spin = moving ? (t / CYCLE) * rig.stride * 2 : 0;
    if (rig.locomotion === 'wheels') {
      const r = H * 0.12;
      for (const side of [1, -1])
        for (const z of [0.38, 0, -0.38]) out.push({ kind: 'wheel', c: world([side * (body.size[0] / 2 + r * 0.5), r, z * H]), r, w: r * 0.8, axis: 'x', spin: spin / r, slot: 'dark' });
    } else if (rig.locomotion === 'tracks') {
      for (const side of [1, -1]) box([side * (body.size[0] / 2 + H * 0.07), H * 0.12, 0], [H * 0.13, H * 0.24, H * 1.02], 'dark');
    } else if (rig.locomotion === 'rotors') {
      for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const tip: Vec3 = [x * H * 0.35, body.y + lift + H * 0.04, z * H * 0.35];
        limb([0, body.y + lift, 0], tip, H * 0.02, 'secondary');
        out.push({ kind: 'wheel', c: world(tip), r: H * 0.15, w: H * 0.008, axis: 'y', spin: fly ? t * 40 : 0, slot: 'light' });
      }
    }
  }

  // Arms (not the arm rig, which is all arm).
  for (const arm of rig.arms) {
    const swing = gait === 'walk' || gait === 'trot' ? Math.sin((t / CYCLE) * Math.PI * 2 + (arm.side === 1 ? 0 : Math.PI)) * 0.35 : 0;
    const sh = (gait === 'stand' ? jv('shoulder') : deg(10)) + swing;
    const el = gait === 'stand' ? jv('elbow') : deg(25);
    const drop = gait === 'crouch' ? rig.hipY * 0.32 : 0;
    const s: Vec3 = [arm.shoulder[0], arm.shoulder[1] - drop + bob, arm.shoulder[2]];
    const seg = (a: number, len: number): Vec3 => [0, -Math.cos(a) * len, Math.sin(a) * len];
    const elbow = add(s, seg(sh, arm.upper));
    const hand = add(elbow, seg(sh + el, arm.lower));
    ball(s, T * 1.2, 'secondary');
    limb(s, elbow, T * 0.85, 'secondary');
    ball(elbow, T * 1.05, 'accent');
    limb(elbow, hand, T * 0.75, 'secondary');
    ball(hand, T * 1.2, 'dark');
  }

  if (rig.head) {
    const h = rig.head;
    const drop = gait === 'crouch' && rig.locomotion === 'legs' ? rig.hipY * 0.32 : 0;
    const c: Vec3 = [h.at[0], h.at[1] - drop + bob, h.at[2]];
    const neck = gait === 'stand' ? jv('neck') : 0;
    if (h.kind === 'dome') ball(c, h.size * 0.55, 'primary');
    else if (h.kind === 'sensor-cluster') {
      box(c, [h.size * 0.7, h.size * 0.45, h.size * 0.5], 'secondary', neck);
      ball(add(c, rotY([0, 0, h.size * 0.27], neck)), h.size * 0.12, 'accent');
    } else box(c, h.kind === 'wedge' ? [h.size * 0.6, h.size * 0.35, h.size] : [h.size * 0.8, h.size * 0.7, h.size * 0.8], 'primary', neck);
  }
  return out;
}

/** Height of the posed machine (top of its highest part), for checks and framing. */
export function poseHeight(prims: Primitive[]): number {
  let top = 0;
  for (const p of prims) {
    if (p.kind === 'limb') top = Math.max(top, p.a[1] + p.r, p.b[1] + p.r);
    else if (p.kind === 'sphere') top = Math.max(top, p.c[1] + p.r);
    else if (p.kind === 'box') top = Math.max(top, p.c[1] + p.size[1] / 2);
    else top = Math.max(top, p.c[1] + (p.axis === 'x' ? p.r : p.w / 2));
  }
  return top;
}

/** The lowest point of the posed machine: feet should be on the ground (about 0). */
export function poseBottom(prims: Primitive[]): number {
  let low = Infinity;
  for (const p of prims) {
    if (p.kind === 'limb') low = Math.min(low, p.a[1] - p.r, p.b[1] - p.r);
    else if (p.kind === 'sphere') low = Math.min(low, p.c[1] - p.r);
    else if (p.kind === 'box') low = Math.min(low, p.c[1] - p.size[1] / 2);
    else low = Math.min(low, p.c[1] - (p.axis === 'x' ? p.r : p.w / 2));
  }
  return low;
}

/** How far the posed machine reaches from its centre on the ground, for footprint checks. */
export function poseRadius(prims: Primitive[], at: { x: number; z: number } = { x: 0, z: 0 }): number {
  let r = 0;
  const d = (v: Vec3) => Math.hypot(v[0] - at.x, v[2] - at.z);
  for (const p of prims) {
    if (p.kind === 'limb') r = Math.max(r, d(p.a), d(p.b));
    else if (p.kind === 'box') r = Math.max(r, d(p.c) + Math.hypot(p.size[0], p.size[2]) / 2);
    else r = Math.max(r, d(p.c) + p.r * (p.kind === 'sphere' ? Math.max(1, p.widthScale ?? 1) : 1));
  }
  return r;
}
