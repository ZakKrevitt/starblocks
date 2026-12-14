// A single plan object, with a solid box for each part. Dimensions and offsets are in
// metres in local three.js axes (front is +Z). Keep the same parts for physics and drawing.
export type Part = [x: number, y: number, z: number, width: number, height: number, depth: number, colour?: string];
const wood = '#aa6847',
  cream = '#fff0cb',
  steel = '#3f525b',
  leaf = '#449969',
  glass = '#6b9daf',
  red = '#eb482a';
const pair = (distance: number, fn: (x: number) => Part) => [-distance, distance].map(fn);
const legs = (x: number, z: number, height: number) => [-z, z].flatMap((d) => pair(x, (a) => [a, height / 2, d, 0.09, height, 0.09, wood]));
function asset(label: string, w: number, d: number, h: number, ...parts: Part[]) {
  return { label, w, d, h, parts };
}
export const ASSETS = {
  stall: asset(
    'Market stall',
    3,
    1.7,
    2.7,
    [0, 0.48, 0, 2.8, 0.96, 1.4, wood],
    [0, 0.99, 0, 3, 0.06, 1.5, cream],
    ...legs(1.33, 0.66, 2.45),
    ...Array.from({ length: 9 }, (_, i): Part => [(i - 4) / 3, 2.55, 0, 1 / 3, 0.3, 1.7, i % 2 ? cream : red]),
    ...[-0.89, 0, 0.89].map((x, i): Part => [x, 1.15, 0.26, 0.79, 0.26, 0.7, [leaf, '#eb9d36', red][i]]),
  ),
  flags: asset('Bunting', 6,0.06,3.6,...Array.from({length:15},(_,i):Part=>[(i-7)*0.4,3.02+0.3*((i-7)/7)**2,0,0.32,0.43,0.05,[red,cream,'#157da3','#ffc334'][i%4]]), ...Array.from({length:15},(_,i):Part=>[(i-7)*0.4,3.24+0.3*((i-7)/7)**2,0,0.41,0.035,0.03,steel])),
  cart: asset('Pushcart', 1.8, 1, 1.2, [0, 0.76, 0, 1.8, 0.72, 0.8, red], [0, 1.16, 0, 1.8, 0.08, 1, cream], ...legs(0.7, 0.36, 0.4)),
  gate: asset('Gate', 4, 0.65, 3.8, ...pair(1.71, (x) => [x, 1.62, 0, 0.58, 3.24, 0.65, wood]), [0, 3.52, 0, 4, 0.56, 0.65, red]),
  stairs: asset('Stairs', 2.5, 3, 1.2, ...Array.from({ length: 6 }, (_, i): Part => [0, 0.1 * (i + 1), 1.25 - i * 0.5, 2.5, 0.2 * (i + 1), 0.5])),
  arch: asset('Colonnade', 6, 1, 4.5, ...[-2.65, 0, 2.65].map((x): Part => [x, 2, 0, 0.7, 4, 0.7, cream]), [0, 4.25, 0, 6, 0.5, 1, cream]),
  wall: asset('Wall', 3, 0.25, 2.8),
  block: asset('Block', 1, 1, 1),
  platform: asset('Platform', 4, 3, 0.25),
  rail: asset(
    'Railing',
    3,
    0.14,
    1.1,
    ...[-1.43, 0, 1.43].map((x): Part => [x, 0.5, 0, 0.12, 1, 0.12, steel]),
    [0, 1.05, 0, 3, 0.1, 0.14, steel],
    [0, 0.55, 0, 3, 0.06, 0.09, steel],
  ),
  tree: asset('Tree', 2.6, 2.6, 4.4, [0, 1.3, 0, 0.38, 2.6, 0.38, wood], [0, 2.8, 0, 2.6, 1.6, 2.6, leaf], [0.16, 4, 0, 1.55, 0.8, 1.5, '#7f9952']),
  hedge: asset('Hedge', 2, 0.75, 1.15, [0, 0.22, 0, 2, 0.44, 0.75, wood], [0, 0.8, 0, 1.92, 0.7, 0.7, leaf]),
  lamp: asset('Street lamp', 0.55, 0.55, 3.6, [0, 1.5, 0, 0.12, 3, 0.12, steel], [0, 3.25, 0, 0.46, 0.5, 0.46, cream], [0, 3.55, 0, 0.55, 0.1, 0.55, steel]),
  bench: asset('Bench', 2, 0.65, 0.98, ...legs(0.82, 0.22, 0.45), [0, 0.5, 0, 2, 0.1, 0.65, wood], [0, 0.765, -0.27, 2, 0.43, 0.11, wood]),
  table: asset('Table', 1.8, 1, 0.8, ...legs(0.78, 0.38, 0.7), [0, 0.75, 0, 1.8, 0.1, 1, wood]),
  chair: asset('Chair', 0.55, 0.58, 0.98, ...legs(0.21, 0.21, 0.42), [0, 0.46, 0, 0.55, 0.08, 0.58, wood], [0, 0.74, -0.24, 0.55, 0.48, 0.1, wood]),
  sofa: asset('Sofa', 2.5, 1, 0.95, [0, 0.24, 0, 2.5, 0.48, 1], [0, 0.715, -0.37, 2.5, 0.47, 0.26], ...pair(1.12, (x) => [x, 0.6, 0.13, 0.26, 0.24, 0.74])),
  shelf: asset(
    'Bookshelf',
    1.5,
    0.45,
    2.2,
    ...pair(0.71, (x) => [x, 1.1, 0, 0.08, 2.2, 0.45, wood]),
    ...[0.04, 0.57, 1.1, 1.63, 2.16].map((y): Part => [0, y, 0, 1.34, 0.08, 0.45, wood]),
  ),
  box: asset('Crate', 1.1, 1, 1, [0, 0.5, 0, 1.1, 1, 0.92, wood], ...pair(0.42, (x) => [x, 0.5, 0, 0.1, 1, 1, cream])),
  van: asset(
    'Van',
    2,
    4.6,
    2.4,
    [0, 1.06, 0, 2, 1.4, 4.6, cream],
    [0, 2.08, -0.5, 2, 0.64, 3.6, cream],
    [0, 1.8, 1.53, 1.92, 0.78, 0.46, glass],
    ...[-0.82, 0.82].flatMap((x) => pair(1.55, (z) => [x, 0.32, z, 0.36, 0.64, 0.64, steel])),
  ),
  tower: asset('Building', 4, 4, 7, [0, 3.5, 0, 4, 7, 3.9], ...[1.75, 4, 6].map((y): Part => [0, y, 1.965, 3.3, 0.94, 0.07, glass])),
  screen: asset('Screen', 3, 0.4, 2.3, [0, 1.4, 0, 3, 1.8, 0.2, steel], [0, 1.4, 0.12, 2.8, 1.6, 0.04, glass], ...pair(1, (x) => [x, 0.25, 0, 0.1, 0.5, 0.4, steel])),
  standin: asset('Extra', 0.5, 0.35, 1.75, [0, 1, 0, 0.5, 0.78, 0.35], [0, 1.57, 0, 0.32, 0.36, 0.32], ...pair(0.13, (x) => [x, 0.305, 0, 0.18, 0.61, 0.27])),
};
export type Asset = keyof typeof ASSETS;
export const ASSET_KEYS = Object.keys(ASSETS) as Asset[];
// Simplify the silhouette before drawing and collision generation. Keep
// openings, steps and load-bearing surfaces at the original measurements.
const plainParts: Partial<Record<Asset, Part[]>> = {
  stall: [[0, 0.51, 0, 3, 1.02, 1.5], ...legs(1.33,0.66,2.45).map(([x,y,z,w,h,d]):Part => [x,y,z,w,h,d]), [0,2.55,0,3,0.3,1.7,'#8ca7b6']],
  flags: [
    [0,3.54,0,5.6,0.04,0.04,'#84929d'],
    ...[-2.2,-1.1,0,1.1,2.2].map((x): Part => [x,3.31,0,0.5,0.44,0.05,'#acbccc']),
  ],
  box: [[0,0.5,0,1.1,1,1]],
  tower: [[0,3.5,0,4,7,4]],
  tree: [[0,1.3,0,0.38,2.6,0.38], [0,3.2,0,2.6,2.4,2.6,'#95b3aa']],
  hedge: [[0,0.575,0,2,1.15,0.75,'#95b3aa']],
  shelf: [[0,1.1,0,1.5,2.2,0.45]],
  van: ASSETS.van.parts.filter((part) => part[6] !== glass),
  screen: ASSETS.screen.parts.filter((part) => part[6] !== glass),
};
// A namespaced key keeps library shapes distinct from similarly named WorldShop assets.
export function assetParts(key: string, w: number, d: number, h: number, plain = false): Part[] | undefined {
  if (!key.startsWith('starblocks_')) return;
  const name = key.slice(8);
  if (!Object.hasOwn(ASSETS, name)) return;
  const a = ASSETS[name as Asset];
  const custom = plain && plainParts[name as Asset];
  const parts = custom || a.parts;
  if (!parts.length) return;
  return parts.map(([x, y, z, b, c, e, tint]) => [(x * w) / a.w, (y / a.h - 0.5) * h, (z * d) / a.d, (b * w) / a.w, (c * h) / a.h, (e * d) / a.d, plain && (!custom || name === 'van' || name === 'screen') ? undefined : tint]);
}
