import { clampPitch } from './play';

export const CAMERAS = [
  { label: 'Auto · Follow', distance: 1, tilt: 18, aim: 70, fov: 55 },
  { label: 'Close-up', distance: 0.55, tilt: 4, aim: 80, fov: 35 },
  { label: 'Wide', distance: 1.5, tilt: 13, aim: 60, fov: 68 },
  { label: 'Low angle', distance: 1, tilt: -9, aim: 62, fov: 48 },
  { label: 'Overhead', distance: 1.9, tilt: 68, aim: 50, fov: 60 },
] as const;
export const MOVES = {
  none: 'Follow my run',
  orbit: 'Orbit right',
  reverse: 'Orbit left',
  push: 'Push in',
  pull: 'Pull back',
  crane: 'Crane up',
  down: 'Crane down',
  locked: 'Locked camera',
};
export type FilmMove = keyof typeof MOVES;
export const DEFAULT_CONTROLS = { distance: 1, tilt: 18, aim: 70, fov: 55, pace: 1, turn: 1, jump: 1, sensitivity: 1, alwaysRun: false };
export type StageControls = typeof DEFAULT_CONTROLS;
type Pose = { yaw: number; pitch: number; zoom: number };

// Evaluate from the starting pose, never by accumulating frame deltas. Slow devices
// still reach the same composition at the same point in the recorded take.
export function sampleMove(kind: FilmMove, from: Pose, progress: number, strength: number): Pose {
  const t = Math.min(1, Math.max(0, progress));
  const k = t * t * (3 - 2 * t) * strength;
  const pose = { ...from };
  switch (kind) {
    case 'orbit':
    case 'reverse':
      pose.yaw += (kind === 'orbit' ? 1 : -1) * Math.PI * k;
      break;
    case 'push':
      pose.zoom = Math.max(0.32, from.zoom * (1 - 0.46 * k));
      break;
    case 'pull':
      pose.zoom = from.zoom * (1 + 0.65 * k);
      break;
    case 'crane':
    case 'down':
      // A straight-down shot can already be above the ordinary orbit limit.
      // Starting a crane descent must preserve its opening angle.
      pose.pitch = from.pitch > clampPitch(from.pitch)
        ? Math.min(Math.PI / 2, from.pitch + (kind === 'crane' ? 0.75 : -0.52) * k)
        : clampPitch(from.pitch + (kind === 'crane' ? 0.75 : -0.52) * k);
      break;
  }
  return pose;
}
