import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { buildOpenRouterInput, priceOpenRouter, type OpenRouterModel } from '../openrouter/video';
import { generateOpenRouterImage } from '../openrouter/images';
import { guideCents, guideRequest } from '../openrouter/guide';
import { GateError } from '../openrouter/errors';
import { OPENROUTER_NOT_STARTED, openRouterVideoModels, pollOpenRouter, submitOpenRouter } from '../openrouter/client';
import { artRequest, imageCatalog, imageQuote, inlineImage, lengths, normalizeImage } from './references';
import { directCinema, directMotion, directReference, motionStyles } from '../editor/motion';

const MAX_TAKE = 18 * 1024 * 1024;
const MAX_VIDEO_RESULT = 40 * 1024 * 1024;
const MAX_RESULT_CACHE_BYTES = 192 * 1024 * 1024;
const MAX_TAKE_HEADER = 12 * 1024;
const MAX_ACTIVE_PER_KIND = 12;
const MAX_UPLOADS_GLOBAL = 8;
const MAX_UPLOADS_PER_IP = 2;
const MAX_FFMPEG_CONCURRENT = 2;
const MAX_FFMPEG_QUEUE = 6;
const DEFAULT_MAX_PRICE_CENTS = 300;
const QUOTA_COOKIE_AGE = 365 * 86400;
const JOB_LIFETIME_MS = 30 * 60_000;

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const storageKey = (token: string, action: string) => digest(token + ':' + action);
const inlineVideo = (data: Buffer) => 'data:video/mp4;base64,' + data.toString('base64');

const settings = z
  .object({
    model: z.enum(['alibaba/happywan', 'alibaba/happywan-prime']),
    seconds: z.number().int().min(2).max(15),
    aspect: z.enum(['16:9', '9:16', '1:1']),
    resolution: z.enum(['480p', '720p', '1080p']),
    audio: z.boolean(),
    storyboard: z.literal(true).optional(),
    images: z.number().int().min(1).max(3).optional(),
  })
  .strict();
type Options = z.infer<typeof settings>;
const artSettings = settings
  .pick({ aspect: true, seconds: true, images: true })
  .extend({ kind: z.literal('image') })
  .strict();

type JobKind = 'image' | 'video';
type JobState = 'preparing' | 'waiting' | 'failed' | 'complete' | 'uncertain';

type Job = {
  id: string;
  kind: JobKind;
  state: JobState;
  until: number;
  touched: number;
  take?: string;
  cents?: number;
  requestId?: string;
  statusUrl?: string;
  responseUrl?: string;
  refs?: Set<string>;
  result?: Buffer;
  refetching?: Promise<Buffer | null>;
};

type PersistedJob = {
  id: string;
  kind: JobKind;
  state: JobState;
  request_id: string | null;
  status_url: string | null;
  response_url: string | null;
  until: number;
  take: string | null;
  cents: number | null;
};

type Encoded = { raw: Buffer; gzip?: Buffer; br?: Buffer };

export type StarBlocksServerConfig = {
  /** OpenRouter API key. Leave blank to run StarBlocks in 3D-only mode without AI rendering. */
  openRouterApiKey?: string;
  /** Primary browser origin allowed to call POST routes (for example "http://localhost:3000" or "https://starblocks.example.com"). */
  origin: string;
  /** Optional extra allowed browser origins. Loopback aliases (localhost <-> 127.0.0.1) are added automatically for local dev. */
  allowedOrigins?: string[];
  /**
   * Optional public HTTPS origin where OpenRouter can fetch temporary reference files (/ref/<hash>).
   * When omitted (such as on localhost), StarBlocks inlines storyboard stills and guide clips as base64 data URLs automatically.
   */
  publicOrigin?: string;
  /** SQLite ledger path for crash-safe job recovery, spend tracking, and optional per-user quotas. Defaults to ":memory:". */
  ledgerFile?: string;
  /** Optional built single-page HTML buffer served on GET /. Omit when mounting createStarBlocksHandler as an API-only backend. */
  page?: Buffer;
  /** Optional API mount prefix (for example "/api/starblocks") stripped automatically by createStarBlocksHandler. */
  basePath?: string;
  /** Trust the rightmost X-Forwarded-For entry (enable only behind a trusted reverse proxy). Defaults to false. */
  trustProxy?: boolean;
  /** Enable per-IP token-bucket rate limiting. Defaults to true. */
  rateLimit?: boolean;
  /** Optional cumulative spend cap in cents across this ledger (for example 10000 for $100). Defaults to Infinity. */
  totalBudgetCents?: number;
  /** Maximum estimated cost for one render (plus optional generated reference) in cents. Defaults to 300 ($3.00). */
  maxPriceCents?: number;
  /** Optional per-visitor video render cap (for example 5 for public self-hosted demos). Defaults to Infinity. */
  maxUserRenders?: number;
  /** Maximum in-memory cache for completed result buffers in bytes. Defaults to 192 MiB. */
  maxResultCacheBytes?: number;
  /** Custom fetch implementation (useful for tests or custom proxies). */
  fetcher?: typeof fetch;
  /** Custom clip normalizer (useful for tests). */
  processClip?: typeof normalizeClip;
  /** Custom clock (useful for tests). */
  now?: () => number;
};

export type StarBlocksHandler = {
  /** Handle an incoming HTTP request. Resolves to true when handled, or false when outside basePath. */
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  /** Stop background sweep timers, abort pending polls, and close the SQLite ledger. */
  close: () => void;
};

class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private readonly capacity: number,
    private readonly refillMs: number,
    private readonly maxKeys = 4096,
  ) {}
  take(key: string, now: number) {
    const existing = this.buckets.get(key);
    let tokens = this.capacity;
    let at = now;
    if (existing) {
      this.buckets.delete(key);
      const elapsed = Math.max(0, now - existing.at);
      const added = Math.floor(elapsed / this.refillMs);
      tokens = Math.min(this.capacity, existing.tokens + added);
      at = added > 0 ? existing.at + added * this.refillMs : existing.at;
    }
    if (tokens < 1) {
      this.buckets.set(key, { tokens: 0, at });
      return false;
    }
    this.buckets.set(key, { tokens: tokens - 1, at });
    if (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    return true;
  }
}

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(
    private readonly limit: number,
    private readonly maxQueue: number,
  ) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      if (this.queue.length >= this.maxQueue) throw new GateError('BUSY', 'The render server is busy. Try again in a moment.');
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

