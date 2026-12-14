import type { BodyPlanId } from '../engine/machineshop';

export const motionStyles = ['biped', 'robot', 'general'] as const;
export type Motion = (typeof motionStyles)[number];

export function motionFor(actor: BodyPlanId | 'figure' | 'humanoid'): Motion {
  if (actor === 'biped') return 'robot';
  return actor === 'humanoid' || actor === 'figure' ? 'biped' : 'general';
}

/** Only direct the performance. The editable look supplies the subject, style and action. */
export function directMotion(look: string, motion?: Motion) {
  const prompt = look.trim();
  if (!prompt || !motion) return prompt;
  const blocking =
    'Treat the guide as rough blocking. Keep the route, framing, camera move and main action beats. Reinterpret stiff poses and abrupt transitions as one fluid, real-time performance with natural momentum.';
  const steps =
    'When walking, transfer weight through planted feet with soft knees and a relaxed opposing arm swing. Let the gaze lead turns, followed by shoulders, hips and feet.';
  const movement = {
    biped: steps + ' Ease into stops, let the arms settle and keep subtle breathing during holds.',
    robot: steps + ' Ease into stops with a small shift of balance, letting the arms settle after the torso.',
    general:
      'Move according to the subject’s structure and weight. Build speed gradually, carry momentum through turns and settle smoothly into stops. Preserve intentional holds.',
  };
  return [prompt, blocking + ' ' + movement[motion]].join('\n\n');
}

/** Stills are spatial notes. Never tell the model to animate or imitate the mannequin. */
export function directCinema(look: string, direction: string, motion: Motion, referenceCount = 0) {
  const acting =
    motion === 'biped'
      ? 'Direct a living, unselfconscious performance. Let attention lead the body. Give each step weight and its own rhythm, with small adjustments of balance, relaxed hands and breath in the pauses.'
      : 'Give the subject a physical sense of mass, with anticipation, momentum through turns and a natural settling motion.';
  return [
    look.trim(),
    referenceCount
      ? 'Film one continuous shot. Use the last three images only for composition, spatial relationships and the broad path. Replace every placeholder.'
      : 'Film one continuous shot. The three reference images are rough staging sketches in story order. Use them only for composition, spatial relationships and the broad path through the scene. Replace all placeholder shapes and materials.',
    direction.trim(),
    'Invent the performance and its timing freely between those moments. ' + acting,
    'Follow the camera direction with continuous perspective, cinematic light and natural shutter blur. Keep the entire shot in one place and real time, without cuts or text.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function directReference(look: string, count: number, cinema: boolean, fixed = false) {
  if (fixed) {
    look += '\n\nKeep the camera completely stationary. Match the guide’s angle, framing and constant subject scale. Let the subject cross the frame without tracking or zooming.';
  }
  if (!count) return look;
  const art = count === 1 ? 'Image 1 defines' : 'Images 1 through ' + count + ' define';
  const staging = cinema
    ? 'Images ' + (count + 1) + ', ' + (count + 2) + ' and ' + (count + 3) + ' are the three rough staging sketches in time order.'
    : 'Use the video as the movement and camera guide.';
  return (
    art +
    ' the finished character design, art technique, colors and lighting for every frame. ' +
    staging +
    ' Match the direction of travel.' +
    (fixed ? '' : ' A subject approaching the lens should grow in frame.') +
    ' Keep the finished design throughout. Do not cut between references.\n\n' +
    look
  );
}
