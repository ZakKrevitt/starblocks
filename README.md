# StarBlocks

Open-source 3D shot builder and AI video pre-visualization studio powered by Three.js and OpenRouter.

Build a miniature 3D set in the browser, place and scale props, control a rigged character with WASD/gamepad/touch, choreograph camera moves, record a clean take, and optionally render it into finished video with OpenRouter (using your own `OPENROUTER_API_KEY`).

Run it locally on your machine in two commands, or embed `<StarBlocksEditor />` and `createStarBlocksHandler()` directly into your own React, Next.js, or Node app.

## What you can do with StarBlocks

- **3D set builder:** 6 starter sets (Market street, Sculpture court, City crossing, Living room, Loading bay, Empty stage) with 23 procedural props, lighting, weather, undo/redo, orbit/top-down layout views, and an interactive 2D floor plan.
- **Playable character direction:** Control humanoid or robotic rigs with WASD/arrows, Shift to run, Space to jump, Q/E to turn, touch joystick, or gamepad.
- **Camera choreography and take capture:** Choose framing (`16:9`, `9:16`, `1:1`), duration (`3 s` to `15 s`), fixed locked shots, or automated camera moves (dolly, crane, orbit, pan, follow) and record `.webm` takes directly from the WebGL canvas.
- **Bring-your-own-key AI rendering via OpenRouter:**
  - Upload up to 3 reference images (drag-and-drop, clipboard paste, or file picker) or generate a 2K reference image from your opening frame with Nano Banana Pro.
  - Render in **Cinematic** mode (3 storyboard stills plus action/camera notes) or **Full guide** mode (follows the timing and movement of your full 3D recording) using HappyWan or HappyWan Prime.
  - Works on `localhost` with zero external storage or tunnels (automatically inlines frames and clips as base64 data URLs when no public HTTPS origin is set).

## Requirements

- **Node.js 22.5+** (uses built-in `node:sqlite`; Node 24 LTS recommended)
- **FFmpeg** on your `PATH` (required only for AI rendering; 3D editing and local `.webm` downloads work without FFmpeg)
  - macOS: `brew install ffmpeg`
  - Ubuntu / Debian: `sudo apt-get install ffmpeg`
- **OpenRouter API key** (optional; leave blank to use StarBlocks in 3D-only mode)

## Quick start: run locally

```bash
git clone https://github.com/ZakKrevitt/starblocks.git
cd starblocks
npm install
cp .env.example .env
```

Add your OpenRouter key in `.env` (or leave it blank for 3D-only mode):

```env
OPENROUTER_API_KEY=sk-or-v1-...
```

Build and start the local server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To start again without rebuilding:

```bash
npm start
```

## Embed into your own app

StarBlocks exposes three clean package entry points:

