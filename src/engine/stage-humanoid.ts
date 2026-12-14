import { angleDelta } from './play';
import { CYCLE, type Primitive, type Rig, type Slot, type Vec3, type pose } from './rig';

// Visual follow-through belongs to the pilot. It never drives navigation or camera position.
export class HumanoidMotion {
  private angularSpeed = 0;
  private shoulderTurn = 0;
  private strideSpeed = 0;
  private effort = 0;
  private seconds = 0;

  reset() {
    this.angularSpeed = this.shoulderTurn = 0;
    this.strideSpeed = this.effort = this.seconds = 0;
  }

  turn(heading: number, target: number, dt: number, speed: number) {
    const gap = angleDelta(heading, target);
    if (Math.abs(gap) < 0.0005) {
      this.angularSpeed = 0;
      return target;
    }
    // Exact critically damped step. Limit the lead on large reversals and release
    // the previous turn's momentum when a new input asks for the opposite direction.
    const lead = Math.sign(gap) * Math.min(Math.abs(gap), 1.4);
    const omega = 16 * speed;
    const decay = Math.exp(-omega * dt);
    const velocity = this.angularSpeed * gap > 0 ? this.angularSpeed : 0;
    const change = velocity - omega * lead;
    const step = lead + (change * dt - lead) * decay;
    if (Math.abs(step) >= Math.abs(gap)) {
      this.angularSpeed = 0;
      return target;
    }
    this.angularSpeed = (velocity - omega * change * dt) * decay;
    return heading + step;
  }

  // Keep the phase on real distance, but give the raised foot time to land
  // when a key is released. Starting another step is still immediate.
  settle(speed: number, dt: number) {
    this.strideSpeed = dt ? Math.max(speed, this.strideSpeed * Math.exp(-11 * dt)) : speed;
    return this.strideSpeed;
  }

  upperBody(strideTime: number, relativeSpeed: number, dt: number) {
    this.seconds += dt;
    // The last arm swing dies away over a few tenths of a second after foot contact.
    const target = Math.min(1.55, relativeSpeed);
    const rate = target < this.effort ? 8 : 18;
    this.effort += (target - this.effort) * (1 - Math.exp(-rate * dt));
    const swing = this.effort * 0.45 * Math.cos(2 * Math.PI * (strideTime / CYCLE - 0.08));
    const lead = 0.18 * Math.tanh(this.angularSpeed / 5);
    this.shoulderTurn += (lead - this.shoulderTurn) * (1 - Math.exp(-16 * dt));
    const breath = 0.004 * Math.sin(this.seconds * 1.7);
    return { swing, turn: this.shoulderTurn, breath, effort: this.effort };
  }
}

export type UpperBody = ReturnType<HumanoidMotion['upperBody']>;

