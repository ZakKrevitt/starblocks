import { buildOpenRouterInput, wholeCents, type OpenRouterModel } from './video';

const MAX_IMAGE_REFERENCES = 9;
const VIDEO_INPUT = /^video_tokens(?:_(\w+?))?_with_video_input$/;

export const isVideoEdit = (m: OpenRouterModel) =>
  !m.supported_durations?.some((d) => d > 0) && Number(m.pricing_skus?.cents_per_second_output) > 0;

export const isHappyWan = (m: OpenRouterModel) => ['alibaba/happywan', 'alibaba/happywan-prime'].includes(m.id);

function happyRates(m: OpenRouterModel, res: string) {
  const input = Number(m.pricing_skus?.['input_video_seconds_' + res]);
  const output = Number(m.pricing_skus?.['duration_seconds_' + res]);
  return input > 0 && output > 0 && Number.isFinite(input + output) ? { input, output } : null;
}

export const takesVideoInput = (m: OpenRouterModel) =>
  isHappyWan(m)
    ? Boolean(m.supported_durations?.some((d) => d >= 2 && d <= 15) && m.supported_resolutions?.some((r) => happyRates(m, r)))
    : isVideoEdit(m) ||
      (Boolean(m.supported_durations?.some((d) => d > 0)) && Object.keys(m.pricing_skus ?? {}).some((k) => VIDEO_INPUT.test(k)));

const ratio = (a: string) => {
  const [w, h] = a.split(':').map(Number);
  return w && h ? w / h : 16 / 9;
};
const resPx = (r: string) => Number.parseInt(r, 10) || 720;

/**
 * Estimates the cost in whole cents of a render with a video guide reference.
 * Returns null if the model publishes no rate for the requested resolution.
 */
export function guideCents(
  m: OpenRouterModel,
  o: { seconds: number; inputSeconds: number; resolution: string; aspect: string },
): number | null {
  const skus = m.pricing_skus ?? {};
  if (isHappyWan(m)) {
    const rates = happyRates(m, o.resolution);
    if (!rates || !(o.seconds > 0 && o.inputSeconds > 0)) return null;
    const cents = 100 * (rates.input * o.inputSeconds + rates.output * o.seconds);
    return Number.isFinite(cents) ? wholeCents(Math.max(cents, Number(skus.minimum_cents_per_generation) || 0)) : null;
  }
  if (isVideoEdit(m)) {
    const cents = Number(skus.cents_per_second_output) * Math.max(1, Math.ceil(o.inputSeconds - 1e-9));
    const minimum = Number(skus.minimum_cents_per_generation);
    return wholeCents(Number.isFinite(minimum) && minimum > cents ? minimum : cents);
  }
  const res = o.resolution.toLowerCase();
  let rate: number | null = null;
  let generic: number | null = null;
  for (const [key, raw] of Object.entries(skus)) {
    const match = key.match(VIDEO_INPUT);
    const value = Number(raw);
    if (!match || !Number.isFinite(value) || value <= 0) continue;
    if (!match[1]) generic = value;
    else if (match[1].toLowerCase() === res) rate = value;
  }
  const listedOwn = Object.keys(skus).some((k) => k.match(VIDEO_INPUT)?.[1]?.toLowerCase() === res);
  const perToken = listedOwn ? rate : generic;
  if (perToken === null) return null;
  const short = resPx(o.resolution);
  const r = ratio(o.aspect);
  const area = r >= 1 ? short * short * r : (short * short) / r;
  const tokens = (area * 24 * (o.seconds + o.inputSeconds)) / 1024;
  const cents = tokens * perToken * 100;
  const minimum = Number(skus.minimum_cents_per_generation);
  return wholeCents(Number.isFinite(minimum) && minimum > cents ? minimum : cents);
}

/**
 * Builds the request body for a video-guided render.
 * Video goes first in input_references, followed by optional audio and reference images.
 */
export function guideRequest(
  m: OpenRouterModel,
  o: {
    prompt: string;
    seconds: number;
    resolution: string;
    aspect: string;
    audio: boolean;
    seed: number | null;
    video: string;
    audioReference?: string;
    images: string[];
  },
) {
  if (isVideoEdit(m)) {
    const input: Record<string, unknown> = {
      model: m.id,
      prompt: o.prompt,
      input_references: [{ type: 'video_url', video_url: { url: o.video } }],
    };
    if (m.seed && o.seed !== null) input.seed = o.seed;
    return { input, used: null };
  }
  const { input, used } = buildOpenRouterInput(
    m,
    o.prompt,
    { duration: o.seconds, aspectRatio: o.aspect, resolution: o.resolution, audio: o.audio, seed: o.seed },
    undefined,
    [],
  );
  input.input_references = [
    { type: 'video_url', video_url: { url: o.video } },
    ...(o.audioReference ? [{ type: 'audio_url', audio_url: { url: o.audioReference } }] : []),
    ...o.images.slice(0, MAX_IMAGE_REFERENCES).map((url) => ({ type: 'image_url', image_url: { url } })),
  ];
  return { input, used };
}
