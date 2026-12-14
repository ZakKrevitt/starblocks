import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStarBlocksHandler, createStarBlocksServer } from '../src/backend/server';

const origin = 'http://localhost:3000';
const key = 'sk-or-v1-test-key';
const fakeMp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const fakeStoryboard = Buffer.concat(Array.from({ length: 12 }, () => fakeJpeg));

const happywanModel = {
  id: 'alibaba/happywan',
  name: 'Alibaba: HappyWan',
  supported_durations: [3, 5, 10],
  supported_resolutions: ['480p', '720p', '1080p'],
  supported_aspect_ratios: ['16:9', '9:16', '1:1'],
  generate_audio: true,
  pricing_skus: {
    duration_seconds_720p: '0.10',
    input_video_seconds_720p: '0.05',
    reference_images: '0.02',
  },
};

const takeHeader = (meta: object) => Buffer.from(JSON.stringify(meta)).toString('base64');
const hex64 = (ch: string) => ch.repeat(64);

function makeFetcher(opts?: {
  keyStatus?: number;
  limit?: number | null;
  limitRemaining?: number | null;
  submitBodies?: Record<string, unknown>[];
  failSubmitStatus?: number;
  onContentRedirect?: string;
}) {
  let jobCounter = 0;
  const authHeadersSeen: Array<{ url: string; auth: string | null }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    authHeadersSeen.push({ url, auth: headers.get('authorization') });

    if (url === 'https://openrouter.ai/api/v1/videos/models') {
      return new Response(JSON.stringify({ data: [happywanModel] }), { status: 200 });
    }
    if (url === 'https://openrouter.ai/api/v1/key') {
      if (opts?.keyStatus && opts.keyStatus !== 200) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: opts.keyStatus });
      }
      return new Response(
        JSON.stringify({
          data: {
            usage: 0,
            limit: opts?.limit === undefined ? null : opts.limit,
            limit_remaining: opts?.limitRemaining === undefined ? null : opts.limitRemaining,
          },
        }),
        { status: 200 },
      );
    }
    if (url === 'https://openrouter.ai/api/v1/videos' && init?.method === 'POST') {
      if (opts?.failSubmitStatus) {
        return new Response(JSON.stringify({ error: { message: 'Rejected' } }), { status: opts.failSubmitStatus });
      }
      if (opts?.submitBodies && typeof init.body === 'string') {
        opts.submitBodies.push(JSON.parse(init.body));
      }
      const id = 'job-' + ++jobCounter;
      return new Response(JSON.stringify({ id }), { status: 202 });
    }
    if (/^https:\/\/openrouter\.ai\/api\/v1\/videos\/job-\d+$/.test(url)) {
      return new Response(JSON.stringify({ status: 'completed', usage: { cost: 0.5 } }), { status: 200 });
    }
    if (/^https:\/\/openrouter\.ai\/api\/v1\/videos\/job-\d+\/content/.test(url)) {
      if (opts?.onContentRedirect) {
        return new Response(null, { status: 302, headers: { location: opts.onContentRedirect } });
      }
      return new Response(fakeMp4, { status: 200, headers: { 'content-type': 'video/mp4' } });
    }
    if (opts?.onContentRedirect && url === opts.onContentRedirect) {
      return new Response(fakeMp4, { status: 200, headers: { 'content-type': 'video/mp4' } });
    }
    throw Error('Unexpected fetch: ' + url);
  };
  return { fetcher, authHeadersSeen };
}

async function withServer(server: ReturnType<typeof createServer>, fn: (base: string) => Promise<void>) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Expected TCP address');
  try {
    await fn('http://127.0.0.1:' + addr.port);
  } finally {
    server.close();
  }
}

