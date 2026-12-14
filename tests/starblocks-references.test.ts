import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createStarBlocksServer } from '../src/backend/server';
import { imageCatalog, imageQuote, normalizeImage, pictureModel } from '../src/backend/references';

const origin = 'https://starblocks.example.org';
const listing = {
  id: pictureModel,
  endpoints: [
    {
      supported_parameters: {
        resolution: { values: ['2K'] },
        aspect_ratio: { values: ['16:9'] },
        n: { min: 1, max: 1 },
        input_references: { min: 0, max: 14 },
      },
      pricing: [
        { billable: 'input_image', unit: 'token', cost_usd: 0.000002 },
        { billable: 'output_image', unit: 'token', cost_usd: 0.00012 },
      ],
    },
  ],
};
const videoModel = {
  id: 'alibaba/happywan',
  name: 'HappyWan',
  supported_resolutions: ['720p'],
  supported_aspect_ratios: ['16:9'],
  supported_durations: [5],
  pricing_skus: { duration_seconds_720p: '0.1', input_video_seconds_720p: '0.06', reference_images: '0.01' },
};
const imageOptions = { kind: 'image', seconds: 5, aspect: '16:9' };
const movieOptions = { model: videoModel.id, seconds: 5, aspect: '16:9', resolution: '720p', audio: false, images: 1 };
const take = Buffer.from('0000ftypclip');
const frames = Buffer.concat(Array.from({ length: 30 }, (_, i) => Buffer.from([255, 216, i, 255, 217])));
const jpg = () =>
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:size=64x64',
    '-frames:v',
    '1',
    '-c:v',
    'mjpeg',
    '-f',
    'image2pipe',
    'pipe:1',
  ]);
