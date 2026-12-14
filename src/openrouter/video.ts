import { z } from 'zod';
import { GateError } from './errors';

export type UsedSettings = {
  duration: number | null;
  aspectRatio: string | null;
  resolution: string | null;
  audio: boolean | null;
};

/** Rounds a price up to whole cents, ignoring floating-point dust ($0.10 * 6 = 60 cents). */
export const wholeCents = (cents: number) => Math.max(1, Math.ceil(Math.round(cents * 1e6) / 1e6));

export const openRouterModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  created: z.number().nullish(),
  supported_resolutions: z.array(z.string()).nullish(),
  supported_aspect_ratios: z.array(z.string()).nullish(),
  supported_durations: z.array(z.number()).nullish(),
  supported_frame_images: z.array(z.string()).nullish(),
  generate_audio: z.boolean().nullish(),
  seed: z.boolean().nullish(),
  pricing_skus: z.record(z.string(), z.string()).nullish(),
});
export type OpenRouterModel = z.infer<typeof openRouterModelSchema>;

const resNumber = (r: string) => {
  const v = r.toLowerCase();
  if (v === '4k') return 2160;
  if (v === '2k') return 1440;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

const ratio = (a: string) => {
  const [w, h] = a.split(':').map(Number);
  return w && h ? w / h : null;
};

function nearest<T>(options: T[], score: (o: T) => number) {
  return [...options].sort((a, b) => score(a) - score(b))[0];
}

type Wanted = { duration: number; aspectRatio: string; resolution: string; audio: boolean; seed: number | null };

/**
 * Builds an OpenRouter video request payload snapped to the capabilities the model publishes.
 * Never carries both a first frame and input_references (providers keep the frame and drop references).
 */
export function buildOpenRouterInput(
  m: OpenRouterModel,
  prompt: string,
  s: Wanted,
  image?: string,
  references: string[] = [],
): { input: Record<string, unknown>; used: UsedSettings } {
  if (image && references.length) {
    throw new GateError(
      'INVALID_INPUT',
      'A video request cannot carry both a first frame and references: the provider keeps the frame and drops the references.',
    );
  }
  const input: Record<string, unknown> = { model: m.id, prompt };
  const durations = (m.supported_durations ?? []).filter((d) => d > 0);
  const duration = durations.length
    ? nearest(durations, (d) => Math.abs(d - s.duration) + (d < s.duration ? 0.01 : 0))
    : null;
  if (duration !== null) input.duration = duration;
  const resolutions = m.supported_resolutions ?? [];
  const wantRes = resNumber(s.resolution) ?? 720;
  const resolution = resolutions.length
    ? nearest(resolutions, (r) => Math.abs((resNumber(r) ?? 0) - wantRes))
    : null;
  if (resolution) input.resolution = resolution;
  let aspectRatio: string | null = null;
  if (image) {
    input.frame_images = [{ type: 'image_url', image_url: { url: image }, frame_type: 'first_frame' }];
    aspectRatio = 'from image';
  } else {
    if (references.length) {
      input.input_references = references.map((url) => ({ type: 'image_url', image_url: { url } }));
    }
    if (m.supported_aspect_ratios?.length) {
      const want = ratio(s.aspectRatio) ?? 9 / 16;
      aspectRatio = m.supported_aspect_ratios.includes(s.aspectRatio)
        ? s.aspectRatio
        : nearest(m.supported_aspect_ratios, (a) => Math.abs(Math.log((ratio(a) ?? 1) / want)));
      input.aspect_ratio = aspectRatio;
    }
  }
  let audio: boolean | null = null;
  if (m.generate_audio) {
    input.generate_audio = s.audio;
    audio = s.audio;
  }
  if (m.seed && s.seed !== null) input.seed = s.seed;
  return { input, used: { duration, aspectRatio, resolution, audio } };
}

function frameSize(resolution: string, aspectRatio: string) {
  const short = resNumber(resolution) ?? 720;
  const r = ratio(aspectRatio) ?? 9 / 16;
  return r >= 1 ? { w: Math.round(short * r), h: short } : { w: short, h: Math.round(short / r) };
}

const IGNORED = /reference|continuation|video_input|image_input|megapixel|minimum|output_count/;
const RES_TOKEN = /_(480p|540p|720p|768p|1024p|1080p|2k|4k)$/i;

/**
 * Estimates the cost of an OpenRouter video request from its published SKUs.
 * The actual usage.cost returned when the job completes replaces this estimate.
 */
export function priceOpenRouter(
  m: OpenRouterModel,
  used: UsedSettings,
  mode: 'text' | 'image',
  aspectRatio: string,
  references = 0,
): { cents: number | null; note: string } {
  const skus = m.pricing_skus ?? {};
  const seconds = used.duration ?? 0;
  const res = (used.resolution ?? '').toLowerCase();
  const audio = used.audio ?? false;
  type Candidate = { key: string; value: number; unit: 'usd_s' | 'cents_s' | 'usd_token'; score: number };
  const candidates: Candidate[] = [];
  for (const [key, raw] of Object.entries(skus)) {
    const value = Number(raw);
    if (!Number.isFinite(value) || IGNORED.test(key)) continue;
    let rest = key;
    let score = 0;
    if (rest.startsWith('text_to_video_')) {
      if (mode !== 'text') continue;
      rest = rest.slice('text_to_video_'.length);
      score += 1;
    } else if (rest.startsWith('image_to_video_')) {
      if (mode !== 'image') continue;
      rest = rest.slice('image_to_video_'.length);
      score += 1;
    }
    const resMatch = rest.match(RES_TOKEN);
    if (resMatch) {
      if (resMatch[1].toLowerCase() !== res) continue;
      rest = rest.slice(0, -resMatch[0].length);
      score += 2;
    }
    if (rest.endsWith('_with_audio')) {
      if (!audio) continue;
      rest = rest.slice(0, -'_with_audio'.length);
      score += 1;
    } else if (rest.endsWith('_without_audio')) {
      if (audio) continue;
      rest = rest.slice(0, -'_without_audio'.length);
      score += 1;
    }
    const unit =
      rest === 'duration_seconds'
        ? 'usd_s'
        : rest === 'cents_per_second_output' || rest === 'cents_per_video_output_second'
          ? 'cents_s'
          : rest === 'video_tokens'
            ? 'usd_token'
            : null;
    if (unit) candidates.push({ key, value, unit, score });
  }
  const audioSpecific = candidates.some((c) => /_with_audio/.test(c.key));
  const usable = audio && audioSpecific ? candidates.filter((c) => /_with_audio/.test(c.key)) : candidates;
  const best = usable.sort((a, b) => b.score - a.score)[0];
  if (!best || !seconds) return { cents: null, note: 'OpenRouter lists no per-second price for these settings' };
  let cents: number;
  let note: string;
  if (best.unit === 'usd_s') {
    cents = best.value * seconds * 100;
    note = `OpenRouter listed rate, $${best.value} per second`;
  } else if (best.unit === 'cents_s') {
    cents = best.value * seconds;
    note = `OpenRouter listed rate, ${best.value}c per second`;
  } else {
    const { w, h } = frameSize(used.resolution ?? '720p', aspectRatio);
    const tokens = (w * h * 24 * seconds) / 1024;
    cents = tokens * best.value * 100;
    note = `OpenRouter token rate for a ${w}x${h}, 24 fps clip`;
  }
  const perReference = Number(skus.reference_images);
  if (references > 0 && Number.isFinite(perReference) && perReference > 0) {
    cents += perReference * references * 100;
    note += `, plus $${perReference} per reference image`;
  }
  const minimum = Number(skus.minimum_cents_per_generation);
  if (Number.isFinite(minimum) && minimum > cents) cents = minimum;
  return { cents: wholeCents(cents), note: `${note}; the bill replaces it` };
}
