import { spawn } from 'node:child_process';
import { z } from 'zod';
import { buildOpenRouterImage } from '../openrouter/images';

export const pictureModel = 'google/gemini-3-pro-image';
export const maxImage = 2 * 1024 * 1024;
export const lengths = z.array(z.number().int().min(1).max(maxImage)).max(3);
const range = z.object({ min: z.number().nonnegative(), max: z.number().int().positive() });
const catalog = z.object({
  id: z.literal(pictureModel),
  endpoints: z
    .array(
      z.object({
        supported_parameters: z.object({
          resolution: z.object({ values: z.array(z.string()) }),
          aspect_ratio: z.object({ values: z.array(z.string()) }),
          input_references: range,
          n: range,
        }),
        pricing: z
          .array(
            z.object({
              billable: z.enum(['input_image', 'output_image']),
              unit: z.literal('token'),
              cost_usd: z.number().positive().finite(),
            }),
          )
          .length(2),
      }),
    )
    .min(1),
});

export async function imageCatalog(fetcher: typeof fetch) {
  const response = await fetcher('https://openrouter.ai/api/v1/images/models/' + pictureModel + '/endpoints', {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('Image listing unavailable');
  return catalog.parse(await response.json()).endpoints;
}

// This model bills by tokens. Reserve a conservative allowance for one 2K
// output and the bounded text + images at the most expensive listed endpoint.
// A hold is not a flat price. Reconcile it with usage.cost on completion.
export function imageQuote(endpoints: Awaited<ReturnType<typeof imageCatalog>>, aspect: string, uploads: number) {
  const count = 1 + uploads;
  let cents = 0;
  for (const { supported_parameters: p, pricing } of endpoints) {
    if (
      !p.resolution.values.includes('2K') ||
      !p.aspect_ratio.values.includes(aspect) ||
      p.input_references.max < count ||
      p.input_references.min > count ||
      p.n.min > 1 ||
      p.n.max < 1
    )
      return null;
    const input = pricing.find((r) => r.billable === 'input_image')?.cost_usd;
    const output = pricing.find((r) => r.billable === 'output_image')?.cost_usd;
    if (!input || !output) return null;
    cents = Math.max(cents, Math.ceil(100 * (input * (4096 + 2048 * count) + output * 3072)));
  }
  return cents > 0 && cents <= 40 ? { cents } : null;
}

export const inlineImage = (data: Buffer) => 'data:image/jpeg;base64,' + data.toString('base64');
export function artRequest(prompt: string, aspect: string, frame: Buffer, uploads: Buffer[]) {
  const instruction = [
    'Create a single finished cinematic keyframe. Image 1 is a rough 3D blocking sketch. Borrow its framing, subject placement and scale only. Completely redesign the placeholder shapes, surfaces, lighting and setting.',
    uploads.length
      ? 'Use the remaining images as the visual references for character identity, materials, palette and style. Combine them into one coherent shot.'
      : '',
    prompt,
    'Fill the frame. No labels, borders, text, watermarks or comparison panels.',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    ...buildOpenRouterImage(
      { id: pictureModel, name: 'Nano Banana Pro', maxReferences: 4, aspectRatios: [aspect] },
      instruction,
      aspect,
      [frame, ...uploads].map(inlineImage),
    ),
    n: 1,
    resolution: '2K',
  };
}

// Decode just one still with a specified decoder. Re-encode to remove EXIF,
// filenames, trailing data and profiles, even for non-browser clients.
export async function normalizeImage(bytes: Buffer, generated = false) {
  const png = generated && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (!png && bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') throw Error('Invalid image');
  if (bytes.length > (generated ? maxImage * 8 : maxImage)) throw Error('Image too large');
  const limit = generated ? 2688 : 1536;
  return new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-xerror',
        '-nostdin',
        '-protocol_whitelist',
        'pipe',
        '-threads',
        '1',
        '-max_pixels',
        '8500000',
        '-f',
        'image2pipe',
        '-c:v',
        png ? 'png' : 'mjpeg',
        '-i',
        'pipe:0',
        '-an',
        '-sn',
        '-dn',
        '-map',
        '0:v:0',
        '-map_metadata',
        '-1',
        '-frames:v',
        '1',
        '-vf',
        "scale='min(iw," + limit + ")':'min(ih," + limit + ")':force_original_aspect_ratio=decrease,setsar=1",
        '-pix_fmt',
        'yuvj420p',
        '-c:v',
        'mjpeg',
        '-threads',
        '1',
        '-q:v',
        '2',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { timeout: 12000, killSignal: 'SIGKILL', env: { PATH: process.env.PATH, NODE_ENV: 'production' }, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    proc.stdin.on('error', () => {});
    proc.stdout.on('data', (part: Buffer) => {
      size += part.length;
      if (size > maxImage * (generated ? 3 : 1)) proc.kill('SIGKILL');
      else chunks.push(part);
    });
    proc.once('error', reject);
    proc.once('close', (code) => {
      if (code !== 0 || !size) reject(Error('Invalid image'));
      else resolve(Buffer.concat(chunks));
    });
    proc.stdin.end(bytes);
  });
}
