import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const appOut = resolve(root, 'dist/app');
const libOut = resolve(root, 'dist/lib');

// Client-only Zod stub: the 3D editor mutates starter sets via clamped edit ops;
// full Zod validation stays active in the Node server.
const clientZodStub = {
  name: 'client-zod-stub',
  setup(b) {
    b.onResolve({ filter: /^zod$/ }, ({ path }) => ({ path, namespace: 'client-zod-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'client-zod-stub' }, () => ({
      contents:
        'const s=new Proxy(()=>{return s},{get(_,k){if(k==="parse")return(v)=>v;if(k==="safeParse")return(v)=>({success:true,data:v});return s}});export const z=s;export default s;',
    }));
  },
};

// 1. Standalone single-page app + Node server (dist/app/)
const standalone = await build({
  entryPoints: [resolve(root, 'src/standalone.tsx')],
  outdir: appOut,
  bundle: true,
  write: false,
  minify: true,
  jsx: 'automatic',
  target: ['es2022', 'chrome108', 'safari16'],
  format: 'iife',
  loader: { '.woff2': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [clientZodStub],
});

const getOut = (files, ext) => files.find((f) => f.path.endsWith(ext)).text;
const appJs = getOut(standalone.outputFiles, '.js');
const appCss = 'html,body,#root{margin:0;height:100dvh;}' + getOut(standalone.outputFiles, '.css');
const html =
  '<!doctype html><html lang="en" data-theme="dark" data-accent="blue"><meta charset="utf-8"><title>StarBlocks | 3D shot builder</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Build a miniature 3D set, direct your character and render shots with OpenRouter."><link rel="icon" href="data:,"><style>' +
  appCss +
  '</style><body><div id="root"></div><noscript>Enable JavaScript to use StarBlocks.</noscript><script>' +
  appJs.replace(/<\/script/gi, '<\\/script') +
  '</script></body></html>';

await mkdir(appOut, { recursive: true });
await writeFile(resolve(appOut, 'index.html'), html);
const brBytes = brotliCompressSync(Buffer.from(html), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }).length;
console.log(`Standalone app: ${Math.round(html.length / 1024)} KiB raw (${Math.round(brBytes / 1024)} KiB brotli) -> dist/app/index.html`);

await build({
  entryPoints: [resolve(root, 'src/start.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: resolve(appOut, 'server.mjs'),
  minify: true,
});
console.log('Standalone server -> dist/app/server.mjs');

// 2. Embeddable React client + scoped CSS library (dist/lib/)
await mkdir(libOut, { recursive: true });
const libClient = await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: resolve(libOut, 'index.mjs'),
  bundle: true,
  write: false,
  jsx: 'automatic',
  target: ['es2022', 'chrome108', 'safari16'],
  format: 'esm',
  banner: { js: "'use client';" },
  loader: { '.woff2': 'dataurl' },
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    'three',
    'three-mesh-bvh',
    'lucide-react',
    'fix-webm-duration',
    'motion',
    'motion/react',
    '@radix-ui/react-select',
    '@radix-ui/react-switch',
    'zod',
  ],
});

const libJs = getOut(libClient.outputFiles, '.mjs');
const libCss = getOut(libClient.outputFiles, '.css');
await writeFile(resolve(libOut, 'index.mjs'), libJs);
await writeFile(resolve(libOut, 'styles.css'), libCss);
console.log(`Embeddable client -> dist/lib/index.mjs + dist/lib/styles.css`);

// 3. Embeddable Node backend handler library (dist/lib/server.mjs)
await build({
  entryPoints: [resolve(root, 'src/server.ts')],
  outfile: resolve(libOut, 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['zod'],
});
console.log('Embeddable server -> dist/lib/server.mjs');
