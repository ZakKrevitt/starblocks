import { memo, useEffect, useRef } from 'react';
import { ASSETS, assetParts, type Part, type Asset } from '../engine/stage-assets';
import { SETS } from '../engine/stage-sets';

// Tiny orthographic illustrations rendered from the same parts as the stage.
// This needs no remote images or extra WebGL contexts.
type Block = { x: number; y: number; z: number; w: number; d: number; h: number; color: string };
const tints = ['#d7c0a1', '#adbe84', '#879ead', '#cd9578', '#8796a0', '#989caa'];
function blocks(asset?: Asset, index = 0) {
  const items: Block[] = [];
  const put = (parts: Part[], x = 0, y = 0, z = 0, rot = 0) => {
    const c = Math.cos(rot),
      s = Math.sin(rot);
    for (const [dx, dy, dz, w, h, d, color] of parts) {
      items.push({
        x: x + c * dx + s * dz,
        y: y + dy,
        z: z + c * dz - s * dx,
        w: Math.abs(c) * w + Math.abs(s) * d,
        d: Math.abs(c) * d + Math.abs(s) * w,
        h,
        color: color ?? '#d4ba96',
      });
    }
  };
  if (asset) {
    const a = ASSETS[asset];
    put(a.parts.length ? a.parts : [[0, a.h / 2, 0, a.w, a.h, a.d]]);
  } else {
    const { objects, room } = SETS[index].plan.plan;
    put([[0, -0.4, 0, room.width, 0.8, room.depth, tints[index]]]);
    if (!objects.length) {
      for (let i = 2; i < room.width; i += 2) put([[i - room.width / 2, 0.015, 0, 0.08, 0.03, room.depth, '#d6d9dc']]);
      for (let i = 2; i < room.depth; i += 2) put([[0, 0.015, i - room.depth / 2, room.width, 0.03, 0.08, '#d6d9dc']]);
    }
    for (const o of objects)
      put(
        assetParts(o.asset, o.w, o.d, o.h) ?? [[0, 0, 0, o.w, o.h, o.d]],
        o.x - room.width / 2,
        o.z + o.h / 2,
        room.depth / 2 - o.y,
        (o.rot * Math.PI) / 180,
      );
  }
  return items.sort((a, b) => (a.y < 0 ? -1000 : a.x * 0.56 + a.z * 0.84 + a.y * 0.55) - (b.y < 0 ? -1000 : b.x * 0.56 + b.z * 0.84 + b.y * 0.55));
}
// Cache rendered orthographic thumbnails across tab switches so switching back
// to Scene does not re-project and repaint all six starter sets every time.
const rendered = new Map<string, HTMLCanvasElement>();

function renderThumbnail(asset?: Asset, index = 0) {
  const key = asset ? 'a:' + asset : 's:' + index;
  const cached = rendered.get(key);
  if (cached) return cached;
  const off = document.createElement('canvas');
  off.width = asset ? 192 : 360;
  off.height = asset ? 144 : 193;
  const g = off.getContext('2d')!;
  const list = blocks(asset, index);
  const project = (x: number, y: number, z: number) => [x * 0.84 - z * 0.56, (x * 0.56 + z * 0.84) * (asset ? 0.38 : 0.52) - y * 0.89];
  const vertices = list.map(({ x, y, z, w, d, h }) =>
    Array.from({ length: 8 }, (_, i) => project(x + (i & 1 ? 0.5 : -0.5) * w, y + (i & 2 ? 0.5 : -0.5) * h, z + (i & 4 ? 0.5 : -0.5) * d)),
  );
  const points = vertices.flat(),
    xs = points.map((v) => v[0]),
    ys = points.map((v) => v[1]);
  const scale = Math.min(off.width / (Math.max(...xs) - Math.min(...xs)), off.height / (Math.max(...ys) - Math.min(...ys))) * (asset ? 0.9 : 0.94);
  g.translate(off.width / 2, off.height / 2);
  g.scale(scale, scale);
  g.translate(-(Math.min(...xs) + Math.max(...xs)) / 2, -(Math.min(...ys) + Math.max(...ys)) / 2);
  for (const [i, v] of vertices.entries()) {
    const side = (ids: number[], shade: string) => {
      g.beginPath();
      for (const n of ids) g.lineTo(v[n][0], v[n][1]);
      g.closePath();
      g.fillStyle = list[i].color;
      g.fill();
      g.fillStyle = shade;
      g.fill();
    };
    side([1, 5, 7, 3], '#090f3080');
    side([4, 5, 7, 6], '#10163822');
    side([2, 3, 7, 6], '#fff1d72b');
  }
  rendered.set(key, off);
  return off;
}

export const Mini = memo(function Mini({ asset, index = 0 }: { asset?: Asset; index?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current!,
      g = c.getContext('2d')!;
    const source = renderThumbnail(asset, index);
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(source, 0, 0);
  }, [asset, index]);
  return <canvas ref={canvas} width={asset ? 192 : 360} height={asset ? 144 : 193} aria-hidden />;
});