function clientIp(req: IncomingMessage, trustProxy: boolean) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff.join(',') : (xff ?? '');
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      if (isIP(parts[i])) return parts[i];
    }
  }
  const remote = req.socket.remoteAddress ?? 'unknown';
  return isIP(remote) ? remote : 'unknown';
}

function compressAsset(raw: Buffer): Encoded {
  if (raw.length < 512) return { raw };
  return {
    raw,
    gzip: gzipSync(raw, { level: 6 }),
    br: brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } }),
  };
}

function sendHtml(req: IncomingMessage, res: ServerResponse, status: number, asset: Encoded) {
  const ae = String(req.headers['accept-encoding'] ?? '');
  res.setHeader('Vary', 'Accept-Encoding');
  let payload = asset.raw;
  let encoding: string | undefined;
  if (asset.br && /\bbr\b/i.test(ae)) {
    payload = asset.br;
    encoding = 'br';
  } else if (asset.gzip && /\bgzip\b/i.test(ae)) {
    payload = asset.gzip;
    encoding = 'gzip';
  }
  const headers: Record<string, string | number> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': payload.length,
  };
  if (encoding) headers['Content-Encoding'] = encoding;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : payload);
}

function safeMediaUrl(raw: string, base: string) {
  const url = new URL(raw, base);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    isIP(url.hostname) ||
    /(^|\.)(localhost|local|internal)$/i.test(url.hostname)
  ) {
    throw Error('Unsafe media URL');
  }
  return url;
}

function buildAllowedOrigins(origin: string, extra?: string[]) {
  const set = new Set<string>();
  const add = (value: string) => {
    const trimmed = value.trim().replace(/\/+$/, '');
    if (!trimmed) return;
    set.add(trimmed);
    const localMatch = trimmed.match(/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i);
    if (localMatch) {
      const altHost = localMatch[1].toLowerCase() === 'localhost' ? '127.0.0.1' : 'localhost';
      set.add('http://' + altHost + (localMatch[2] ?? ''));
    }
  };
  add(origin);
  for (const item of extra ?? []) add(item);
  return set;
}

/**
 * SQLite-backed ledger for idempotent reservations, crash-safe job recovery,
 * optional cumulative spend caps, and optional per-visitor render quotas.
 */
export class Spend {
  db: DatabaseSync;
  private closed = false;
  readonly quotaKey: Buffer;
  private readonly cookieName: string;
  private readonly secureCookie: boolean;
  private readonly totalBudgetCents: number;
  private readonly maxPriceCents: number;

  constructor(
    file: string,
    opts?: { secureCookie?: boolean; totalBudgetCents?: number; maxPriceCents?: number },
  ) {
    this.secureCookie = opts?.secureCookie ?? true;
    this.cookieName = this.secureCookie ? '__Host-starblocks-quota' : 'starblocks-quota';
    this.totalBudgetCents = opts?.totalBudgetCents ?? Infinity;
    this.maxPriceCents = opts?.maxPriceCents ?? DEFAULT_MAX_PRICE_CENTS;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA busy_timeout=4000;');
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS spend (id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE, day TEXT, cents INTEGER); ' +
        'CREATE TABLE IF NOT EXISTS settled (id TEXT PRIMARY KEY); ' +
        'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL); ' +
        'CREATE TABLE IF NOT EXISTS user_renders (' +
        'id TEXT PRIMARY KEY, visitor TEXT NOT NULL, ip_hash TEXT NOT NULL, refunded INTEGER NOT NULL DEFAULT 0); ' +
        'CREATE INDEX IF NOT EXISTS idx_user_renders_visitor ON user_renders(visitor) WHERE refunded=0; ' +
        'CREATE INDEX IF NOT EXISTS idx_user_renders_ip ON user_renders(ip_hash) WHERE refunded=0; ' +
        'CREATE TABLE IF NOT EXISTS jobs (' +
        'id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, ' +
        'request_id TEXT, status_url TEXT, response_url TEXT, ' +
        'until INTEGER NOT NULL, take TEXT, cents INTEGER);',
    );
    const saved = this.db.prepare('SELECT v FROM meta WHERE k=?').get('quota_key') as { v?: string } | undefined;
    if (saved?.v && /^[a-f0-9]{64}$/.test(saved.v)) {
      this.quotaKey = Buffer.from(saved.v, 'hex');
    } else {
      const fresh = randomBytes(32);
      this.db.prepare('INSERT OR IGNORE INTO meta (k,v) VALUES (?,?)').run('quota_key', fresh.toString('hex'));
      const stored = (this.db.prepare('SELECT v FROM meta WHERE k=?').get('quota_key') as { v: string }).v;
      this.quotaKey = Buffer.from(stored, 'hex');
    }
  }
  signVisitor(visitorId: string) {
    return createHmac('sha256', this.quotaKey).update('visitor:' + visitorId).digest('hex');
  }
  hashIp(ip: string) {
    if (!ip || ip === 'unknown') return '';
    return createHmac('sha256', this.quotaKey).update('ip:' + ip).digest('hex');
  }
  readVisitorCookie(cookies: string | undefined) {
    const raw = cookies
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(this.cookieName + '='))
      ?.slice(this.cookieName.length + 1);
    const match = raw?.match(/^([a-f0-9]{32})\.([a-f0-9]{64})$/);
    if (!match) return null;
    const expected = this.signVisitor(match[1]);
    if (!timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected))) return null;
    return match[1];
  }
  formatVisitorCookie(visitorId: string) {
    return (
      this.cookieName +
      '=' +
      visitorId +
      '.' +
      this.signVisitor(visitorId) +
      '; Path=/; HttpOnly;' +
      (this.secureCookie ? ' Secure;' : '') +
      ' SameSite=Lax; Max-Age=' +
      QUOTA_COOKIE_AGE
    );
  }
  userRendersUsed(visitorHash: string | null, ipHash: string) {
    if (this.closed) return 0;
    const byVisitor = visitorHash
      ? Number(
          (this.db.prepare('SELECT COUNT(*) AS n FROM user_renders WHERE visitor=? AND refunded=0').get(visitorHash) as
            | { n?: number }
            | undefined)?.n ?? 0,
        )
      : 0;
    const byIp = ipHash
      ? Number(
          (this.db.prepare('SELECT COUNT(*) AS n FROM user_renders WHERE ip_hash=? AND refunded=0').get(ipHash) as
            | { n?: number }
            | undefined)?.n ?? 0,
        )
      : 0;
    return Math.max(byVisitor, byIp);
  }
  refundUserRender(id: string) {
    if (this.closed) return;
    this.db.prepare('UPDATE user_renders SET refunded=1 WHERE id=?').run(id);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
  settle(id: string, cents?: number) {
    if (this.closed) return;
    if (cents !== undefined && Number.isFinite(cents) && cents >= 0) {
      this.db.prepare('UPDATE spend SET cents=? WHERE id=?').run(Math.ceil(cents), id);
      this.db.prepare('INSERT OR IGNORE INTO settled VALUES(?)').run(id);
    }
  }
  saveJob(job: Job) {
    if (this.closed) return;
    this.db
      .prepare(
        'INSERT OR REPLACE INTO jobs (id,kind,state,request_id,status_url,response_url,until,take,cents) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(
        job.id,
        job.kind,
        job.state,
        job.requestId ?? null,
        job.statusUrl ?? null,
        job.responseUrl ?? null,
        job.until,
        job.take ?? null,
        job.cents ?? null,
      );
  }
  loadJobs(now: number): PersistedJob[] {
    if (this.closed) return [];
    return this.db
      .prepare('SELECT id,kind,state,request_id,status_url,response_url,until,take,cents FROM jobs WHERE until>?')
      .all(now) as PersistedJob[];
  }
  pruneJobs(now: number) {
    if (this.closed) return;
    this.db.prepare('DELETE FROM jobs WHERE until<=?').run(now);
  }
  available(providerUsed: number, _now: number, remaining = Infinity) {
    const row = this.db
      .prepare(
        'SELECT SUM(cents) AS used, SUM(CASE WHEN settled.id IS NULL THEN cents ELSE 0 END) AS pending FROM spend LEFT JOIN settled USING(id)',
      )
      .get();
    const pending = Number(row?.pending ?? 0);
    const localUsed = Number(row?.used ?? 0);
    const budgetRemaining = Number.isFinite(this.totalBudgetCents)
      ? Math.min(this.totalBudgetCents - localUsed, this.totalBudgetCents - providerUsed - pending)
      : Infinity;
    const keyRemaining = Number.isFinite(remaining) ? remaining - pending : Infinity;
    return Math.min(budgetRemaining, keyRemaining);
  }
  reserve(
    id: string,
    fingerprint: string,
    cents: number,
    providerUsed: number,
    now: number,
    remaining = Infinity,
    userQuota?: { visitor: string; ipHash: string; limit: number },
  ) {
    if (
      Number.isNaN(remaining) ||
      !Number.isSafeInteger(cents) ||
      cents < 1 ||
      cents > this.maxPriceCents ||
      !Number.isFinite(providerUsed) ||
      providerUsed < 0
    ) {
      return 'limit';
    }
    const day = new Date(now).toISOString().slice(0, 10);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.db.prepare('SELECT 1 FROM spend WHERE id=? OR fingerprint=?').get(id, fingerprint)) return 'repeat';
      if (userQuota && Number.isFinite(userQuota.limit) && this.userRendersUsed(userQuota.visitor, userQuota.ipHash) >= userQuota.limit) {
        return 'user_limit';
      }
      if (this.available(providerUsed, now, remaining) < cents) return 'limit';
      this.db.prepare('INSERT INTO spend VALUES(?,?,?,?)').run(id, fingerprint, day, cents);
      if (userQuota && Number.isFinite(userQuota.limit)) {
        this.db
          .prepare('INSERT INTO user_renders (id,visitor,ip_hash,refunded) VALUES (?,?,?,0)')
          .run(id, userQuota.visitor, userQuota.ipHash);
      }
      return 'accepted';
    } finally {
      this.db.exec('COMMIT');
    }
  }
}