describe('StarBlocks open-source server and handler', () => {
  it('runs in 3D-only mode without an OpenRouter key and serves compressed HTML with SHA-256 CSP', async () => {
    const html = '<!doctype html><html><head></head><body><script>window.__ok=1;</script></body></html>'.repeat(20);
    const server = createStarBlocksServer({
      origin,
      page: Buffer.from(html),
    });
    await withServer(server, async (base) => {
      const home = await fetch(base + '/');
      expect(home.status).toBe(200);
      expect(home.headers.get('content-security-policy')).toContain("script-src 'sha256-");
      const quote = await fetch(base + '/quote', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'alibaba/happywan', seconds: 5, aspect: '16:9', resolution: '720p', audio: false }),
      });
      const data = await quote.json();
      expect(data.unavailable).toBe(true);
      expect(data.error).toContain('OPENROUTER_API_KEY');
    });
  });

  it('supports personal unlimited OpenRouter keys on localhost using inline base64 references and accepts 127.0.0.1 alias', async () => {
    const submitBodies: Record<string, unknown>[] = [];
    const { fetcher } = makeFetcher({ limit: null, limitRemaining: null, submitBodies });
    const server = createStarBlocksServer({
      openRouterApiKey: key,
      origin: 'http://localhost:3000',
      fetcher,
      processClip: async (_data, o) => (o.storyboard ? fakeStoryboard : fakeMp4),
    });
    await withServer(server, async (base) => {
      const options = { model: 'alibaba/happywan', seconds: 5, aspect: '16:9', resolution: '720p', audio: false, storyboard: true as const };
      const q = await fetch(base + '/quote', {
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:3000', 'content-type': 'application/json' },
        body: JSON.stringify(options),
      });
      const quoteData = await q.json();
      expect(quoteData.cents).toBe(56);

      const token = hex64('a');
      const action = hex64('b');
      const r = await fetch(base + '/render', {
        method: 'POST',
        headers: {
          origin: 'http://127.0.0.1:3000',
          authorization: 'Bearer ' + token,
          'idempotency-key': action,
          'content-type': 'video/mp4',
          'x-take': takeHeader({
            options,
            prompt: 'A robot walking in rain',
            motion: 'biped',
            shot: { direction: 'walks forward', pivot: 500 },
            cents: quoteData.cents,
          }),
        },
        body: fakeMp4,
      });
      expect(r.status).toBe(202);

      // Poll until the simulated render completes and verify inline base64 frames were sent (no public HTTPS URL required).
      let resultRes: Response | null = null;
      for (let i = 0; i < 40; i++) {
        await new Promise((res) => setTimeout(res, 150));
        const res = await fetch(base + '/result', {
          method: 'POST',
          headers: { origin: 'http://127.0.0.1:3000', authorization: 'Bearer ' + token, 'idempotency-key': action },
        });
        if (res.headers.get('content-type') === 'video/mp4') {
          resultRes = res;
          break;
        }
      }
      expect(resultRes).not.toBeNull();
      expect(submitBodies).toHaveLength(1);
      const refs = submitBodies[0].input_references as Array<{ image_url?: { url?: string } }>;
      expect(refs).toHaveLength(3);
      expect(refs.every((item) => item.image_url?.url?.startsWith('data:image/jpeg;base64,'))).toBe(true);

      // Another tab with the same idempotency key cannot access this tab's output.
      const stranger = await fetch(base + '/result', {
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:3000', authorization: 'Bearer ' + hex64('c'), 'idempotency-key': action },
      });
      expect(stranger.status).toBe(404);
    });
  }, 15000);

  it('mounts cleanly under basePath in an existing Node HTTP server and ignores unrelated routes', async () => {
    const { fetcher } = makeFetcher({ keyStatus: 401 });
    const handler = createStarBlocksHandler({
      openRouterApiKey: 'bad-key',
      origin,
      basePath: '/api/starblocks',
      fetcher,
    });
    const hostServer = createServer(async (req, res) => {
      if (await handler.handle(req, res)) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ host: true }));
    });
    hostServer.on('close', () => handler.close());

    await withServer(hostServer, async (base) => {
      // Unrelated route falls through to the host app.
      const hostRes = await fetch(base + '/health');
      expect(await hostRes.json()).toEqual({ host: true });

      // Mounted StarBlocks route handles /api/starblocks/quote and reports rejected key clearly.
      const quoteRes = await fetch(base + '/api/starblocks/quote', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'alibaba/happywan', seconds: 5, aspect: '16:9', resolution: '720p', audio: false }),
      });
      const body = await quoteRes.json();
      expect(body.unavailable).toBe(true);
      expect(body.error).toContain('rejected OPENROUTER_API_KEY');
    });
  });

  it('enforces optional per-user render caps, strips Authorization on cross-origin redirects, and persists jobs across restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'starblocks-oss-'));
    const ledgerFile = join(dir, 'limits.sqlite');
    const redirectTarget = 'https://cdn.example.org/rendered.mp4';
    const { fetcher, authHeadersSeen } = makeFetcher({ onContentRedirect: redirectTarget });
    const options = { model: 'alibaba/happywan', seconds: 5, aspect: '16:9', resolution: '720p', audio: false };
    const token = hex64('1');
    const action = hex64('2');

    try {
      const server1 = createStarBlocksServer({
        openRouterApiKey: key,
        origin,
        ledgerFile,
        maxUserRenders: 1,
        rateLimit: false,
        fetcher,
        processClip: async () => fakeMp4,
      });
      await withServer(server1, async (base) => {
        const q = await fetch(base + '/quote', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(options),
        });
        expect(q.headers.get('x-free-renders-remaining')).toBe('1');
        expect(q.headers.get('x-free-renders-limit')).toBe('1');
        const { cents } = await q.json();

        const r1 = await fetch(base + '/render', {
          method: 'POST',
          headers: {
            origin,
            authorization: 'Bearer ' + token,
            'idempotency-key': action,
            'content-type': 'video/mp4',
            'x-take': takeHeader({ options, prompt: 'First render', cents }),
          },
          body: fakeMp4,
        });
        expect(r1.status).toBe(202);
        const cookie = r1.headers.get('set-cookie')?.split(';')[0] ?? '';
        expect(cookie).toMatch(/^starblocks-quota=/);

        // Wait for completion so the cross-origin redirect executes.
        let done = false;
        for (let i = 0; i < 40; i++) {
          await new Promise((res) => setTimeout(res, 150));
          const res = await fetch(base + '/result', {
            method: 'POST',
            headers: { origin, authorization: 'Bearer ' + token, 'idempotency-key': action },
          });
          if (res.headers.get('content-type') === 'video/mp4') {
            done = true;
            break;
          }
        }
        expect(done).toBe(true);

        // Verify Authorization header was NOT sent to the cross-origin CDN redirect.
        const cdnHit = authHeadersSeen.find((entry) => entry.url === redirectTarget);
        expect(cdnHit).toBeDefined();
        expect(cdnHit?.auth).toBeNull();

        // Second render from the same visitor is blocked by maxUserRenders = 1.
        const q2 = await fetch(base + '/quote', {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(options),
        });
        expect(q2.headers.get('x-free-renders-remaining')).toBe('0');
        expect((await q2.json()).unavailable).toBe(true);
      });

      // Restart with the same SQLite file: completed video can still be recovered by the originating tab only.
      const server2 = createStarBlocksServer({
        openRouterApiKey: key,
        origin,
        ledgerFile,
        maxUserRenders: 1,
        rateLimit: false,
        fetcher,
        processClip: async () => fakeMp4,
      });
      await withServer(server2, async (base) => {
        const recovered = await fetch(base + '/result', {
          method: 'POST',
          headers: { origin, authorization: 'Bearer ' + token, 'idempotency-key': action },
        });
        expect(recovered.status).toBe(200);
        expect(recovered.headers.get('content-type')).toBe('video/mp4');
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});
