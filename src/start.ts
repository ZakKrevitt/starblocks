import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createPlaySetServer } from './backend/server';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST?.trim() || '127.0.0.1';
const origin = (process.env.PLAYSET_ORIGIN || `http://localhost:${port}`).trim().replace(/\/+$/, '');
const publicOrigin = process.env.PLAYSET_PUBLIC_ORIGIN?.trim() || undefined;
const apiKey = process.env.OPENROUTER_API_KEY?.trim() || '';
const dataDir = process.env.PLAYSET_DATA_DIR?.trim() || resolve(process.cwd(), '.playset-data');
const ledgerFile = dataDir === ':memory:' ? ':memory:' : resolve(dataDir, 'limits.sqlite');
if (ledgerFile !== ':memory:') mkdirSync(dirname(ledgerFile), { recursive: true });

const budgetUsd = Number(process.env.PLAYSET_BUDGET_USD);
const totalBudgetCents = Number.isFinite(budgetUsd) && budgetUsd > 0 ? Math.round(budgetUsd * 100) : Infinity;

const maxPriceUsd = Number(process.env.PLAYSET_MAX_PRICE_USD);
const maxPriceCents = Number.isFinite(maxPriceUsd) && maxPriceUsd > 0 ? Math.round(maxPriceUsd * 100) : 300;

const rawMaxRenders = Number(process.env.PLAYSET_MAX_USER_RENDERS);
const maxUserRenders = Number.isInteger(rawMaxRenders) && rawMaxRenders > 0 ? rawMaxRenders : Infinity;

const allowedOrigins = (process.env.PLAYSET_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const htmlPath = new URL('./index.html', import.meta.url);
const page = readFileSync(htmlPath);

const ffmpegCheck = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
const hasFfmpeg = ffmpegCheck.status === 0;

const server = createPlaySetServer({
  openRouterApiKey: apiKey,
  origin,
  allowedOrigins,
  publicOrigin,
  ledgerFile,
  page,
  trustProxy: process.env.PLAYSET_TRUST_PROXY === '1',
  totalBudgetCents,
  maxPriceCents,
  maxUserRenders,
});

server.listen(port, host, () => {
  console.log('');
  console.log(`  PlaySet running at ${origin}`);
  console.log(`  OpenRouter key:    ${apiKey ? 'configured (AI image + video rendering enabled)' : 'not set (3D editor + local take export only)'}`);
  console.log(`  FFmpeg:            ${hasFfmpeg ? 'found' : 'missing (install ffmpeg to enable AI rendering)'}`);
  if (Number.isFinite(totalBudgetCents)) console.log(`  Budget cap:        $${(totalBudgetCents / 100).toFixed(2)}`);
  if (Number.isFinite(maxUserRenders)) console.log(`  Per-user limit:    ${maxUserRenders} video renders`);
  console.log('');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
