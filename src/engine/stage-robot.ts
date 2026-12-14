import { pose, type Primitive, type Slot, type Rig } from './rig';

// A miniature robot for the public stage. Attach the helmet and pack to
// the animated torso, preserving the walking rig and its measured envelope.
export function robotPose(rig: Rig, input: Parameters<typeof pose>[1], plain = false): Primitive[] {
  const parts = pose(rig, input);
  const body = parts[0];
  if (body.kind !== 'box' || !rig.head) return parts;
  const h = rig.metres;
  const [x, y, z] = body.c;
  const [width, height, depth] = body.size;
  const crown = y + height / 2 + h * 0.112;
  parts.pop();
  function box(cx: number, cy: number, cz: number, w: number, b: number, d: number, slot: Slot) {
    parts.push({ kind: 'box', c: [cx, cy, cz], size: [w, b, d], slot, yaw: 0, pitch: 0 });
  }
  box(x, crown, z, h * 0.32, h * 0.19, h * 0.26, 'accent');
  box(x, crown, z + h * 0.13, h * 0.27, h * 0.12, h * 0.02, 'dark');
  for (const p of parts) if (p.kind === 'limb') p.r *= 1.32;
  if (plain) return parts;
  for (const side of [-1, 1]) {
    box(x + side * h * 0.066, crown, z + h * 0.143, h * 0.025, h * 0.054, h * 0.01, 'light');
    box(x + side * h * 0.162, crown, z, h * 0.035, h * 0.1, h * 0.105, 'primary');
    box(x + side * width * 0.34, y, z - depth * 0.5, width * 0.075, height, h * 0.03, 'secondary');
  }
  box(x + h * 0.104, crown + h * 0.127, z, h * 0.012, h * 0.08, h * 0.012, 'dark');
  parts.push({ kind: 'sphere', slot: 'primary', r: h * 0.024, c: [x + h * 0.104, crown + h * 0.18, z] });
  box(x, y, z - depth * 0.5, width * 0.59, height * 0.7, h * 0.12, 'secondary');
  box(x, y, z - depth * 0.5 - h * 0.063, width * 0.5, height * 0.55, h * 0.014, 'primary');
  box(x, y + 0.02 * h, z - depth * 0.5 - h * 0.073, width * 0.33, h * 0.02, h * 0.012, 'accent');
  return parts;
}