- `starblocks`: React `<StarBlocksEditor />` component plus set, prop, and camera definitions.
- `starblocks/styles.css`: Scoped stylesheet (all styles are scoped under `.starblocks-root` so they do not leak into your app's layout or theme).
- `starblocks/server`: Node HTTP handler (`createStarBlocksHandler`) and standalone server (`createStarBlocksServer`).

### 1. Install from GitHub

```bash
npm install github:ZakKrevitt/starblocks
```

After installing, build the package if your package manager does not run lifecycle builds, or install directly from a local clone (`npm install ../starblocks`).

### 2. Mount the React editor

```tsx
'use client';

import { StarBlocksEditor } from 'starblocks';
import 'starblocks/styles.css';

export default function StudioPage() {
  return (
    <div style={{ height: '100vh' }}>
      <StarBlocksEditor
        apiBase="/api/starblocks"
        defaultTheme="dark"
        onClipReady={(clip) => console.log('Take recorded:', clip.seconds, 's')}
        onRenderComplete={(video) => console.log('Render finished:', video.url)}
      />
    </div>
  );
}
```

Pass `apiBase={null}` if you want to embed only the 3D shot builder and handle recorded `.webm` blobs yourself via `onClipReady`.

### 3. Mount the OpenRouter backend

In Express or any Node HTTP server (see [examples/express-server.ts](./examples/express-server.ts)):

```ts
import { createStarBlocksHandler } from 'starblocks/server';

const starblocks = createStarBlocksHandler({
  openRouterApiKey: process.env.OPENROUTER_API_KEY,
  origin: 'http://localhost:3000',
  basePath: '/api/starblocks',
  ledgerFile: './.starblocks-data/limits.sqlite',
});

// Express:
// app.use('/api/starblocks', async (req, res, next) => {
//   if (!(await starblocks.handle(req, res))) next();
// });
```

For Next.js App Router, run the StarBlocks backend handler on an internal port and forward `/api/starblocks/:path*` via `rewrites` in `next.config.ts`.

### `<StarBlocksEditor />` props

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `apiBase` | `string \| null` | `""` | Base path for StarBlocks API routes (`/quote`, `/render`, `/reference`, `/result`). Pass `null` for 3D-only mode. |
| `defaultTheme` | `'dark' \| 'light'` | `'dark'` | Initial theme scoped to `.starblocks-root`. |
| `syncDocumentTheme` | `boolean` | `false` | Mirror theme toggles to `document.documentElement.dataset.theme` (used in standalone mode). |
| `brand` | `ReactNode` | StarBlocks mark | Custom logo or heading in the top-left header. |
| `headerActions` | `ReactNode` | `undefined` | Extra buttons or links rendered in the top-right header toolbar. |
| `className` / `style` | `string` / `CSSProperties` | `undefined` | Custom class name or inline styles on the root container. |
| `onClipReady` | `(clip) => void` | `undefined` | Callback fired when a 3D take recording completes. |
| `onRenderComplete` | `(result) => void` | `undefined` | Callback fired when an AI video render finishes. |

## Environment variables (standalone server)

| Variable | Default | Description |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | empty | Your OpenRouter API key. Required for AI reference images and video renders. |
| `PORT` | `3000` | Port to listen on. |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` in Docker). |
| `STARBLOCKS_ORIGIN` | `http://localhost:<PORT>` | Allowed browser origin for POST requests. Loopback `localhost` and `127.0.0.1` aliases are accepted automatically in local dev. |
| `STARBLOCKS_ALLOWED_ORIGINS` | empty | Optional comma-separated list of additional allowed origins. |
| `STARBLOCKS_PUBLIC_ORIGIN` | empty | Optional public HTTPS origin for short-lived `/ref/<hash>` URLs instead of base64 inline data URLs. |
| `STARBLOCKS_DATA_DIR` | `./.starblocks-data` | Directory for the SQLite ledger (`limits.sqlite`), or `:memory:`. |
| `STARBLOCKS_BUDGET_USD` | unlimited | Optional cumulative spend cap in USD across this server's ledger (useful when self-hosting a shared instance). |
| `STARBLOCKS_MAX_PRICE_USD` | `3` | Maximum estimated cost in USD for a single render (plus optional generated reference). |
| `STARBLOCKS_MAX_USER_RENDERS` | unlimited | Optional per-visitor video render cap (set e.g. `5` when sharing publicly). |
| `STARBLOCKS_TRUST_PROXY` | `0` | Set to `1` only behind a trusted reverse proxy so rate limiting reads the rightmost `X-Forwarded-For` IP. |

## Docker

```bash
docker build -t starblocks .
docker run --rm -p 8080:8080 \
  -e OPENROUTER_API_KEY=sk-or-v1-... \
  -e STARBLOCKS_ORIGIN=http://localhost:8080 \
  -v starblocks-data:/data \
  starblocks
```

## Security and multi-user isolation

If you deploy StarBlocks publicly or embed it for multiple users:

- **Per-tab isolation:** Every tab generates a 256-bit capability token and per-action idempotency key. Jobs are keyed by `SHA-256(token + ":" + action)`, so two users submitting identical scenes and prompts never see each other's outputs.
- **Idempotent reservations:** Double-clicks and network retries reuse the same idempotency key and return the existing job without double-billing OpenRouter.
- **Crash-safe SQLite recovery:** Active OpenRouter job IDs are persisted in SQLite (`limits.sqlite`), allowing polling and video delivery to resume cleanly after a server restart.
- **Strict media and CSP protections:** Uploaded clips and images are re-encoded through FFmpeg with metadata stripped and concurrency limits enforced, outbound downloads block private IPs and strip `Authorization` on cross-origin redirects, and the standalone HTML ships with a SHA-256 `<script>` Content Security Policy.

## Development

```bash
npm run typecheck   # TypeScript check
npm run build       # Build dist/app/ (standalone) and dist/lib/ (embeddable library + .d.ts)
npm test            # Run Vitest unit and HTTP security tests
npm run check       # Run typecheck, build, and tests
```

## License

[MIT](./LICENSE). Created by [Zak Krevitt](https://x.com/zak_krevitt) for Mango.Video.