/**
 * Normalizes a browser WebM/MP4 take using FFmpeg: decodes video only, strips metadata/audio,
 * and outputs either an MJPEG frame stream (storyboard mode) or a compact H.264 MP4 clip (full guide mode).
 */
export async function normalizeClip(data: Buffer, o: Options) {
  const mp4 = data.toString('ascii', 4, 8) === 'ftyp';
  if (!mp4 && data.subarray(0, 4).toString('hex') !== '1a45dfa3') throw Error('Invalid video');
  const size = o.storyboard
    ? { '16:9': '768:432', '9:16': '432:768', '1:1': '576:576' }[o.aspect]
    : { '16:9': '1280:720', '9:16': '720:1280', '1:1': '960:960' }[o.aspect];
  const fps = o.storyboard ? 6 : 24;
  const filter = 'fps=' + fps + ',scale=' + size + ':force_original_aspect_ratio=decrease,pad=' + size + ':(ow-iw)/2:(oh-ih)/2,setsar=1';
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-threads',
        '2',
        '-max_pixels',
        '2100000',
        '-f',
        mp4 ? 'mov' : 'webm',
        '-i',
        'pipe:0',
        '-an',
        '-sn',
        '-dn',
        '-map',
        '0:v:0',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-vf',
        filter,
        '-progress',
        'pipe:2',
        '-frames:v',
        String(fps * o.seconds),
        ...(o.storyboard
          ? ['-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-threads', '2', '-q:v', '4', '-f', 'image2pipe']
          : [
              '-pix_fmt',
              'yuv420p',
              '-c:v',
              'libx264',
              '-threads',
              '2',
              '-preset',
              'veryfast',
              '-crf',
              '22',
              '-movflags',
              'frag_keyframe+empty_moov',
              '-f',
              'mp4',
            ]),
        'pipe:1',
      ],
      { timeout: 30000, killSignal: 'SIGKILL', env: { PATH: process.env.PATH, NODE_ENV: 'production' } },
    );
    const bytes: Buffer[] = [];
    let length = 0;
    let progress = '';
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => {
      progress = (progress + d.toString()).slice(-3000);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > MAX_TAKE) child.kill('SIGKILL');
      else bytes.push(chunk);
    });
    child.once('error', reject);
    child.once('close', (code) => {
      const frames = Number([...progress.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
      if (code !== 0 || length > MAX_TAKE || !(frames >= 2 * fps && frames <= o.seconds * fps)) {
        reject(Error('Invalid recording'));
      } else {
        resolve(Buffer.concat(bytes));
      }
    });
    child.stdin.end(data);
  });
}

export function storyboardFrames(bytes: Buffer, pivot: number) {
  const frames: Buffer[] = [];
  const end = Buffer.from([255, 217]);
  for (let start = 0; start < bytes.length; ) {
    const last = bytes.indexOf(end, start);
    if (bytes[start] !== 255 || bytes[start + 1] !== 216 || last < start || frames.length >= 90) throw Error('Bad frame');
    frames.push(bytes.subarray(start, last + 2));
    start = last + 2;
  }
  if (frames.length < 12) throw Error('Short take');
  const mid = Math.round(((frames.length - 1) * pivot) / 1000);
  return [frames[0], frames[mid], frames[frames.length - 1]].map((frame) => Buffer.from(frame));
}

