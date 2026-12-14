import type { FilmMove } from '../engine/stage-camera';
import type { Motion } from './motion';

export type Mark = {
  time: number;
  heading: number;
  yaw: number;
  pitch?: number;
  speed: number;
  running: boolean;
  grounded: boolean;
  vy: number;
};
export type Shot = { direction: string; pivot: number };
const camera: Record<FilmMove, string> = {
  none: 'Keep the subject framed as the action unfolds.',
  locked: 'Hold the camera still.',
  pull: 'Dolly back smoothly, letting the scene open up.',
  push: 'Push in gradually on the subject.',
  orbit: 'Arc the camera to the right around the subject.',
  reverse: 'Arc the camera to the left around the subject.',
  crane: 'Rise smoothly above the subject.',
  down: 'Descend smoothly toward the subject.',
};
const delta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Retain the order of meaningful changes without turning key presses into a timecode script.
export function describeShot(marks: Mark[], move: FilmMove, motion: Motion): Shot {
  const first = marks[0];
  const duration = marks.at(-1)?.time ?? 0;
  if (!first || duration <= 0) return { direction: camera[move], pivot: 500 };
  const facing = Math.abs(delta(first.yaw, first.heading));
  const opening = (first.pitch ?? 0) > 1.49 ? 'Open directly above the subject, looking straight down.'
    : (first.pitch ?? 0) > 1 ? 'Open high above the subject, looking down at an angle.'
    : facing > 2.4 ? 'Open from behind.' : facing < 0.75 ? 'Open facing the subject.' : 'Open in a side view.';
  const beats: string[] = [];
  const add = (beat: string) => {
    if (beats.at(-1) !== beat && beats.length < 7) beats.push(beat);
  };
  let heading = first.heading;
  let moving = false,
    running = false,
    airborne = false;
  let lastMove = 0,
    pivot = 500,
    best = 0;
  for (const [index, m] of marks.entries()) {
    const t = m.time / duration;
    // Prefer the apex of a jump or the clearest change of facing over a neutral midpoint.
    const deviation = Math.abs(delta(first.heading, m.heading) - t * delta(first.heading, marks.at(-1)!.heading));
    if (!m.grounded && m.vy > 0.25 && !airborne) {
      airborne = true;
      add('jumps');
    }
    if (m.grounded && airborne) {
      airborne = false;
      add('lands');
    }
    const score = (airborne ? 5 - Math.min(3, Math.abs(m.vy)) : Math.min(Math.PI, deviation)) - Math.abs(t - 0.5);
    if (t >= 0.12 && t <= 0.88 && score > best) {
      best = score;
      pivot = Math.round(1000 * t);
    }
    if (m.speed > 0.14) {
      // Look ahead two samples so brief acceleration and braking do not become extra actions.
      const next = marks[index + 2];
      const run: boolean = !moving ? m.running || !!next?.running : next && next.speed > 0.14 && next.running === m.running ? m.running : running;
      if (!moving || run !== running) {
        if (!beats.length && m.time > 0.6) add('pauses');
        if (motion === 'general') add('moves forward');
        else add(run ? 'runs forward' : moving ? 'slows to a walk' : 'walks forward');
      }
      moving = true;
      running = run;
      lastMove = m.time;
    } else if (moving && m.time - lastMove > 0.33 && !airborne) {
      moving = running = false;
      add('comes to a stop');
    }
    const turn = delta(heading, m.heading);
    if (Math.abs(turn) >= Math.PI / 6) {
      const back = Math.abs(delta(first.heading, m.heading)) < Math.PI / 10;
      add(back ? 'faces the original direction again' : turn < 0 ? 'turns right' : 'turns left');
      heading = m.heading;
    }
  }
  if (!beats.length) add('holds position');
  const last = beats.pop()!;
  const action = beats.length ? beats.join(', ') + ' and ' + last : last;
  const direction = [opening, 'The subject ' + action + '.', camera[move]].join(' ');
  return { direction, pivot };
}