const prompt = 'Watercolor';
type Payload = { model: string; resolution: string; prompt: string; input_references: { type: string; image_url?: { url: string } }[] };
async function demo(image: () => Response, used = 0) {
  let time = 0;
  const paid: Payload[] = [];
  const keys: string[] = [];
  const server = createStarBlocksServer({
    openRouterApiKey: 'fake-dedicated',
    ledgerFile: ':memory:',
    totalBudgetCents: 10_000,
    page: Buffer.from('test'),
    origin,
    now: () => time,
    processClip: async (_, options) => (options.storyboard ? frames : take),
    fetcher: async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/endpoints')) return Response.json(listing);
      if (path.endsWith('/models')) return Response.json({ data: [videoModel] });
      if (path.endsWith('/key'))
        return Response.json({ data: { limit: 100, limit_remaining: Math.max(0, 100 - used), usage: used } });
      if (init?.method !== 'POST') throw Error('Unexpected read');
      keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '');
      paid.push(JSON.parse(String(init.body)));
      if (path.endsWith('/images')) return image();
      return Response.json({ error: { message: 'mock refusal' } }, { status: 400 });
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error();
  const base = 'http://127.0.0.1:' + addr.port;
  const send = (path: string, letter: string, meta: object = {}, data: Buffer = take, tab = 'a') =>
    fetch(base + path, {
      method: 'POST',
      headers: {
        origin,
        Authorization: 'Bearer ' + tab.repeat(64),
        'Idempotency-Key': letter.repeat(64),
        'Content-Type': 'video/mp4',
        'X-Take': Buffer.from(JSON.stringify(meta)).toString('base64'),
      },
      body: new Uint8Array(data),
    });
  const result = (id: string) => send('/result', id);
  const quote = async (options: object) => (await send('/quote', 'f', {}, Buffer.from(JSON.stringify(options)))).json();
  return {
    paid,
    keys,
    send,
    quote,
    result,
    expire: () => {
      time = 31 * 60_000;
    },
    close: () => server.close(),
  };
}
describe('StarBlocks reference images', () => {
  it('reserves live token prices only for supported 2K output and reference counts', async () => {
    const data = await imageCatalog(async () => Response.json(listing));
    expect(imageQuote(data, '16:9', 0)).toEqual({ cents: 39 });
    expect(imageQuote(data, '16:9', 3)).toEqual({ cents: 40 });
    expect(imageQuote(data, '1:1', 0)).toBeNull();
    data[0].supported_parameters.input_references.max = 1;
    expect(imageQuote(data, '16:9', 1)).toBeNull();
    data[0].pricing[1].cost_usd = 1;
    expect(imageQuote(data, '16:9', 0)).toBeNull();
    await expect(imageCatalog(async () => Response.json({ id: pictureModel, endpoints: [] }))).rejects.toThrow();
  });
  it('bounds the upload, rejects non-images and strips trailing data', async () => {
    await expect(normalizeImage(Buffer.from('https://example.org'))).rejects.toThrow();
    await expect(normalizeImage(Buffer.from([255, 216, 255, 0]))).rejects.toThrow();
    const data = await normalizeImage(Buffer.concat([jpg(), Buffer.from('private text')]));
    expect(data.includes('private text')).toBe(false);
    expect(data[0]).toEqual(255);
  });
  it('locks a still to a tab and take, and puts it first in Cinematic, before the three ordered stills', async () => {
    const image = jpg();
    const api = await demo(() => Response.json({ data: [{ b64_json: image.toString('base64') }], usage: { cost: 0.141 } }));
    const meta = { options: imageOptions, prompt, cents: 39 };
    try {
      expect(await api.quote(imageOptions)).toMatchObject({ cents: 39 });
      expect((await api.send('/reference', 'b', { ...meta, cents: 2 })).status).toBe(409);
      expect((await api.send('/reference', 'b', { ...meta, urls: ['https://example.org'] })).status).toBe(400);
      expect(api.paid).toHaveLength(0);
      const submit = () => api.send('/reference', 'b', meta);
      const replies = await Promise.all([submit(), submit()]);
      expect(replies.every((r) => r.ok)).toBe(true);
      expect(api.paid).toHaveLength(1);
      expect(api.keys[0]).toMatch(/^[a-f0-9]{64}$/);
      expect(api.paid[0]).toMatchObject({ model: pictureModel, resolution: '2K', n: 1 });
      expect(api.paid[0].input_references[0].image_url?.url).toBe('data:image/jpeg;base64,' + frames.subarray(0, 5).toString('base64'));
      await expect.poll(async () => (await api.result('b')).headers.get('content-type'), { timeout: 4000 }).toBe('image/jpeg');
      const still = await api.result('b');
      expect(still.headers.get('x-reference-cents')).toBe('15');
      expect(still.headers.get('cache-control')).toContain('no-store');
      expect((await api.send('/result', 'b', {}, take, 'c')).status).toBe(404);
      expect((await api.send('/reference', 'd', meta)).status).toBe(409);
      const options = { ...movieOptions, storyboard: true };
      const video = {
        options,
        generated: 'b'.repeat(64),
        motion: 'robot',
        prompt,
        shot: { direction: 'Walk to camera.', pivot: 500 },
        cents: 54,
      };
      expect(await api.quote(options)).toMatchObject({ cents: 54 });
      expect((await api.send('/render', 'd', video, take, 'c')).status).toBe(410);
      expect((await api.send('/render', 'd', video, Buffer.from('different take'))).status).toBe(410);
      expect((await api.send('/render', 'd', { ...video, cents: 300 })).status).toBe(422);
      expect((await api.send('/render', 'd', video)).status).toBe(202);
      const movie = api.paid[1];
      expect(movie.input_references).toHaveLength(4);
      expect(movie.input_references[0].image_url?.url).toBe(
        'data:image/jpeg;base64,' + Buffer.from(await still.arrayBuffer()).toString('base64'),
      );
      expect(movie.input_references[1].image_url?.url).toContain(origin + '/ref/');
      expect(movie.prompt).toContain('Images 2, 3 and 4');
      api.expire();
      expect((await api.result('b')).status).toBe(404);
      expect((await submit()).status).toBe(409);
      expect(api.paid).toHaveLength(2);
    } finally {
      api.close();
    }
  });
  it('preserves a locked angle for both guides and retries without conflicting scale instructions', async () => {
    const api = await demo(() => Response.json({}));
    try {
      const img = jpg();
      const bytes = Buffer.concat([img, take]);
      for (const cinema of [true, false]) {
        const options = { ...movieOptions, storyboard: cinema || undefined };
        const { cents } = await api.quote(options);
        const meta = {
          options, cents, prompt, motion: 'robot', fixed: true, uploads: [img.length],
          shot: cinema ? { direction: 'Hold the camera still.', pivot: 500 } : undefined,
        };
        const id = cinema ? 'd' : 'e';
        expect((await api.send('/render', id, { ...meta, fixed: 'invalid' }, bytes)).status).toBe(400);
        expect((await api.send('/render', id, meta, bytes)).status).toBe(202);
        await api.send('/render', id, meta, bytes);
        expect(api.paid.at(-1)?.prompt).toContain('camera completely stationary');
        expect(api.paid.at(-1)?.prompt).not.toContain('grow in frame');
      }
      expect(api.paid).toHaveLength(2);
    } finally {
      api.close();
    }
  });

  it('accepts multiple uploads in Full guide or as inspiration without publishing them', async () => {
    const img = jpg();
    const bytes = Buffer.concat([img, img, take]);
    const options = { ...movieOptions, images: 2 };
    const meta = { options, prompt, cents: 82, uploads: [img.length, img.length] };
    const api = await demo(() => Response.json({ error: 'failed' }, { status: 503 }));
    try {
      expect(await api.quote(options)).toMatchObject({ cents: 82 });
      expect((await api.send('/render', 'c', meta, take)).status).toBe(400);
      expect((await api.send('/render', 'c', { ...meta, uploads: [1, 1, 1, 1] }, bytes)).status).toBe(400);
      expect((await api.send('/render', 'c', { ...meta, uploads: [2, 2] }, take)).status).toBe(400);
      expect((await api.send('/render', 'c', meta, bytes)).status).toBe(202);
      expect(api.paid[0].input_references.map((r) => r.type)).toEqual(['video_url', 'image_url', 'image_url']);
      expect(api.paid[0].input_references[1].image_url?.url).toMatch(/^data:image\/jpeg/);
      const art = { ...meta, options: { ...imageOptions, images: 2 }, cents: 39 };
      expect((await api.send('/reference', 'd', art, bytes)).status).toBe(202);
      expect(api.paid[1].input_references).toHaveLength(3);
      expect((await (await api.result('d')).json()).state).toBe('uncertain');
      expect((await api.send('/reference', 'd', art, bytes)).status).toBe(200);
      expect(api.paid).toHaveLength(2);
    } finally {
      api.close();
    }
  });
  it('checks the same $100 total headroom on image quotes and actual submissions without a daily cap', async () => {
    // Spending over $20 in a single day is permitted while within the $100 total cap.
    const open = await demo(() => Response.json({}), 25);
    try {
      expect(await open.quote(imageOptions)).toMatchObject({ cents: 39 });
    } finally {
      open.close();
    }
    const api = await demo(() => Response.json({}), 99.85);
    try {
      expect((await api.quote(imageOptions)).unavailable).toBe(true);
      expect((await api.send('/reference', 'b', { options: imageOptions, cents: 39, prompt })).status).toBe(429);
      expect(api.paid).toHaveLength(0);
    } finally {
      api.close();
    }
  });
});