function cinemaInput(model: OpenRouterModel, o: Options, prompt: string, images: string[]) {
  return buildOpenRouterInput(
    model,
    prompt,
    {
      duration: o.seconds,
      aspectRatio: o.aspect,
      resolution: o.resolution,
      audio: o.audio,
      seed: null,
    },
    undefined,
    images,
  );
}

async function readBody(req: IncomingMessage, max: number) {
  const rawLen = req.headers['content-length'];
  const expected = rawLen !== undefined ? Number(rawLen) : null;
  if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1 || expected > max)) throw Error('Invalid size');
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const part of req) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part);
    n += buf.length;
    if (n > max) throw Error('Body too large');
    chunks.push(buf);
  }
  if (n < 1 || (expected !== null && n !== expected)) throw Error('Incomplete upload');
  return Buffer.concat(chunks);
}

function reply(res: ServerResponse, status: number, value: unknown) {
  const payload = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

function media(req: IncomingMessage, res: ServerResponse, data: Buffer, type = 'video/mp4') {
  const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = match ? Number(match[1]) : 0;
  const end = match?.[2] ? Math.min(data.length - 1, Number(match[2])) : data.length - 1;
  if (start > end) return reply(res, 416, {});
  if (match) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + data.length);
  res.writeHead(match ? 206 : 200, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
  res.end(req.method === 'HEAD' ? undefined : data.subarray(start, end + 1));
}

/**
 * Creates a mountable StarBlocks HTTP request handler (for Express, Fastify, Node http, or Next.js sidecars).
 * Works locally with your own OpenRouter key and optional SQLite persistence.
 */
export function createStarBlocksHandler(config: StarBlocksServerConfig): StarBlocksHandler {
  const key = (config.openRouterApiKey ?? '').trim();
  const origin = config.origin.trim().replace(/\/+$/, '');
  const allowedOrigins = buildAllowedOrigins(origin, config.allowedOrigins);
  const basePath = config.basePath ? '/' + config.basePath.replace(/^\/+|\/+$/g, '') : '';
  const ledgerFile = config.ledgerFile ?? ':memory:';
  const trustProxy = config.trustProxy ?? false;
  const rateLimit = config.rateLimit ?? true;
  const totalBudgetCents = config.totalBudgetCents ?? Infinity;
  const maxPriceCents = config.maxPriceCents ?? DEFAULT_MAX_PRICE_CENTS;
  const maxUserRenders = config.maxUserRenders ?? Infinity;
  const maxResultCacheBytes = config.maxResultCacheBytes ?? MAX_RESULT_CACHE_BYTES;
  const fetcher = config.fetcher ?? fetch;
  const processClip = config.processClip ?? normalizeClip;
  const now = config.now ?? Date.now;
  const hsts = origin.startsWith('https://');
  const publicRefOrigin =
    config.publicOrigin && /^https:\/\/[a-z0-9.-]+$/i.test(config.publicOrigin.trim().replace(/\/+$/, ''))
      ? config.publicOrigin.trim().replace(/\/+$/, '')
      : /^https:\/\/[a-z0-9.-]+$/i.test(origin)
        ? origin
        : null;

  const active = Boolean(key);
  const ledger = active
    ? new Spend(ledgerFile, { secureCookie: hsts, totalBudgetCents, maxPriceCents })
    : null;

  const pageAsset = config.page ? compressAsset(config.page) : undefined;
  let editorCsp =
    "default-src 'none'; script-src 'none'; font-src data:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
  if (config.page) {
    const html = config.page.toString();
    const scriptStart = html.indexOf('<script>');
    const scriptEnd = html.lastIndexOf('</script>');
    const script = scriptStart >= 0 && scriptEnd > scriptStart ? html.slice(scriptStart + 8, scriptEnd) : '';
    const scriptHash = script ? createHash('sha256').update(script).digest('base64') : '';
    if (scriptHash) {
      editorCsp =
        "default-src 'none'; script-src 'sha256-" +
        scriptHash +
        "'; font-src data:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    }
  }
  const apiCsp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

  const jobs = new Map<string, Job>();
  const refIndex = new Map<string, { bytes: Buffer; type: string; until: number; jobId: string }>();
  const admitting = new Map<string, Promise<void>>();
  let cachedResultBytes = 0;
  let closed = false;
  const shutdown = new AbortController();

  const quoteLimiter = new RateLimiter(120, 500);
  const resultLimiter = new RateLimiter(180, 333);
  const submitAttemptLimiter = new RateLimiter(30, 20_000);
  const submitAcceptedLimiter = new RateLimiter(10, 60_000);

  let uploadingGlobal = 0;
  const uploadingByIp = new Map<string, number>();
  const ffmpegGate = new Semaphore(MAX_FFMPEG_CONCURRENT, MAX_FFMPEG_QUEUE);

  const releaseRefs = (job: Job) => {
    if (!job.refs) return;
    for (const refPath of job.refs) refIndex.delete(refPath);
    job.refs = undefined;
  };

  const dropResultBuffer = (job: Job) => {
    if (!job.result) return;
    cachedResultBytes = Math.max(0, cachedResultBytes - job.result.length);
    job.result = undefined;
  };

  const evictResults = (keepId?: string) => {
    if (cachedResultBytes <= maxResultCacheBytes) return;
    const candidates = Array.from(jobs.values())
      .filter((j) => j.id !== keepId && j.result && j.state === 'complete')
      .sort((a, b) => a.touched - b.touched);
    for (const victim of candidates) {
      if (cachedResultBytes <= maxResultCacheBytes) break;
      dropResultBuffer(victim);
      if (victim.kind === 'image') jobs.delete(victim.id);
    }
  };

  const storeResult = (job: Job, data: Buffer) => {
    dropResultBuffer(job);
    job.result = data;
    job.touched = now();
    cachedResultBytes += data.length;
    evictResults(job.id);
  };

  const setJobState = (job: Job, state: JobState) => {
    job.state = state;
    job.touched = now();
    if (state === 'complete' || state === 'failed' || state === 'uncertain') releaseRefs(job);
    ledger?.saveJob(job);
  };

  const sweep = () => {
    const t = now();
    for (const [id, j] of jobs) {
      if (t >= j.until) {
        releaseRefs(j);
        dropResultBuffer(j);
        jobs.delete(id);
      }
    }
    for (const [refPath, entry] of refIndex) {
      if (t >= entry.until) refIndex.delete(refPath);
    }
    ledger?.pruneJobs(t);
  };
  const timer = setInterval(sweep, 30_000).unref();

  let catalog: ReturnType<typeof openRouterVideoModels> | undefined;
  let refresh = 0;
  let pictures: ReturnType<typeof imageCatalog> | undefined;
  let imageRefresh = 0;

  async function artQuote(o: z.infer<typeof artSettings>, live = false) {
    if (live || !pictures || now() >= imageRefresh) {
      const pending = imageCatalog(fetcher);
      pictures = pending;
      imageRefresh = now() + 60_000;
      pending.catch(() => {
        if (pictures === pending) {
          pictures = undefined;
          imageRefresh = 0;
        }
      });
    }
    return imageQuote(await pictures, o.aspect, o.images ?? 0);
  }

  async function quote(o: Options, live = false) {
    if (live || !catalog || now() >= refresh) {
      const pending = openRouterVideoModels(fetcher);
      catalog = pending;
      refresh = now() + 60_000;
      pending.catch(() => {
        if (catalog === pending) {
          catalog = undefined;
          refresh = 0;
        }
      });
    }
    const model = (await catalog).find((m) => m.id === o.model);
    if (
      !model?.supported_resolutions?.includes(o.resolution) ||
      !model.supported_aspect_ratios?.includes(o.aspect) ||
      !model.supported_durations?.includes(o.seconds) ||
      (o.audio && !model.generate_audio)
    ) {
      return null;
    }
    const fee = Number(model.pricing_skus?.reference_images ?? 0);
    if (fee < 0 || !Number.isFinite(fee)) return null;
    if (o.storyboard) {
      const rate = Number(model.pricing_skus?.['duration_seconds_' + o.resolution]);
      if (!(rate > 0) || !Number.isFinite(rate)) return null;
    }
    const base = o.storyboard
      ? priceOpenRouter(model, cinemaInput(model, o, '', []).used, 'text', o.aspect, 3 + (o.images ?? 0)).cents
      : guideCents(model, { ...o, inputSeconds: o.seconds });
    const cents = base && base + (o.storyboard ? 0 : Math.ceil(fee * 100 * (o.images ?? 0)));
    return cents && cents <= maxPriceCents ? { model, cents } : null;
  }

  async function budget(): Promise<{ used: number; remaining: number; invalidKey?: boolean }> {
    const r = await fetcher('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 401 || r.status === 403) return { used: 0, remaining: 0, invalidKey: true };
    if (!r.ok) throw Error('Key unavailable');
    const data = z
      .object({
        usage: z.number().nonnegative().nullish(),
        limit: z.number().positive().nullish(),
        limit_remaining: z.number().nonnegative().nullish(),
      })
      .parse((await r.json()).data);
    const hasLimit = typeof data.limit === 'number' && typeof data.limit_remaining === 'number';
    const usedUsd =
      typeof data.usage === 'number' ? data.usage : hasLimit ? Math.max(0, data.limit! - data.limit_remaining!) : 0;
    const remaining = typeof data.limit_remaining === 'number' ? Math.floor(data.limit_remaining * 100) : Infinity;
    return { used: Math.ceil(usedUsd * 100), remaining };
  }
  let balance: { expires: number; check: ReturnType<typeof budget> } | undefined;

  async function fetchVideoContent(requestId: string): Promise<Buffer> {
    if (!/^[\w-]{4,128}$/.test(requestId)) throw Error('Invalid request ID');
    let current = new URL('https://openrouter.ai/api/v1/videos/' + requestId + '/content?index=0');
    let r: Response | undefined;
    for (let hop = 0; hop < 4; hop++) {
      const headers: Record<string, string> = current.hostname === 'openrouter.ai' ? { Authorization: 'Bearer ' + key } : {};
      r = await fetcher(current.toString(), {
        headers,
        signal: AbortSignal.any([AbortSignal.timeout(60000), shutdown.signal]),
        redirect: 'manual',
      });
      if (r.status >= 300 && r.status < 400) {
        const location = r.headers.get('location');
        await r.body?.cancel().catch(() => {});
        if (!location || hop === 3) throw Error('Invalid redirect');
        current = safeMediaUrl(location, current.toString());
        continue;
      }
      break;
    }
    if (!r || !r.ok || !r.body) throw Error('Unavailable content');
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_VIDEO_RESULT) {
        await reader.cancel();
        throw Error('Large result');
      }
      chunks.push(part.value);
    }
    const result = Buffer.concat(chunks);
    if (result.toString('ascii', 4, 8) !== 'ftyp') throw Error('Invalid result video');
    return result;
  }

  async function sleep(ms: number) {
    if (closed) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      t.unref?.();
      const abort = () => {
        clearTimeout(t);
        resolve();
      };
      shutdown.signal.addEventListener('abort', abort, { once: true });
    });
  }

  async function draw(job: Job, input: Record<string, unknown>, id: string) {
    try {
      const once: typeof fetch = (url, init) =>
        init?.method === 'POST' ? fetcher(url, { ...init, headers: { ...init.headers, 'Idempotency-Key': id } }) : fetcher(url, init);
      setJobState(job, 'waiting');
      const outcome = await generateOpenRouterImage(key, input, once, 240000);
      if (outcome.state === 'REFUSED') {
        ledger?.settle(id, 0);
        setJobState(job, 'failed');
      } else if (outcome.billedCents !== null) {
        ledger?.settle(id, outcome.billedCents);
        job.cents = Math.ceil(outcome.billedCents);
      }
      balance = undefined;
      if (outcome.state !== 'COMPLETE') return;
      const normalized = await normalizeImage(outcome.image, true);
      if (closed) return;
      storeResult(job, normalized);
      setJobState(job, 'complete');
    } catch {
      // Never retry an ambiguous submission.
    } finally {
      if (!closed && !job.result && job.state !== 'failed') setJobState(job, 'uncertain');
    }
  }

  async function pollAndFinish(job: Job, submission: { requestId: string; statusUrl: string; responseUrl: string }) {
    let failures = 0;
    try {
      while (!closed && now() < job.until) {
        try {
          await sleep(3000);
          if (closed || now() >= job.until) return;
          const status = await pollOpenRouter(key, submission.statusUrl, submission.responseUrl, fetcher);
          if (status.state !== 'RUNNING') {
            ledger?.settle(job.id, status.billedCents);
            balance = undefined;
          }
          if (status.state === 'FAILED') {
            setJobState(job, 'failed');
            return;
          }
          if (status.state === 'COMPLETE') {
            const result = await fetchVideoContent(submission.requestId);
            if (closed) return;
            storeResult(job, result);
            setJobState(job, 'complete');
            return;
          }
          failures = 0;
        } catch {
          if (closed) return;
          if (++failures >= 8) break;
          await sleep(Math.min(30000, 1000 * 2 ** failures));
        }
      }
    } finally {
      releaseRefs(job);
      balance = undefined;
      if (!closed && !job.result && job.state !== 'complete' && job.state !== 'failed') {
        setJobState(job, 'uncertain');
      }
    }
  }

  async function run(job: Job, input: Record<string, unknown>, id: string) {
    let accepted = false;
    try {
      const once: typeof fetch = (url, init) =>
        init?.method === 'POST' ? fetcher(url, { ...init, headers: { ...init.headers, 'Idempotency-Key': id } }) : fetcher(url, init);
      const s = await submitOpenRouter(key, String(input.model), input, once);
      accepted = true;
      job.requestId = s.requestId;
      job.statusUrl = s.statusUrl;
      job.responseUrl = s.responseUrl;
      setJobState(job, 'waiting');
      await pollAndFinish(job, s);
    } catch (e) {
      if (!accepted) {
        const definiteRefusal = e instanceof GateError && OPENROUTER_NOT_STARTED.includes(e.code);
        if (definiteRefusal) {
          ledger?.settle(id, 0);
          ledger?.refundUserRender(id);
          setJobState(job, 'failed');
        } else {
          setJobState(job, 'uncertain');
        }
      }
    } finally {
      releaseRefs(job);
      balance = undefined;
      if (!closed && !job.result && job.state !== 'complete' && job.state !== 'failed') {
        setJobState(job, 'uncertain');
      }
    }
  }

  if (ledger) {
    const t = now();
    ledger.pruneJobs(t);
    for (const row of ledger.loadJobs(t)) {
      const job: Job = {
        id: row.id,
        kind: row.kind,
        state: row.state,
        until: row.until,
        touched: t,
        take: row.take ?? undefined,
        cents: row.cents ?? undefined,
        requestId: row.request_id ?? undefined,
        statusUrl: row.status_url ?? undefined,
        responseUrl: row.response_url ?? undefined,
      };
      if (job.kind === 'video' && job.state === 'waiting' && job.requestId && job.statusUrl && job.responseUrl) {
        jobs.set(job.id, job);
        void pollAndFinish(job, { requestId: job.requestId, statusUrl: job.statusUrl, responseUrl: job.responseUrl });
      } else if (job.kind === 'video' && job.state === 'complete' && job.requestId) {
        jobs.set(job.id, job);
      } else if (job.state === 'preparing' || job.state === 'waiting') {
        job.state = 'uncertain';
        jobs.set(job.id, job);
        ledger.saveJob(job);
      } else {
        jobs.set(job.id, job);
      }
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const rawPath = (req.url ?? '/').split('?')[0];
    let path = rawPath;
    if (basePath) {
      if (rawPath === basePath) path = '/';
      else if (rawPath.startsWith(basePath + '/')) path = rawPath.slice(basePath.length);
      else if (
        !['/', '/quote', '/render', '/reference', '/result'].includes(rawPath) &&
        !/^\/ref\/[a-f0-9]{64}\.(mp4|jpg)$/.test(rawPath)
      ) {
        return false;
      }
    }

    const ip = clientIp(req, trustProxy);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (hsts) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', apiCsp);

    if (pageAsset && path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.setHeader('Content-Security-Policy', editorCsp);
      sendHtml(req, res, 200, pageAsset);
      return true;
    }

    const fail = (status: number, error: string) => {
      reply(res, status, { error });
      return true;
    };
    const missing = () => fail(404, 'No active take.');
    const sameOrigin = allowedOrigins.has((req.headers.origin ?? '').replace(/\/+$/, ''));

    if (!ledger) {
      if (path !== '/quote' || req.method !== 'POST' || !sameOrigin) return missing();
      reply(res, 200, {
        unavailable: true,
        error: 'Add OPENROUTER_API_KEY to enable AI image and video rendering. You can still download your take.',
      });
      return true;
    }

    sweep();

    if (/^\/ref\/[a-f0-9]{64}\.(mp4|jpg)$/.test(path) && (req.method === 'GET' || req.method === 'HEAD')) {
      const entry = refIndex.get(path);
      if (entry && now() < entry.until) {
        media(req, res, entry.bytes, entry.type);
        return true;
      }
      return missing();
    }

    if (!sameOrigin || req.method !== 'POST' || !['/quote', '/render', '/reference', '/result'].includes(path)) {
      return missing();
    }

    if (path === '/quote') {
      if (rateLimit && !quoteLimiter.take(ip, now())) return fail(429, 'Too many quote requests. Try again shortly.');
      const o = z.union([settings, artSettings]).parse(JSON.parse((await readBody(req, 1024)).toString()));
      const isVideoQuote = !('kind' in o);
      if (isVideoQuote && Number.isFinite(maxUserRenders)) {
        const visitorId = ledger.readVisitorCookie(req.headers.cookie);
        const used = ledger.userRendersUsed(visitorId ? digest(visitorId) : null, ledger.hashIp(ip));
        const remainingRenders = Math.max(0, maxUserRenders - used);
        res.setHeader('X-Free-Renders-Remaining', String(remainingRenders));
        res.setHeader('X-Free-Renders-Limit', String(maxUserRenders));
        if (remainingRenders <= 0) {
          reply(res, 200, {
            unavailable: true,
            error: 'You have used all ' + maxUserRenders + ' free video renders. You can still record and download takes locally.',
          });
          return true;
        }
      }
      const price = 'kind' in o ? await artQuote(o).catch(() => null) : await quote(o).catch(() => null);
      if (!price && 'kind' in o) return fail(422, 'Nano Banana Pro pricing is unavailable. Upload an image or render without one.');
      if (!price) {
        return fail(
          422,
          'Try a shorter take or lower resolution. The per-render limit is $' + (maxPriceCents / 100).toFixed(2) + '.',
        );
      }
      if (!balance || balance.expires <= now()) {
        const check = budget();
        const entry = { expires: now() + 15_000, check };
        balance = entry;
        check.catch(() => {
          if (balance === entry) balance = undefined;
        });
      }
      const funds = await balance.check.catch(() => null);
      if (!funds) {
        reply(res, 200, { unavailable: true, error: 'Could not verify OPENROUTER_API_KEY with OpenRouter. Try again shortly.' });
        return true;
      }
      if (funds.invalidKey) {
        reply(res, 200, {
          unavailable: true,
          error: 'OpenRouter rejected OPENROUTER_API_KEY. Check your key at openrouter.ai/settings/keys.',
        });
        return true;
      }
      if (Number.isFinite(totalBudgetCents) && ledger.available(funds.used, now()) < price.cents) {
        reply(res, 200, {
          unavailable: true,
          error:
            'This take exceeds the remaining $' +
            (totalBudgetCents / 100).toFixed(0) +
            ' budget cap. Try a shorter take or download your recording.',
        });
        return true;
      }
      if (ledger.available(funds.used, now(), funds.remaining) < price.cents) {
        reply(res, 200, {
          unavailable: true,
          error: 'Your OpenRouter key needs more credit for this take. You can still download your recording.',
        });
        return true;
      }
      reply(res, 200, { cents: price.cents, maxPriceCents });
      return true;
    }

    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
    const action = req.headers['idempotency-key'];
    if (!token || typeof action !== 'string' || !/^[a-f0-9]{64}$/.test(action)) return missing();
    if (path === '/result' && rateLimit && !resultLimiter.take(ip, now())) {
      return fail(429, 'Too many status checks. Try again shortly.');
    }

    const id = storageKey(token, action);
    const pendingAdmission = admitting.get(id);
    if (pendingAdmission) await pendingAdmission.catch(() => {});

    const old = jobs.get(id);
    if (old && now() < old.until) {
      old.touched = now();
      if (path === '/result') {
        if (old.result) {
          if (old.kind === 'image' && old.cents !== undefined) res.setHeader('X-Reference-Cents', old.cents);
          media(req, res, old.result, old.kind === 'image' ? 'image/jpeg' : 'video/mp4');
          return true;
        }
        if (old.kind === 'video' && old.state === 'complete' && old.requestId) {
          if (!old.refetching) {
            const rid = old.requestId;
            old.refetching = fetchVideoContent(rid)
              .then((buf) => {
                if (!closed && now() < old.until) storeResult(old, buf);
                return buf;
              })
              .catch(() => null)
              .finally(() => {
                old.refetching = undefined;
              });
          }
          const recovered = await old.refetching;
          if (recovered) {
            media(req, res, recovered, 'video/mp4');
            return true;
          }
          reply(res, 200, { state: 'uncertain' });
          return true;
        }
      }
      req.resume();
      reply(res, 200, { state: old.state });
      return true;
    }

    if (path !== '/render' && path !== '/reference') return missing();

    const kind: JobKind = path === '/reference' ? 'image' : 'video';
    const activeCapacityReached = () => {
      let count = 0;
      for (const j of jobs.values()) {
        if (j.kind === kind && (j.state === 'preparing' || j.state === 'waiting') && now() < j.until) count++;
      }
      return count >= MAX_ACTIVE_PER_KIND;
    };
    if (rateLimit && !submitAttemptLimiter.take(ip, now())) {
      return fail(429, 'Too many render requests. Try again in a few minutes.');
    }
    const existingVisitor = kind === 'video' && Number.isFinite(maxUserRenders) ? ledger.readVisitorCookie(req.headers.cookie) : null;
    const ipHash = kind === 'video' && Number.isFinite(maxUserRenders) ? ledger.hashIp(ip) : '';
    if (
      kind === 'video' &&
      Number.isFinite(maxUserRenders) &&
      ledger.userRendersUsed(existingVisitor ? digest(existingVisitor) : null, ipHash) >= maxUserRenders
    ) {
      return fail(429, 'You have used all ' + maxUserRenders + ' free video renders. You can still record and download takes locally.');
    }
    if (activeCapacityReached()) return fail(429, 'The render server is busy. Try again in a moment.');

    const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!['video/mp4', 'video/webm'].includes(contentType)) return fail(415, 'Record a new take.');

    const rawHeader = String(req.headers['x-take'] ?? '');
    if (!rawHeader || rawHeader.length > MAX_TAKE_HEADER) return fail(400, 'Invalid take metadata.');
    const meta = Buffer.from(rawHeader, 'base64').toString();
    const common = z.object({
      prompt: z.string().trim().min(1).max(1200),
      uploads: lengths.optional(),
      cents: z.number().int().positive().max(maxPriceCents),
    });
    const payload = JSON.parse(meta);
    const request =
      path === '/reference'
        ? { kind: 'image' as const, ...common.extend({ options: artSettings }).strict().parse(payload) }
        : {
            kind: 'video' as const,
            ...common
              .extend({
                options: settings,
                generated: z
                  .string()
                  .regex(/^[a-f0-9]{64}$/)
                  .optional(),
                motion: z.enum(motionStyles).optional(),
                fixed: z.literal(true).optional(),
                shot: z
                  .object({ direction: z.string().trim().max(480), pivot: z.number().int().min(120).max(880) })
                  .strict()
                  .optional(),
              })
              .strict()
              .parse(payload),
          };
    const { cents, prompt: look, uploads = [] } = request;
    const generated = request.kind === 'video' ? request.generated : undefined;
    if ((generated && uploads.length) || (request.options.images ?? 0) !== (generated ? 1 : uploads.length)) {
      return fail(400, 'Check the reference images and try again.');
    }
    if (request.kind === 'video' && (Boolean(request.shot) !== Boolean(request.options.storyboard) || (request.shot && !request.motion))) {
      return fail(400, 'Check your shot settings.');
    }

    const ipUploads = uploadingByIp.get(ip) ?? 0;
    if (uploadingGlobal >= MAX_UPLOADS_GLOBAL || ipUploads >= MAX_UPLOADS_PER_IP) {
      return fail(429, 'The render server is busy. Try again in a moment.');
    }

    let finishAdmission!: () => void;
    const admissionPromise = new Promise<void>((resolve) => {
      finishAdmission = resolve;
    });
    admitting.set(id, admissionPromise);
    uploadingGlobal++;
    uploadingByIp.set(ip, ipUploads + 1);
    const refs = new Map<string, { bytes: Buffer; type: string }>();
    try {
      const total = uploads.reduce((a, b) => a + b, 0);
      const data = await readBody(req, MAX_TAKE + total);
      const raw = data.subarray(total);
      if (!raw.length) return fail(400, 'Missing recording.');
      const take = digest(raw);
      const art = generated ? jobs.get(storageKey(token, generated)) : undefined;
      if (generated && (!art || art.kind !== 'image' || art.take !== take || art.state !== 'complete' || !art.result || now() >= art.until)) {
        return fail(410, 'This reference expired. Upload your downloaded image or remove the reference.');
      }
      if (cents + (art?.cents ?? 0) > maxPriceCents) {
        return fail(422, 'The image and video together exceed the $' + (maxPriceCents / 100).toFixed(2) + ' per-render limit.');
      }
      const images: Buffer[] = art?.result ? [art.result] : [];
      let offset = 0;
      for (const length of uploads) {
        const image = await ffmpegGate.run(() => normalizeImage(data.subarray(offset, offset + length))).catch(() => null);
        if (!image) return fail(400, 'One of the images is invalid or too large. Choose another image.');
        images.push(image);
        offset += length;
      }

      let input: Record<string, unknown>;
      let fingerprint: string;
      if (request.kind === 'image') {
        const { options } = request;
        const bytes = await ffmpegGate.run(() =>
          processClip(raw, {
            aspect: options.aspect,
            seconds: options.seconds,
            storyboard: true,
            model: 'alibaba/happywan',
            resolution: '720p',
            audio: false,
          }),
        );
        const frame = storyboardFrames(bytes, 500)[0];
        const price = await artQuote(options, true);
        if (!price || price.cents !== cents) return fail(409, 'The image estimate changed. Check again before generating.');
        input = artRequest(look, options.aspect, frame, images);
        fingerprint = digest(token + ':art:' + take + ':' + JSON.stringify([options.aspect, look, images.map(digest)]));
      } else {
        const { options, shot, motion } = request;
        const prompt = directReference(
          shot && motion ? directCinema(look, shot.direction, motion, images.length) : directMotion(look, motion),
          images.length,
          !!shot,
          request.fixed,
        );
        fingerprint = digest(
          token +
            ':video:' +
            JSON.stringify({ options, prompt, pivot: shot?.pivot, images: images.length ? images.map(digest) : undefined }) +
            ':' +
            take,
        );
        const clip = await ffmpegGate.run(() => processClip(raw, options));
        const price = await quote(options, true);
        if (!price || price.cents !== cents) return fail(409, 'The price changed. Check the new quote before rendering.');
        const guideMedia = (shot ? storyboardFrames(clip, shot.pivot) : [clip]).map((bytes) => {
          if (publicRefOrigin) {
            const refPath = '/ref/' + randomBytes(32).toString('hex') + (shot ? '.jpg' : '.mp4');
            refs.set(refPath, { bytes, type: shot ? 'image/jpeg' : 'video/mp4' });
            return publicRefOrigin + basePath + refPath;
          }
          return shot ? inlineImage(bytes) : inlineVideo(bytes);
        });
        const artUrls = images.map(inlineImage);
        input = shot
          ? cinemaInput(price.model, options, prompt, [...artUrls, ...guideMedia]).input
          : guideRequest(price.model, { ...options, prompt, video: guideMedia[0], images: artUrls, seed: null }).input;
      }

      const funds = await budget();
      if (funds.invalidKey) return fail(401, 'OpenRouter rejected OPENROUTER_API_KEY.');
      if (funds.remaining < cents) return fail(429, 'Your OpenRouter key does not have enough remaining credit.');
      const concurrent = jobs.get(id);
      if (concurrent && now() < concurrent.until) {
        reply(res, 200, { state: concurrent.state });
        return true;
      }
      if (activeCapacityReached()) return fail(429, 'The render server is busy. Try again in a moment.');
      if (rateLimit && !submitAcceptedLimiter.take(ip, now())) {
        return fail(429, 'You have reached the short-term render limit for this connection. Try again in a few minutes.');
      }
      const visitorId =
        request.kind === 'video' && Number.isFinite(maxUserRenders) ? (existingVisitor ?? randomBytes(16).toString('hex')) : null;
      const userQuota =
        request.kind === 'video' && visitorId
          ? { visitor: digest(visitorId), ipHash, limit: maxUserRenders }
          : undefined;
      const reservation = ledger.reserve(id, fingerprint, cents, funds.used, now(), funds.remaining, userQuota);
      if (reservation === 'repeat') return fail(409, 'This request was already accepted. It will not be submitted again.');
      if (reservation === 'user_limit') {
        return fail(429, 'You have used all ' + maxUserRenders + ' free video renders. You can still record and download takes locally.');
      }
      if (reservation === 'limit') {
        return fail(429, 'The configured budget limit has been reached. You can still record and download takes locally.');
      }
      if (visitorId && !existingVisitor) res.setHeader('Set-Cookie', ledger.formatVisitorCookie(visitorId));

      const t = now();
      const until = t + JOB_LIFETIME_MS;
      const refPaths = new Set<string>();
      for (const [refPath, entry] of refs) {
        refIndex.set(refPath, { bytes: entry.bytes, type: entry.type, until, jobId: id });
        refPaths.add(refPath);
      }
      const job: Job = {
        id,
        kind: request.kind,
        state: 'preparing',
        until,
        touched: t,
        refs: refPaths.size ? refPaths : undefined,
        take: request.kind === 'image' ? take : undefined,
        cents: request.kind === 'image' ? cents : undefined,
      };
      jobs.set(id, job);
      ledger.saveJob(job);
      balance = undefined;
      if (job.kind === 'image') void draw(job, input, id);
      else void run(job, input, id);
      reply(res, 202, { state: job.state });
      return true;
    } catch (e) {
      if (e instanceof GateError && e.code === 'BUSY') return fail(429, e.message);
      throw e;
    } finally {
      uploadingGlobal--;
      const current = (uploadingByIp.get(ip) ?? 1) - 1;
      if (current <= 0) uploadingByIp.delete(ip);
      else uploadingByIp.set(ip, current);
      admitting.delete(id);
      finishAdmission();
    }
  }

  return {
    handle,
    close() {
      closed = true;
      shutdown.abort();
      clearInterval(timer);
      ledger?.close();
    },
  };
}

/**
 * Creates a standalone Node HTTP server running StarBlocks (UI + API).
 */
export function createStarBlocksServer(config: StarBlocksServerConfig): Server {
  const handler = createStarBlocksHandler(config);
  const server = createServer({ requestTimeout: 35_000, headersTimeout: 10_000 }, (req, res) => {
    handler.handle(req, res).catch(() => {
      if (!res.headersSent) {
        reply(res, 400, { error: 'Could not verify this take or its price. Try a new recording or check your server logs.' });
      } else {
        res.end();
      }
    });
  });
  server.on('close', () => handler.close());
  return server;
}