// A costumed human built in body-height units. All poses emit the same parts
// in the same order so the existing walk/run mixer can blend joint positions.
export function humanoidPose(rig: Rig, { gait, t }: Parameters<typeof pose>[1], plain = false, upper?: UpperBody): Primitive[] {
  const h = rig.metres;
  const parts: Primitive[] = [];
  const point = ([x, y, z]: Vec3): Vec3 => [x * h, y * h, z * h];
  function ball(c: Vec3, r: number, slot: Slot, widthScale = 1) {
    parts.push({ kind: 'sphere', c: point(c), r: h * r, widthScale, slot });
  }
  function tube(a: Vec3, b: Vec3, r: number, slot: Slot, widthScale = 1) {
    parts.push({ kind: 'limb', a: point(a), b: point(b), r: h * r, widthScale, slot });
  }
  function box(c: Vec3, size: Vec3, slot: Slot) {
    parts.push({ kind: 'box', c: point(c), size: point(size), yaw: 0, pitch: 0, slot });
  }
  const running = gait === 'trot';
  const stride = gait === 'stand' ? 0 : rig.stride / h;
  const cycle = t / CYCLE;
  const duty = running ? 0.5 : 0.75;
  const feet = [-1, 1].map((side) => {
    const phase = (cycle + (side === 1 ? 0.5 : 0)) % 1;
    const swing = Math.max(0, (phase - duty) / (1 - duty));
    const footZ = stride * (phase < duty ? 0.5 - phase / duty : swing - 0.5);
    const ankle = 0.056 + Math.sin(swing * Math.PI) * stride * (running ? 0.24 : 0.13);
    return { side, footZ, ankle };
  });
  const bone = 0.241;
  // Lower the hips at heel strike so neither leg stretches to reach its mark.
  const hip = Math.min(0.535, ...feet.map(({ footZ, ankle }) => ankle + Math.sqrt(Math.max(0, (2 * bone) ** 2 - footZ ** 2)) - 0.003));
  const lean = upper ? upper.effort * 0.022 : stride * (running ? 0.09 : 0.035);
  const shoulder = hip + 0.265 + (upper?.breath ?? 0);
  const face = shoulder + 0.13;
  const twist = upper ? upper.turn - 0.24 * upper.swing : 0;
  const headX = (upper?.turn ?? 0) * 0.09;
  // A single oval torso keeps the guide smooth even in close-ups.
  tube([0, hip - 0.014, 0], [0, hip + 0.078, 0], 0.074, 'secondary', 1.38);
  tube([0, hip + 0.032, 0], [0, shoulder, lean], 0.076, 'primary', 1.51);
  ball([0, shoulder, lean], 0.076, 'primary', 1.51);
  tube([0, shoulder, lean], [headX, face, lean], 0.035, 'light');
  if (plain) {
    ball([headX, face, lean + 0.012], 0.071, 'primary');
    ball([headX, face - 0.022, lean + 0.019], 0.061, 'primary');
  } else {
    ball([0, shoulder + 0.005, lean - 0.048], 0.068, 'primary');
    tube([0, shoulder + 0.02, lean], [0, shoulder + 0.052, lean], 0.059, 'accent');
    // A readable face from the front, short swept hair with a tied knot behind.
    ball([headX, face - 0.012, lean + 0.013], 0.062, 'light');
    ball([headX, face + 0.011, lean - 0.005], 0.07, 'dark');
    ball([headX, face + 0.047, lean - 0.066], 0.041, 'dark');
    ball([headX, face - 0.022, lean + 0.073], 0.009, 'light');
  }
  for (const { side, footZ, ankle } of feet) {
    if (!plain) ball([headX + side * 0.023, face - 0.011, lean + 0.07], 0.0065, 'dark');
    if (!plain) ball([headX + side * 0.063, face - 0.013, lean + 0.013], 0.012, 'light');

    const x = side * 0.055;
    const drop = hip - ankle;
    // Equal length thigh and shin. The knee lies on the forward side of
    // the perpendicular bisector between hip and ankle.
    const reach = Math.hypot(drop, footZ);
    const bend = Math.sqrt(Math.max(0, bone ** 2 - (reach / 2) ** 2)) / reach;
    const knee: Vec3 = [x, (hip + ankle) / 2 + footZ * bend, footZ / 2 + drop * bend];
    tube([x, hip, 0], knee, 0.049, 'secondary');
    ball(knee, 0.049, 'secondary');
    tube(knee, [x, ankle, footZ], 0.038, 'secondary');
    tube([x, ankle - 0.019, footZ - 0.008], [x, ankle - 0.019, footZ + 0.075], 0.037, 'accent');
    ball([x, ankle - 0.019, footZ - 0.008], 0.037, 'accent');
    ball([x, ankle - 0.019, footZ + 0.075], 0.037, 'accent');
    if (!plain) box([x, ankle - 0.01, footZ + 0.034], [0.076, 0.018, 0.026], 'primary');

    const run = upper ? Math.min(1, Math.max(0, (upper.effort - 1.2) / 0.35)) : Number(running);
    const arm = (upper ? side * upper.swing : -footZ * 2.5) - 0.19 - 0.37 * run;
    const fore = arm + 0.44 + 0.91 * run;
    const top: Vec3 = [side * 0.122 * Math.cos(twist), shoulder, lean - side * 0.122 * Math.sin(twist)];
    const elbow: Vec3 = [top[0] + side * 0.027, shoulder - 0.165 * Math.cos(arm), top[2] + 0.165 * Math.sin(arm)];
    const wrist: Vec3 = [elbow[0] + side * 0.001, elbow[1] - 0.144 * Math.cos(fore), elbow[2] + 0.144 * Math.sin(fore)];
    ball(top, 0.048, 'primary');
    tube(top, elbow, 0.044, 'primary');
    ball(elbow, 0.044, 'primary');
    tube(elbow, wrist, 0.035, 'primary');
    ball(wrist, 0.035, 'accent');
    ball([wrist[0], wrist[1] - 0.039 * Math.cos(fore), wrist[2] + 0.039 * Math.sin(fore)], 0.031, 'light');
  }
  return parts;
}
