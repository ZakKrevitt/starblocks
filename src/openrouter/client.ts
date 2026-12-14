import { isIP } from 'node:net';
import { z } from 'zod';
import { classifyHttp, GateError, RateLimitedError, retryAfterMs } from './errors';
import { openRouterModelSchema as modelSchema } from './video';

export { buildOpenRouterInput, priceOpenRouter, type OpenRouterModel } from './video';

const API = 'https://openrouter.ai/api/v1/';

export type OpenRouterSubmission = {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
};

export type OpenRouterPoll =
  | { state: 'RUNNING'; phase: 'queued' | 'running' }
  | { state: 'COMPLETE'; videoUrl: string; billedCents?: number; expiresAt?: string }
  | { state: 'FAILED'; error: string; billedCents?: number; expired?: boolean };

/** OpenRouter in-flight budget limit is a transient wait, not an account credit exhaustion. */
export function inFlightBudget(body: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  const find = (v: unknown, depth: number): boolean => {
    if (!v || typeof v !== 'object' || depth > 4) return false;
    const o = v as Record<string, unknown>;
    if (o.limit_source === 'openrouter_in_flight_budget') return true;
    return Object.values(o).some((x) => find(x, depth + 1));
  };
  return find(parsed, 0);
}

/** Public catalog of OpenRouter video models (no key required). */
export async function openRouterVideoModels(fetcher: typeof fetch = fetch) {
  let response: Response;
  try {
    response = await fetcher(`${API}videos/models`, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  } catch {
    throw new GateError('RETRYABLE_NETWORK', 'OpenRouter is unreachable. Try again in a moment.');
  }
  if (!response.ok) throw classifyHttp(response.status);
  const body = z.object({ data: z.array(z.unknown()) }).parse(await response.json());
  return body.data.flatMap((m) => {
    const parsed = modelSchema.safeParse(m);
    return parsed.success ? [parsed.data] : [];
  });
}

async function call(key: string, url: string, init: RequestInit, fetcher: typeof fetch, timeoutMs = 60000) {
  return fetcher(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function detailOf(text: string) {
  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const e = typeof body.error === 'string' ? body.error : body.error?.message;
    return String(e ?? body.message ?? text).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

async function detail(response: Response) {
  return detailOf(await response.text().catch(() => ''));
}

export function creditRefusal(reason: string) {
  const why = reason.trim().replace(/[.\s]+$/, '');
  return new GateError(
    'BUDGET_EXCEEDED',
    `OpenRouter refused this for credit${why ? `: ${why}` : ''}. Check your balance at openrouter.ai/credits and key limit at openrouter.ai/settings/keys. Nothing was charged.`,
  );
}

/** Submission error codes that confirm OpenRouter did not start a job or bill anything. */
export const OPENROUTER_NOT_STARTED = [
  'AUTH_REQUIRED',
  'BUDGET_EXCEEDED',
  'INVALID_INPUT',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
  'TERMINAL_PROVIDER',
];

function openRouterUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw, API);
  } catch {
    throw new GateError('UNSAFE_MEDIA_URL', 'OpenRouter returned an unexpected URL');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'openrouter.ai' || url.port) {
    throw new GateError('UNSAFE_MEDIA_URL', 'OpenRouter returned an unexpected URL');
  }
  return url;
}

export async function submitOpenRouter(
  key: string,
  _endpoint: string,
  input: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<OpenRouterSubmission> {
  let response: Response;
  try {
    response = await call(key, `${API}videos`, { method: 'POST', body: JSON.stringify(input) }, fetcher);
  } catch {
    throw new GateError('UNKNOWN_SUBMISSION', 'OpenRouter did not answer. Check its activity page before retrying.');
  }
  if (response.status === 401) throw new GateError('AUTH_REQUIRED', 'OpenRouter rejected the API key.');
  if (response.status === 402) {
    const raw = await response.text().catch(() => '');
    if (inFlightBudget(raw)) {
      throw new RateLimitedError(
        'OpenRouter is holding new jobs until running ones finish.',
        retryAfterMs(response.headers.get('retry-after')),
      );
    }
    throw creditRefusal(detailOf(raw));
  }
  if (response.status === 400 || response.status === 422) {
    const why = await detail(response);
    throw new GateError('INVALID_INPUT', `OpenRouter rejected the shot settings: ${why}`);
  }
  if (response.status === 404) {
    throw new GateError(
      'MODEL_UNAVAILABLE',
      `OpenRouter cannot run ${String(input.model ?? 'this model')} on this key (HTTP 404: ${(await detail(response)) || 'no endpoints'}). Nothing was charged.`,
    );
  }
  if (response.status === 429) {
    throw new RateLimitedError('OpenRouter is rate limiting this key.', retryAfterMs(response.headers.get('retry-after')));
  }
  if (!response.ok) throw classifyHttp(response.status, true);
  const body = z
    .object({ id: z.string().regex(/^[\w-]{4,128}$/), polling_url: z.string().nullish() })
    .parse(await response.json());
  const own = `${API}videos/${body.id}`;
  let statusUrl = own;
  try {
    if (body.polling_url) statusUrl = openRouterUrl(body.polling_url).toString();
  } catch {
    statusUrl = own;
  }
  return { requestId: body.id, statusUrl, responseUrl: statusUrl };
}

const pollSchema = z.object({
  status: z.string(),
  status_detail: z.string().nullish(),
  urls: z.array(z.string()).nullish(),
  unsigned_urls: z.array(z.string()).nullish(),
  expires_at: z.union([z.string(), z.number()]).nullish(),
  error: z.union([z.string(), z.object({ message: z.string().nullish() })]).nullish(),
  usage: z.object({ cost: z.number().nullish() }).nullish(),
});
const ENDED = ['failed', 'error', 'cancelled', 'canceled', 'expired'];

export async function pollOpenRouter(
  key: string,
  statusUrl: string,
  _responseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<OpenRouterPoll> {
  const response = await call(key, openRouterUrl(statusUrl).toString(), {}, fetcher);
  if (response.status === 401) throw new GateError('AUTH_REQUIRED', 'OpenRouter rejected the API key.');
  if (!response.ok) throw classifyHttp(response.status);
  const body = pollSchema.parse(await response.json());
  const status = body.status.toLowerCase();
  const cost = body.usage?.cost;
  const billedCents = typeof cost === 'number' && cost >= 0 ? Math.round(cost * 10000) / 100 : undefined;
  if (status === 'completed' || status === 'succeeded') {
    const videoUrl = body.unsigned_urls?.[0] ?? body.urls?.[0] ?? `${statusUrl.replace(/\/$/, '')}/content?index=0`;
    const expires =
      body.expires_at == null
        ? NaN
        : new Date(typeof body.expires_at === 'number' ? body.expires_at * 1000 : body.expires_at).getTime();
    return {
      state: 'COMPLETE',
      videoUrl,
      billedCents,
      ...(Number.isFinite(expires) ? { expiresAt: new Date(expires).toISOString() } : {}),
    };
  }
  if (ENDED.includes(status)) {
    const message = (typeof body.error === 'string' ? body.error : body.error?.message) || body.status_detail;
    return {
      state: 'FAILED',
      error: `OpenRouter: ${message || status}`.slice(0, 400),
      ...(billedCents !== undefined ? { billedCents } : {}),
      ...(status === 'expired' ? { expired: true } : {}),
    };
  }
  return { state: 'RUNNING', phase: status === 'pending' || status === 'queued' ? 'queued' : 'running' };
}

function isSafeDownloadHost(url: URL) {
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  if (isIP(host) || /(^|\.)(localhost|local|internal)$/.test(host)) return false;
  return true;
}

/** Downloads a finished asset safely (strips Authorization on cross-origin redirects). */
export async function downloadOpenRouter(key: string, raw: string, fetcher: typeof fetch = fetch) {
  let current = new URL(raw);
  if (!isSafeDownloadHost(current)) {
    throw new GateError('UNSAFE_MEDIA_URL', 'OpenRouter returned an unsupported media URL');
  }
  let response: Response | undefined;
  for (let hop = 0; hop < 4; hop++) {
    response = await fetcher(current.toString(), {
      headers: current.hostname === 'openrouter.ai' ? { Authorization: `Bearer ${key}` } : {},
      redirect: 'manual',
      signal: AbortSignal.timeout(180000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || hop === 3) throw new GateError('UNSAFE_MEDIA_URL', 'OpenRouter returned too many redirects');
      current = new URL(location, current);
      if (!isSafeDownloadHost(current)) {
        throw new GateError('UNSAFE_MEDIA_URL', 'OpenRouter redirected to an unsupported media URL');
      }
      continue;
    }
    break;
  }
  if (!response || !response.ok) {
    throw new GateError('MEDIA_DOWNLOAD_FAILED', 'Could not download the OpenRouter output');
  }
  const limit = 200 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) {
    throw new GateError('MEDIA_TOO_LARGE', 'Provider output exceeds 200 MB');
  }
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > limit) throw new GateError('MEDIA_TOO_LARGE', 'Provider output exceeds 200 MB');
  return body;
}
