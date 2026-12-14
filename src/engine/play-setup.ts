import { applyPlan, parseSpec, DEFAULT_SPEC, type MachineSpec } from './machineshop';
import { buildRig, pose, poseHeight, poseRadius } from './rig';
import type { CodeWorld } from './code-world';
import { playScale } from './play';
import type { PlayCharacter } from './play-engine';

/**
 * The default humanoid character spec (1.75 m, slender, two arms, two legs), built on the
 * same procedural rig as robots so it walks, trots, and runs smoothly.
 */
export const PERSON_SPEC: MachineSpec = parseSpec({
  ...applyPlan(DEFAULT_SPEC, 'biped'),
  scale: 'human',
  build: 'slender',
  head: 'dome',
  arms: 'two',
  hands: 'none',
  legs: { count: 2, joints: 2, knees: 'forward', feet: 'pads' },
  mechanisms: [],
  colours: { primary: 'grey', secondary: 'graphite', accent: 'grey' },
});

/** Builds a procedural robot/character rig scaled to fit comfortably inside a code world. */
export function robotCharacter(
  spec: unknown,
  opts: { colours: boolean; room: CodeWorld['room'] | null; fit: boolean; key: string },
): PlayCharacter & { kind: 'robot' } {
  let parsed;
  try {
    parsed = parseSpec(spec ?? DEFAULT_SPEC);
  } catch {
    parsed = DEFAULT_SPEC;
  }
  const rig = buildRig(parsed);
  const rest = pose(rig, { gait: 'stand', t: 0, sliders: {} });
  const scale = opts.room && opts.fit ? playScale(poseHeight(rest), poseRadius(rest), opts.room) : 1;
  return {
    kind: 'robot',
    rig,
    colours: opts.colours,
    scale,
    key: `robot:${opts.key}:${opts.colours}:${scale.toFixed(3)}:${JSON.stringify(parsed)}`,
  };
}
