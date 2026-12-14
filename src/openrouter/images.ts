import { z } from 'zod';
import { GateError, retryAfterMs } from './errors';
import { creditRefusal, downloadOpenRouter, inFlightBudget } from './client';

const API = 'https://openrouter.ai/api/v1/images';
export const OPENROUTER_MAX_REFERENCES = 16;

export type OpenRouterImageModel = {
  id: string;
  name: string;
  maxReferences: number;
  aspectRatios: string[];
  qualities?: string[];
};

const ratio = (a: string) => {
  const [w, h] = a.split(':').map(Number);
  return w > 0 && h > 0 ? w / h : null;
};

export function buildOpenRouterImage(
  model: OpenRouterImageModel,
  prompt: string,
  aspect: string,
  references: string[],
  quality?: string,
): Record<string, unknown> {
  const limit = Math.min(model.maxReferences, OPENROUTER_MAX_REFERENCES);
  if (references.length > limit) {
    throw new GateError(
      'INVALID_INPUT',
      `${model.name} takes up to ${limit} reference image${limit === 1 ? '' : 's'} and this request has ${references.length}.`,
    );
  }
  const body: Record<string, unknown> = { model: model.id, prompt };
  if (references.length) {
    body.input_references = references.map((url) => ({ type: 'image_url', image_url: { url } }));
  }
  const listed = model.aspectRatios.filter((a) => ratio(a) !== null);
  if (listed.length) {
    const want = ratio(aspect) ?? 9 / 16;
    body.aspect_ratio = listed.includes(aspect)
      ? aspect
      : [...listed].sort((a, b) => Math.abs(Math.log(ratio(a)! / want)) - Math.abs(Math.log(ratio(b)! / want)))[0];
  }
  if (quality && model.qualities?.includes(quality)) body.quality = quality;
  return body;
}

export type OpenRouterImageOutcome =
  | { state: 'COMPLETE'; image: Buffer; mediaType: string | null; billedCents: number | null; requestId: string | null }
  | { state: 'REFUSED'; code: string; error: string; retryAfterMs?: number | null }
  | { state: 'UNKNOWN'; error: string; billedCents: number | null; requestId: string | null };

const responseSchema = z.object({
  data: z
    .array(
      z.object({
        b64_json: z.string().nullish(),
        url: z.string().nullish(),
        media_type: z.string().nullish(),
      }),
    )
    .min(1),
});
const usageSchema = z.object({ usage: z.object({ cost: z.number().nullish() }).nullish() });

function billed(json: unknown) {
  const parsed = usageSchema.safeParse(json);
  const cost = parsed.success ? parsed.data.usage?.cost : null;
  return typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? Math.round(cost * 1e6) / 1e4 : null;
}

function reasonOf(text: string) {
  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const e = typeof body.error === 'string' ? body.error : body.error?.message;
    return String(e ?? body.message ?? text).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

function refusal(status: number, why: string) {
  if (status === 401) return { code: 'AUTH_REQUIRED', error: 'OpenRouter rejected the API key.' };
  if (status === 402) return { code: 'BUDGET_EXCEEDED', error: creditRefusal(why).message };
  if (status === 403) return { code: 'INVALID_INPUT', error: `OpenRouter refused the request (HTTP 403): ${why}` };
  if (status === 404) return { code: 'MODEL_UNAVAILABLE', error: `OpenRouter cannot run this image model on your key (HTTP 404): ${why}` };
  if (status === 400 || status === 422) return { code: 'INVALID_INPUT', error: `OpenRouter rejected the image settings: ${why}` };
  if (status === 502) return { code: 'TERMINAL_PROVIDER', error: `The image provider returned an error: ${why}` };
  return null;
}

const CHECK = 'Check openrouter.ai/activity before retrying.';

export async function generateOpenRouterImage(
  key: string,
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  timeoutMs = 180000,
): Promise<OpenRouterImageOutcome> {
  let response: Response;
  try {
    response = await fetcher(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { state: 'UNKNOWN', error: `OpenRouter did not answer. ${CHECK}`, billedCents: null, requestId: null };
  }
  const requestId = response.headers.get('x-generation-id');
  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    const waiting = response.status === 429 || (response.status === 402 && inFlightBudget(raw));
    const refused = waiting
      ? { code: 'RATE_LIMITED', error: 'OpenRouter is rate limiting this key. Try again in a moment.' }
      : refusal(response.status, reasonOf(raw));
    if (refused) {
      return {
        state: 'REFUSED',
        ...refused,
        ...(waiting ? { retryAfterMs: retryAfterMs(response.headers.get('retry-after')) } : {}),
      };
    }
    return {
      state: 'UNKNOWN',
      error: `OpenRouter answered HTTP ${response.status}. ${CHECK}`,
      billedCents: null,
      requestId,
    };
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { state: 'UNKNOWN', error: `OpenRouter answered with a body that is not JSON. ${CHECK}`, billedCents: null, requestId };
  }
  const billedCents = billed(json);
  const parsed = responseSchema.safeParse(json);
  const first = parsed.success ? parsed.data.data[0] : null;
  if (first?.b64_json) {
    const image = Buffer.from(first.b64_json.replace(/^data:[^,]*,/, ''), 'base64');
    if (image.length) return { state: 'COMPLETE', image, mediaType: first.media_type ?? null, billedCents, requestId };
  }
  if (first?.url) {
    try {
      const image = await downloadOpenRouter(key, first.url, fetcher);
      if (image.length) return { state: 'COMPLETE', image, mediaType: first.media_type ?? null, billedCents, requestId };
    } catch {
      return { state: 'UNKNOWN', error: `OpenRouter drew the picture but it could not be downloaded. ${CHECK}`, billedCents, requestId };
    }
  }
  return { state: 'UNKNOWN', error: `OpenRouter answered without a picture. ${CHECK}`, billedCents, requestId };
}
