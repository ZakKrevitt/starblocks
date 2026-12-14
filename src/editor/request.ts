import { useEffect, useRef, useState } from 'react';

export const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, '0')).join('');
export const apiUrl = (apiBase: string, path: string) => (apiBase ? apiBase.replace(/\/+$/, '') : '') + path;
type Quote = { key: string; cents?: number; maxPriceCents?: number; error?: string; remainingRenders?: number; maxRenders?: number };
export function useQuote(options: object, enabled: boolean, apiBase = '') {
  const [retry, setRetry] = useState(0);
  const [price, setPrice] = useState<Quote>();
  const body = JSON.stringify(options);
  const key = retry + apiBase + body;
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    fetch(apiUrl(apiBase, '/quote'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal })
      .then(async (r) => {
        const remainingRaw = r.headers.get('X-Free-Renders-Remaining');
        const limitRaw = r.headers.get('X-Free-Renders-Limit');
        const q = await r.json();
        return {
          ...q,
          ...(remainingRaw !== null ? { remainingRenders: Number(remainingRaw) } : {}),
          ...(limitRaw !== null ? { maxRenders: Number(limitRaw) } : {}),
        };
      })
      .then((q) => {
        if (!ctrl.signal.aborted) setPrice({ ...q, key });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setPrice({ key, error: 'Could not reach the StarBlocks render server. Try again.' });
      });
    return () => ctrl.abort();
  }, [apiBase, body, key, enabled]);
  return { quote: price?.key === key && enabled ? price : undefined, refresh: () => setRetry((n) => n + 1) };
}

export type Picture = { url: string; blob: Blob; hash: string; width?: number; height?: number };
export type Result = { state: 'ready'; url: string; id: string; cents: number };
type Attempt = Result | { state: 'new' | 'uncertain' | 'accepted' | 'failed'; id: string };
type Action = 'video' | 'image';
type Phase = { kind: 'idle' } | { kind: 'running' | 'error'; action: Action; message: string };
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// One tab capability, and independent action keys for images and videos.
// Once a submission might have reached the server, first try read-only recovery.
export function useRequests(busy: (b: boolean) => void, apiBase = '') {
  const [token] = useState(secret);
  const [attempts] = useState(() => new Map<string, Attempt>());
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const locked = useRef(false);
  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    life.current = ctrl;
    return () => {
      ctrl.abort();
      for (const a of attempts.values()) if (a.state === 'ready') URL.revokeObjectURL(a.url);
    };
  }, [attempts]);
  async function run(action: Action, match: string, meta: object, clip: Blob, images: Picture[], refresh: () => void) {
    if (locked.current) return;
    const old = attempts.get(match);
    if (old?.state === 'ready') return old;
    if (old?.state === 'failed') return;
    const id = old?.id ?? secret();
    const headers = { Authorization: 'Bearer ' + token, 'Idempotency-Key': id };
    const image = action === 'image';
    const alive = life.current?.signal;
    locked.current = true;
    busy(true);
    setPhase({ kind: 'running', action, message: image ? 'Preparing the opening frame…' : 'Preparing the take…' });
    try {
      if (!old || old.state === 'new') {
        const uploads = images.length ? images.map((p) => p.blob.size) : undefined;
        const bytes = new TextEncoder().encode(JSON.stringify({ ...meta, uploads }));
        const body = uploads ? new Blob([...images.map((p) => p.blob), clip], { type: clip.type }) : clip;
        attempts.set(match, { id, state: 'uncertain' });
        const signal = alive ? AbortSignal.any([AbortSignal.timeout(75000), alive]) : AbortSignal.timeout(75000);
        const r = await fetch(apiUrl(apiBase, image ? '/reference' : '/render'), {
          method: 'POST',
          headers: { ...headers, 'X-Take': toBase64(bytes) },
          body,
          signal,
        });
        if (!r.ok) {
          if (r.status < 500) attempts.set(match, { id, state: 'new' });
          refresh();
          const data = await r.json().catch(() => null);
          throw Error(data?.error || 'The request could not be started.');
        }
        attempts.set(match, { id, state: 'accepted' });
      }
      setPhase({
        kind: 'running',
        action,
        message: image ? 'Nano Banana Pro is creating your reference. Keep this tab open.' : 'Rendering your video. Keep this tab open.',
      });
      let transient = 0;
      for (let i = 0; i < 440; i++) {
        if (i || !old || old.state === 'new') await wait(image ? 2000 : 3500, alive);
        let r: Response;
        try {
          const signal = alive ? AbortSignal.any([AbortSignal.timeout(60000), alive]) : AbortSignal.timeout(60000);
          r = await fetch(apiUrl(apiBase, '/result'), { method: 'POST', headers, signal });
        } catch (err) {
          if (alive?.aborted) throw err;
          if (++transient <= 3) {
            await wait(1500 * transient, alive);
            continue;
          }
          throw err;
        }
        if (r.status >= 500 && ++transient <= 3) {
          await wait(1500 * transient, alive);
          continue;
        }
        transient = 0;
        if (!r.ok) {
          if (r.status === 404 && old?.state === 'uncertain') {
            attempts.set(match, { id, state: 'new' });
            throw Error('No active request found. Try again with these settings to reuse its key.');
          }
          if (r.status === 404) attempts.set(match, { id, state: 'failed' });
          throw Error('Could not retrieve this request. No second request was sent.');
        }
        if (r.headers.get('content-type') === (image ? 'image/jpeg' : 'video/mp4')) {
          const result: Result = {
            state: 'ready',
            url: URL.createObjectURL(await r.blob()),
            id,
            cents: Number(r.headers.get('X-Reference-Cents')),
          };
          attempts.set(match, result);
          setPhase({ kind: 'idle' });
          refresh();
          return result;
        }
        const { state } = await r.json();
        if (state === 'failed' || state === 'uncertain') {
          attempts.set(match, { id, state: 'failed' });
          throw Error(
            state === 'uncertain'
              ? (image ? 'The image' : 'The video') +
                  ' could not be retrieved. This request may have used credits and will not be repeated.'
              : 'The provider could not finish this request.',
          );
        }
      }
      throw Error('The request window has closed.');
    } catch (e) {
      if (!alive?.aborted) {
        setPhase({
          kind: 'error',
          action,
          message:
            e instanceof Error && e.name === 'Error' ? e.message : 'Connection interrupted. Check this request again without a new charge.',
        });
      }
    } finally {
      locked.current = false;
      if (!alive?.aborted) busy(false);
    }
  }
  return {
    run,
    phase,
    attempts,
    reset() {
      if (!locked.current) setPhase({ kind: 'idle' });
    },
  };
}
