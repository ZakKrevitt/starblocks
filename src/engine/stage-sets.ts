import { ASSETS, type Asset } from './stage-assets';
import { applyEdits, type StageLook } from './stage-edit';
import { PlanSchema, type Plan, type SceneObject } from './worldshop-plan';
import { DEFAULT_WORLD } from './worldshop';

type Placement = [asset: Asset, x: number, y: number, turn?: number];
type SetSpec = { name: string; summary: string; items: Placement[]; setting?: Plan['setting']; time?: StageLook['time'] };
const width = 22;
const flank = (a: Asset, x: number, ys: number[], turn = 0): Placement[] =>
  ys.flatMap((y): Placement[] => [
    [a, x, y, turn],
    [a, width - x, y, -turn],
  ]);
export const STARTER_SETS: SetSpec[] = [
  {
    name: 'Market street',
    summary: 'A sunny open-air market with striped awnings, trees and a pedestrian lane',
    setting: 'exterior',
    items: [
      ...flank('stall', 6.4, [10, 14, 18, 22], 90),
      ...flank('lamp', 8.2, [12, 20]),
      ...flank('tree', 2.4, [5, 12, 18, 25]),
      ['gate', 11, 24.5],
      ['cart', 14, 15, -30],
      ['box', 8.3, 9],
      ['box', 8.3, 10],
      ['bench', 6, 5],
      ['bench', 16, 5],
      ...flank('tree', 7.3, [2.3]),
      ...flank('tower', 3.8, [2]),
      ['gate', 11, 1.2],
      ...flank('tree', 7.5, [27]),
      ['flags', 11, 12],
      ['flags', 11, 20],
      ...flank('tower', 4, [30]),
    ],
  },
  {
    name: 'Sculpture court',
    summary: 'An open garden court lined with colonnades and low hedges',
    setting: 'exterior',
    time: 'golden',
    items: [
      ...flank('arch', 4.8, [8, 15, 22], 90),
      ...flank('hedge', 6.5, [11, 18, 25], 90),
      ...flank('tree', 2, [4, 9, 14, 19, 24, 29]),
      ['arch', 11, 27],
      ['platform', 11, 19],
      ['stairs', 11, 16],
      ['bench', 15, 10, -90],
      ['bench', 7, 10, 90],
    ],
  },
  {
    name: 'City crossing',
    summary: 'A street crossing between tall buildings, parked vans and street lamps',
    setting: 'semi_outdoor',
    items: [
      ...flank('tower', 2.3, [3, 7, 11, 21, 25, 29]),
      ...flank('lamp', 5.7, [5, 12, 20, 26]),
      ['van', 8, 12],
      ['van', 14, 25, 180],
      ['van', 17, 16, -90],
      ['rail', 15, 12, 90],
      ['rail', 15, 9, 90],
      ...flank('tree', 7, [5, 26]),
    ],
  },
  {
    name: 'Living room',
    summary: 'A spacious loft with a conversation area, bookshelves and a dining table',
    setting: 'interior',
    items: [
      ['sofa', 8, 13, 90],
      ['sofa', 11, 15.5],
      ['table', 11, 13],
      ['chair', 13.5, 12, -70],
      ['screen', 15, 13, -90],
      ['shelf', 6, 15.5],
      ['shelf', 4, 15.5],
      ['table', 16, 7],
      ['chair', 16, 8],
      ['chair', 16, 6, 180],
      ['lamp', 5, 12],
      ['shelf', 18, 15.5],
      ['chair', 5, 7, 45],
    ],
  },
  {
    name: 'Loading bay',
    summary: 'A loading dock with delivery vans, cargo stacks and a raised platform',
    setting: 'semi_outdoor',
    items: [
      ...flank('van', 3.6, [8, 18, 27]),
      ...flank('box', 6.5, [10, 11.2, 12.4, 19, 20.2, 26]),
      ['stairs', 11, 18],
      ['gate', 11, 13],
      ['rail', 8, 17, 90],
      ['rail', 14, 17, 90],
      ['cart', 14, 12],
      ['box', 8, 14],
      ['platform', 11, 21],
    ],
  },
  { name: 'Empty stage', summary: 'An empty soundstage ready for blocking', setting: 'semi_outdoor', items: [] },
];

export function insertProp(plan: Plan, look: StageLook, source: Asset | SceneObject, x: number, y: number, rot = 0) {
  const a = typeof source === 'string' ? ASSETS[source] : source;
  const result = applyEdits(plan, look, [{ op: 'add', label: a.label, category: 'prop', x, y, w: a.w, h: a.h, d: a.d, rot }]);
  const item = result.plan.objects.at(-1)!;
  if (typeof source === 'string') item.asset = 'starblocks_' + source;
  else Object.assign(item, source, { id: item.id, x: item.x, y: item.y });
  return result.plan;
}

export function starterSet(spec: SetSpec) {
  const look = { time: spec.time ?? 'day', weather: 'clear' } as const;
  const base = {
    name: spec.name,
    summary: spec.summary,
    setting: spec.setting ?? ('semi_outdoor' as const),
    room: { width, depth: spec.setting === 'interior' ? 18 : 32, height: 8 },
    time_of_day: look.time,
    palette: ['#e3d2b8', '#cd7956', '#c2b7a3', '#8d9ca4', '#73938c'],
    mood: [],
    notes: [],
    openings: [],
    lights: [],
    objects: [],
    reference_camera: { position: [width / 2, 1, 1.7], look_at: [width / 2, 11, 1.3], lens_mm: 28 },
  };
  let plan = PlanSchema.parse(base);
  if (spec.items.length) {
    const ops = spec.items.map(([type, x, y, rot = 0]) => {
      const a = ASSETS[type];
      return { op: 'add' as const, label: a.label, category: 'prop' as const, x, y, w: a.w, h: a.h, d: a.d, rot };
    });
    plan = applyEdits(plan, look, ops).plan;
    spec.items.forEach(([type], i) => {
      plan.objects[i].asset = 'starblocks_' + type;
    });
  }
  return {
    id: 'starter-' + spec.name.toLowerCase().replaceAll(' ', '-'),
    name: spec.name,
    spec: { ...DEFAULT_WORLD, ...look, setting: plan.setting },
    plan: { plan, heroes: [], basedOn: 'user' as const },
  };
}
export const SETS = STARTER_SETS.map(starterSet);
