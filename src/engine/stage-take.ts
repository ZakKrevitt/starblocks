import type { Plan } from './worldshop-plan';
/** Clip frames by shape: what the canvas draws while recording. */
export const FRAME = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 960, height: 960 },
} as const;

/**
 * A first look for the render, written from the world and the character; the user edits it in
 * Video. The place comes first (the plan's own summary), then who is in it, then the instruction
 * that matters most for a guided render: replace the grey shapes, keep the camera and timing.
 */
export function draftLook(plan: Pick<Plan, 'name' | 'summary' | 'time_of_day'> | null, character: string) {
  return draftAppearance(plan, character) + ' Keep the camera move, the layout and the timing of the clip exactly.';
}

/** StarBlocks handles performance separately so the look can be edited without locking the poses. */
export function draftAppearance(plan: Pick<Plan, 'name' | 'summary' | 'time_of_day'> | null, character: string, placement = 'at the centre of the frame') {
  const place = (plan?.summary || plan?.name || 'The place in the clip').trim().replace(/\.$/, '');
  const who = character && character !== 'A person' ? character : 'a person';
  const time = plan?.time_of_day && !place.toLowerCase().includes(plan.time_of_day) ? ` at ${plan.time_of_day === '1am' ? 'night' : plan.time_of_day === 'golden' ? 'golden hour' : plan.time_of_day === 'day' ? 'midday' : plan.time_of_day}` : '';
  return `${place.charAt(0).toUpperCase()}${place.slice(1)}${time}, with ${who} ${placement}. Use natural light and lifelike materials for the set and character.`;
}

/** A downloaded take's file name, by local time: starblocks-take-2026-11-24-1432.mp4. */
export function takeFileName(at: Date, ext: 'mp4' | 'webm') {
  const two = (n: number) => String(n).padStart(2, '0');
  return `starblocks-take-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}.${ext}`;
}
