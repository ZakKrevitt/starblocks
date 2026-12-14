import { createServer } from 'node:http';
import { createStarBlocksHandler } from 'starblocks/server';

/**
 * Mount StarBlocks's OpenRouter backend inside your existing Node HTTP or Express server.
 *
 * Express example:
 *   app.use('/api/starblocks', async (req, res, next) => {
 *     if (!(await starblocks.handle(req, res))) next();
 *   });
 */
const starblocks = createStarBlocksHandler({
  openRouterApiKey: process.env.OPENROUTER_API_KEY,
  origin: process.env.STARBLOCKS_ORIGIN || 'http://localhost:3000',
  basePath: '/api/starblocks',
  ledgerFile: './.starblocks-data/limits.sqlite',
  // Optional limits for multi-user deployments:
  // totalBudgetCents: 25_00,   // $25 cumulative cap
  // maxPriceCents: 300,        // $3 per-render cap
  // maxUserRenders: 5,         // 5 renders per visitor
});

const server = createServer(async (req, res) => {
  if (await starblocks.handle(req, res)) return;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, message: 'Your existing app routes live here.' }));
});

server.on('close', () => starblocks.close());
server.listen(3001, '127.0.0.1', () => {
  console.log('API server listening on http://localhost:3001 (StarBlocks mounted at /api/starblocks)');
});
