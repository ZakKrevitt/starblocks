// MachineShop: a robot built from choices (body plan, scale, mechanisms, colours, style), the way a
// game's character creator works. The choices are a typed MachineSpec; buildMachinePrompts turns it
// into the first reference images the AnyMachine pipeline needs (github.com/apekshik/anymachine):
// a concept and a clean turnaround for machines built from references, or a mesh-ready hero image
// (and an optional pose sheet) for machines rigged from a generated mesh. The spec is the only input
// to the prompts. Spec: docs/prd/machineshop.md.

import { z } from 'zod';
import { ids, lineFor, oneLine, pick, sentence, type Choice, type Normalize, type Swatch } from './shop-spec';

export type { Choice, Swatch };
const NUMBER_WORDS = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT'];

// ---- Options -------------------------------------------------------------------------------

export const OUTPUTS = [
  { id: 'kit', name: 'Reference kit', phrase: 'concept and turnaround' },
  { id: 'mesh', name: 'Mesh-ready image', phrase: 'hero image for image-to-3D' },
] as const satisfies readonly Choice[];
export type Output = (typeof OUTPUTS)[number]['id'];

export type Locomotion = 'legs' | 'wheels' | 'tracks' | 'segments' | 'rotors' | 'base';
type PlanDefaults = {
  legs: number;
  joints: 2 | 3;
  knees: Knee;
  feet: Foot;
  arms: Arms;
  hands: Hands;
  head: Head;
  build: BuildId;
  carry: Carry;
};
export type BodyPlan = Choice & {
  locomotion: Locomotion;
  /** Leg counts this plan allows; the first is its default. Empty for machines without legs. */
  legCounts: readonly number[];
  /** Tall machines get a portrait hero image so nothing is cropped. */
  tall: boolean;
  /** How the scale is measured: height for walkers and arms, length or span for the rest. */
  measure: 'tall' | 'long' | 'across';
  defaults: PlanDefaults;
};

const LEGGED = { feet: 'pads', hands: 'claws', build: 'balanced', carry: 'mid' } as const;
export const BODY_PLANS = [
  {
    id: 'biped',
    name: 'Biped mecha',
    phrase: 'two-legged walking mecha with an upright torso',
    locomotion: 'legs',
    legCounts: [2],
    tall: true,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 2, joints: 3, knees: 'forward', arms: 'two', head: 'wedge', carry: 'high' },
  },
  {
    id: 'quadruped',
    name: 'Quadruped',
    phrase: 'four-legged walking robot with a horizontal body, like a large dog or a mule',
    locomotion: 'legs',
    legCounts: [4],
    tall: false,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 4, joints: 3, knees: 'forward', arms: 'none', head: 'sensor-cluster' },
  },
  {
    id: 'hexapod',
    name: 'Hexapod',
    phrase: 'six-legged walking robot with a low flat body, like a beetle',
    locomotion: 'legs',
    legCounts: [6],
    tall: false,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 6, joints: 3, knees: 'splayed', feet: 'claws', arms: 'none', head: 'sensor-cluster', carry: 'low' },
  },
  {
    id: 'spider',
    name: 'Spider (8 legs)',
    phrase: 'eight-legged spider robot with a compact round body',
    locomotion: 'legs',
    legCounts: [8],
    tall: false,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 8, joints: 3, knees: 'splayed', feet: 'claws', arms: 'none', head: 'sensor-cluster', build: 'slender', carry: 'low' },
  },
  {
    id: 'stalker',
    name: 'Stalker',
    phrase: 'very tall, thin walking machine on long stilt legs, like a heron or a water strider, with a compact body carried high',
    locomotion: 'legs',
    legCounts: [4, 2, 3],
    tall: true,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 4, joints: 3, knees: 'forward', feet: 'claws', arms: 'two', head: 'wedge', build: 'slender', carry: 'high' },
  },
  {
    id: 'tripod',
    name: 'Tripod',
    phrase: 'three-legged walking machine with a rounded body carried on top',
    locomotion: 'legs',
    legCounts: [3],
    tall: true,
    measure: 'tall',
    defaults: { ...LEGGED, legs: 3, joints: 2, knees: 'splayed', arms: 'two', hands: 'gripper', head: 'dome', carry: 'high' },
  },
  {
    id: 'rover',
    name: 'Wheeled rover',
    phrase: 'wheeled rover on exactly SIX wheels, three on each side, on rocker suspension',
    locomotion: 'wheels',
    legCounts: [],
    tall: false,
    measure: 'long',
    defaults: { legs: 0, joints: 2, knees: 'none', feet: 'none', arms: 'two', hands: 'gripper', head: 'sensor-cluster', build: 'balanced', carry: 'mid' },
  },
  {
    id: 'tracked',
    name: 'Tracked',
    phrase: 'tracked machine on exactly TWO continuous tank tracks, one on each side',
    locomotion: 'tracks',
    legCounts: [],
    tall: false,
    measure: 'long',
    defaults: { legs: 0, joints: 2, knees: 'none', feet: 'none', arms: 'two', hands: 'gripper', head: 'sensor-cluster', build: 'heavy', carry: 'mid' },
  },
  {
    id: 'serpent',
    name: 'Serpent',
    phrase: 'segmented serpent robot: a long chain of about twelve armoured segments linked by joints, with no legs',
    locomotion: 'segments',
    legCounts: [],
    tall: false,
    measure: 'long',
    defaults: { legs: 0, joints: 2, knees: 'none', feet: 'none', arms: 'none', hands: 'none', head: 'wedge', build: 'slender', carry: 'low' },
  },
  {
    id: 'drone',
    name: 'Drone',
    phrase: 'flying drone lifted by exactly FOUR rotors on short arms, one at each corner, with no legs',
    locomotion: 'rotors',
    legCounts: [],
    tall: false,
    measure: 'across',
    defaults: { legs: 0, joints: 2, knees: 'none', feet: 'none', arms: 'none', hands: 'none', head: 'sensor-cluster', build: 'slender', carry: 'mid' },
  },
  {
    id: 'arm-rig',
    name: 'Arm rig',
    phrase: 'industrial manipulator: ONE articulated robot arm with a shoulder, an elbow and a wrist, mounted on a fixed base',
    locomotion: 'base',
    legCounts: [],
    tall: true,
    measure: 'tall',
    defaults: { legs: 0, joints: 2, knees: 'none', feet: 'none', arms: 'none', hands: 'gripper', head: 'none', build: 'balanced', carry: 'mid' },
  },
] as const satisfies readonly BodyPlan[];
export type BodyPlanId = (typeof BODY_PLANS)[number]['id'];

export const KNEES = [
  {
    id: 'forward',
    name: 'Forward',
    phrase:
      'every knee bends FORWARD: the knee joint points toward the front of the machine, like a human knee, never backward like a bird',
  },
  {
    id: 'backward',
    name: 'Backward',
    phrase: 'every knee bends BACKWARD: the knee joint points toward the rear of the machine, like a bird or a dog’s hind leg',
  },
  {
    id: 'splayed',
    name: 'Splayed',
    phrase:
      'the legs are splayed outward like an insect’s: each leg rises up and out from the body to a high knee, then bends down to the ground',
  },
  { id: 'none', name: 'None', phrase: '' },
] as const satisfies readonly Choice[];
export type Knee = (typeof KNEES)[number]['id'];

export const FEET = [
  { id: 'pads', name: 'Pads', phrase: 'flat round rubber foot pads' },
  { id: 'hooves', name: 'Hooves', phrase: 'solid hoof-like feet' },
  { id: 'claws', name: 'Three-toed claws', phrase: 'small pointed three-toed claw feet' },
  { id: 'wheels', name: 'Wheels', phrase: 'a small powered wheel at the end of each leg' },
  { id: 'none', name: 'None', phrase: '' },
] as const satisfies readonly Choice[];
export type Foot = (typeof FEET)[number]['id'];

export const ARMS = [
  { id: 'none', name: 'None', phrase: 'no arms' },
  { id: 'two', name: 'Two', phrase: 'exactly TWO manipulator arms, one on each side, each with a shoulder, an elbow and a wrist' },
  { id: 'four', name: 'Four', phrase: 'exactly FOUR manipulator arms, two on each side, each with a shoulder, an elbow and a wrist' },
  { id: 'tool', name: 'Tool arms', phrase: 'exactly TWO short tool arms, one on each side, each ending in a mounted tool' },
] as const satisfies readonly Choice[];
export type Arms = (typeof ARMS)[number]['id'];

export const HANDS = [
  { id: 'claws', name: 'Three-finger claws', phrase: 'three-fingered clawed hands with slender jointed fingers', one: 'a three-fingered claw' },
  { id: 'gripper', name: 'Parallel gripper', phrase: 'two-jaw parallel grippers', one: 'a two-jaw parallel gripper' },
  { id: 'tool', name: 'Tool head', phrase: 'tool heads (a drill and a cutting disc)', one: 'a tool head with a drill' },
  { id: 'none', name: 'None', phrase: '', one: '' },
] as const satisfies readonly (Choice & { one: string })[];
export type Hands = (typeof HANDS)[number]['id'];

export const HEADS = [
  { id: 'none', name: 'None', phrase: 'no head: the sensors sit flush in the front of the body' },
  { id: 'wedge', name: 'Wedge', phrase: 'a small, flat, elongated wedge-shaped head on a short neck' },
  { id: 'dome', name: 'Dome', phrase: 'a smooth rounded dome head' },
  { id: 'sensor-cluster', name: 'Sensor cluster', phrase: 'a compact sensor cluster at the front instead of a head' },
  { id: 'cockpit', name: 'Pilot cockpit', phrase: 'an enclosed pilot cockpit with a tinted canopy, no pilot visible' },
  { id: 'face', name: 'Face', phrase: 'a simple robot face plate with two round eye lenses' },
] as const satisfies readonly Choice[];
export type Head = (typeof HEADS)[number]['id'];

export const SENSOR_LIGHTS = [
  { id: 'blue', name: 'Blue', hex: '#3b82f6' },
  { id: 'cyan', name: 'Cyan', hex: '#22c7d8' },
  { id: 'white', name: 'White', hex: '#f4f6f8' },
  { id: 'amber', name: 'Amber', hex: '#f0a020' },
  { id: 'green', name: 'Green', hex: '#3ccb6c' },
  { id: 'red', name: 'Red', hex: '#e0322c' },
] as const satisfies readonly Swatch[];
export type SensorLight = (typeof SENSOR_LIGHTS)[number]['id'];

export type Scale = Choice & { metres: number; joint: string; figure: string; beside: string };
export const SCALES = [
  {
    id: 'desk',
    name: 'Desk toy',
    phrase: 'a desk-sized robot',
    metres: 0.3,
    joint: '2 to 3 cm',
    figure: 'it stands on a desk and reaches only to the person’s hand when their arm hangs down',
    beside: 'it is small enough to stand on a desk beside the person',
  },
  {
    id: 'pet',
    name: 'Pet',
    phrase: 'a pet-sized robot',
    metres: 0.7,
    joint: '5 to 8 cm',
    figure: 'it reaches about to the person’s knee',
    beside: 'it is about the size of a large dog beside the person',
  },
  {
    id: 'human',
    name: 'Human',
    phrase: 'a human-sized robot',
    metres: 1.8,
    joint: '10 to 15 cm',
    figure: 'it is about the same height as the person',
    beside: 'it is about the person’s own size',
  },
  {
    id: 'vehicle',
    name: 'Vehicle',
    phrase: 'a vehicle-sized machine',
    metres: 4,
    joint: '30 to 45 cm',
    figure: 'it is a little more than twice the person’s height',
    beside: 'it is about the size of a truck beside the person',
  },
  {
    id: 'building',
    name: 'Building',
    phrase: 'a building-sized machine',
    metres: 12,
    joint: '0.8 to 1.2 m',
    figure: 'the person reaches only to its lower shin',
    beside: 'it is as big as a house beside the person',
  },
  {
    id: 'titan',
    name: 'Titan',
    phrase: 'a giant machine',
    metres: 30,
    joint: '1.5 to 2.5 m',
    figure: 'the person reaches only to its ankle',
    beside: 'the person is tiny beside it, smaller than one of its joints',
  },
] as const satisfies readonly Scale[];
export type ScaleId = (typeof SCALES)[number]['id'];

export const BUILDS = [
  { id: 'slender', name: 'Slender', phrase: 'slender, lightweight proportions with thin limbs' },
  { id: 'balanced', name: 'Balanced', phrase: 'balanced proportions' },
  { id: 'heavy', name: 'Heavy', phrase: 'heavy, armoured proportions with thick limbs' },
] as const satisfies readonly Choice[];
export type BuildId = (typeof BUILDS)[number]['id'];

export const CARRIES = [
  { id: 'low', name: 'Low', phrase: 'the body is carried low, close to the ground' },
  { id: 'mid', name: 'Mid', phrase: 'the body is carried at mid height' },
  { id: 'high', name: 'High', phrase: 'the body is carried high, at about three quarters of the total height' },
] as const satisfies readonly Choice[];
export type Carry = (typeof CARRIES)[number]['id'];

export const MECHANISMS = [
  { id: 'hydraulics', name: 'Hydraulic pistons', phrase: 'hydraulic pistons along the limbs' },
  { id: 'tendons', name: 'Cable tendons', phrase: 'thin cable tendons running along the limbs' },
  { id: 'servos', name: 'Exposed servos', phrase: 'exposed servo motors at the joints' },
  { id: 'shells', name: 'Armour shells', phrase: 'armour shells over a visible inner frame' },
  { id: 'gears', name: 'Visible gears', phrase: 'visible gears in the joints' },
  { id: 'vents', name: 'Cooling vents', phrase: 'slotted cooling vents on the body' },
] as const satisfies readonly Choice[];
export type Mechanism = (typeof MECHANISMS)[number]['id'];

export const MATERIALS = [
  { id: 'ceramic', name: 'Ceramic over carbon', phrase: 'smooth ceramic armour shells with fine panel seams over a dark carbon frame' },
  { id: 'steel', name: 'Painted steel', phrase: 'painted steel panels with bolted seams' },
  { id: 'cast', name: 'Industrial cast metal', phrase: 'heavy industrial cast metal parts with machined faces' },
  { id: 'plastic', name: 'Toy plastic', phrase: 'smooth moulded plastic parts with rounded edges' },
  { id: 'composite', name: 'Military composite', phrase: 'faceted military composite armour plates' },
] as const satisfies readonly Choice[];
export type Material = (typeof MATERIALS)[number]['id'];

export const PAINTS = [
  { id: 'white', name: 'Factory white', hex: '#efeee9' },
  { id: 'arctic', name: 'Arctic grey', hex: '#c6cbd0' },
  { id: 'grey', name: 'Mid grey', hex: '#8d9196' },
  { id: 'gunmetal', name: 'Gunmetal', hex: '#4a4f55' },
  { id: 'graphite', name: 'Graphite', hex: '#2b2d31' },
  { id: 'black', name: 'Black', hex: '#161616' },
  { id: 'yellow', name: 'Hazard yellow', hex: '#f2c230' },
  { id: 'orange', name: 'Safety orange', hex: '#e8742a' },
  { id: 'red', name: 'Racing red', hex: '#c8312c' },
  { id: 'blue', name: 'Racing blue', hex: '#1f4fbf' },
  { id: 'olive', name: 'Olive drab', hex: '#5b6236' },
  { id: 'sand', name: 'Sand', hex: '#c7b48a' },
] as const satisfies readonly Swatch[];
export type Paint = (typeof PAINTS)[number]['id'];

export const SCHEMES = [
  { id: 'factory', name: 'Factory white', colours: ['white', 'graphite', 'grey'] },
  { id: 'hazard', name: 'Hazard yellow and black', colours: ['yellow', 'black', 'gunmetal'] },
  { id: 'military', name: 'Military olive', colours: ['olive', 'sand', 'black'] },
  { id: 'racing', name: 'Racing livery', colours: ['blue', 'white', 'red'] },
  { id: 'arctic', name: 'Arctic grey', colours: ['arctic', 'white', 'orange'] },
  { id: 'custom', name: 'Custom', colours: ['white', 'graphite', 'grey'] },
] as const satisfies readonly { id: string; name: string; colours: readonly [Paint, Paint, Paint] }[];
export type Scheme = (typeof SCHEMES)[number]['id'];

export const WEARS = [
  { id: 'clean', name: 'Factory clean', phrase: 'factory clean and new' },
  { id: 'used', name: 'Used', phrase: 'used: light scuffs and dust on the lower limbs' },
  { id: 'weathered', name: 'Weathered', phrase: 'weathered: chipped paint, grime and streaks of rust' },
  { id: 'overgrown', name: 'Overgrown', phrase: 'long abandoned and overgrown, with moss and hanging vines' },
] as const satisfies readonly Choice[];
export type Wear = (typeof WEARS)[number]['id'];

export const STYLES = [
  { id: 'industrial', name: 'Grounded industrial', phrase: 'grounded, believable industrial engineering, every part physically plausible' },
  { id: 'sleek', name: 'Sleek sci-fi', phrase: 'sleek, minimal science-fiction design with smooth continuous surfaces' },
  { id: 'anime', name: 'Anime mecha', phrase: 'Japanese anime mecha design with crisp angular armour' },
  { id: 'retro', name: 'Retro sci-fi', phrase: '1950s retro science-fiction design with rounded forms and rivets' },
  { id: 'bio', name: 'Biomechanical', phrase: 'biomechanical design with organic, bone-like curves in the mechanical parts' },
  { id: 'lowpoly', name: 'Low-poly game', phrase: 'low-poly video game design with large flat facets' },
] as const satisfies readonly Choice[];
export type Style = (typeof STYLES)[number]['id'];
/** The house style (styles/styles.json) that shows each design language by its cover in the Library pop-up. */
export const STYLE_HOUSE: Record<Style, string> = {
  industrial: 'Grounded industrial',
  sleek: 'Sleek sci-fi',
  anime: 'Anime mecha',
  retro: 'Retro sci-fi',
  bio: 'Biomechanical',
  lowpoly: 'Low-poly',
};

export const SETTINGS = [
  { id: 'studio', name: 'None (studio)', phrase: 'a plain studio with a seamless light grey backdrop' },
  { id: 'desert', name: 'Desert', phrase: 'a wide open desert of sand and rock at golden hour' },
  { id: 'forest', name: 'Forest', phrase: 'a misty forest clearing' },
  { id: 'city', name: 'City street', phrase: 'a city street with buildings and parked cars' },
  { id: 'factory', name: 'Factory floor', phrase: 'a large factory floor with gantries and work lights' },
  { id: 'shore', name: 'Ocean shore', phrase: 'a rocky ocean shore under an overcast sky' },
] as const satisfies readonly Choice[];
export type Setting = (typeof SETTINGS)[number]['id'];

export const GAITS = [
  { id: 'graceful', name: 'Graceful', phrase: 'graceful and light-footed' },
  { id: 'heavy', name: 'Heavy', phrase: 'heavy and deliberate' },
  { id: 'skittish', name: 'Skittish', phrase: 'skittish and quick' },
  { id: 'steady', name: 'Steady', phrase: 'steady and patient' },
] as const satisfies readonly Choice[];
export type Gait = (typeof GAITS)[number]['id'];

// ---- The spec ------------------------------------------------------------------------------

export const EXTRA_MAX = 300;

export const MachineSpecSchema = z.object({
  version: z.literal(1),
  output: z.enum(ids(OUTPUTS)),
  plan: z.enum(ids(BODY_PLANS)),
  legs: z.object({
    count: z.number().int().min(0).max(8),
    joints: z.union([z.literal(2), z.literal(3)]),
    knees: z.enum(ids(KNEES)),
    feet: z.enum(ids(FEET)),
  }),
  arms: z.enum(ids(ARMS)),
  hands: z.enum(ids(HANDS)),
  head: z.enum(ids(HEADS)),
  sensorLight: z.enum(ids(SENSOR_LIGHTS)),
  scale: z.enum(ids(SCALES)),
  build: z.enum(ids(BUILDS)),
  carry: z.enum(ids(CARRIES)),
  mechanisms: z.array(z.enum(ids(MECHANISMS))).max(MECHANISMS.length),
  material: z.enum(ids(MATERIALS)),
  scheme: z.enum(ids(SCHEMES)),
  colours: z.object({
    primary: z.enum(ids(PAINTS)),
    secondary: z.enum(ids(PAINTS)),
    accent: z.enum(ids(PAINTS)),
  }),
  wear: z.enum(ids(WEARS)),
  style: z.enum(ids(STYLES)),
  setting: z.enum(ids(SETTINGS)),
  gait: z.enum(ids(GAITS)),
  poseSheet: z.boolean(),
  extra: z.string().max(EXTRA_MAX),
});
export type MachineSpec = z.infer<typeof MachineSpecSchema>;

export const planOf = (spec: Pick<MachineSpec, 'plan'>): BodyPlan => pick(BODY_PLANS, spec.plan);
export const hasLegs = (spec: Pick<MachineSpec, 'plan'>) => planOf(spec).locomotion === 'legs';
/** Hands apply when there are arms, or when the machine is an arm. */
export const hasHands = (spec: Pick<MachineSpec, 'plan' | 'arms'>) => spec.arms !== 'none' || spec.plan === 'arm-rig';

/** The spec a body plan starts from: its own defaults over the shared choices of `base`. */
export function applyPlan(base: MachineSpec, plan: BodyPlanId): MachineSpec {
  const d = pick(BODY_PLANS, plan).defaults;
  return normalizeSpec({
    ...base,
    plan,
    legs: { count: d.legs, joints: d.joints, knees: d.knees, feet: d.feet },
    arms: d.arms,
    hands: d.hands,
    head: d.head,
    build: d.build,
    carry: d.carry,
  });
}

/**
 * Fixes impossible combinations instead of sending them: a machine without legs has no leg count,
 * knees or feet; a legged machine always has knees and feet; a leg count the plan does not allow
 * goes back to the plan's own; hands follow arms; a colour scheme preset owns its colours; the
 * extra details are one plain line.
 */
export function normalizeSpec(spec: MachineSpec, mode?: Normalize): MachineSpec {
  const plan = planOf(spec);
  const d = plan.defaults;
  const s: MachineSpec = {
    ...spec,
    legs: { ...spec.legs },
    colours: { ...spec.colours },
    mechanisms: MECHANISMS.map((m) => m.id).filter((id) => spec.mechanisms.includes(id)),
    extra: lineFor(mode)(spec.extra).slice(0, EXTRA_MAX),
  };
  if (plan.locomotion === 'legs') {
    if (!plan.legCounts.includes(s.legs.count)) s.legs.count = plan.legCounts[0];
    if (s.legs.knees === 'none') s.legs.knees = d.knees;
    if (s.legs.feet === 'none') s.legs.feet = d.feet;
  } else {
    s.legs = { count: 0, joints: d.joints, knees: 'none', feet: 'none' };
    s.carry = d.carry;
  }
  if (s.plan === 'arm-rig') s.arms = 'none';
  if (!hasHands(s)) s.hands = 'none';
  else if (s.hands === 'none') s.hands = d.hands === 'none' ? 'gripper' : d.hands;
  if (s.scheme !== 'custom') {
    const [primary, secondary, accent] = pick(SCHEMES, s.scheme).colours;
    s.colours = { primary, secondary, accent };
  }
  return s;
}

export const DEFAULT_SPEC: MachineSpec = applyPlan(
  {
    version: 1,
    output: 'kit',
    plan: 'quadruped',
    legs: { count: 4, joints: 3, knees: 'forward', feet: 'pads' },
    arms: 'none',
    hands: 'none',
    head: 'sensor-cluster',
    sensorLight: 'blue',
    scale: 'vehicle',
    build: 'balanced',
    carry: 'mid',
    mechanisms: ['hydraulics', 'shells'],
    material: 'ceramic',
    scheme: 'factory',
    colours: { primary: 'white', secondary: 'graphite', accent: 'grey' },
    wear: 'used',
    style: 'industrial',
    setting: 'factory',
    gait: 'steady',
    poseSheet: false,
    extra: '',
  },
  'quadruped',
);

/** Validates untrusted JSON (a request body, an uploaded machine_spec.json) and fixes it. */
export function parseSpec(input: unknown): MachineSpec {
  return normalizeSpec(MachineSpecSchema.parse(input));
}

/** A coherent random machine, for the dice. `rand` is injectable so tests are repeatable. */
export function randomSpec(rand: () => number = Math.random, base: MachineSpec = DEFAULT_SPEC): MachineSpec {
  const one = <T extends { id: string }>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length].id;
  const plan = one(BODY_PLANS) as BodyPlanId;
  const s = applyPlan(base, plan);
  const p = pick(BODY_PLANS, plan);
  // Flying and desk-sized machines stay small; walkers on stilts stay big.
  const scales: ScaleId[] =
    plan === 'drone' ? ['desk', 'pet', 'human'] : plan === 'stalker' ? ['vehicle', 'building', 'titan'] : SCALES.map((x) => x.id);
  return normalizeSpec({
    ...s,
    legs: p.locomotion === 'legs' ? { ...s.legs, count: p.legCounts[Math.floor(rand() * p.legCounts.length) % p.legCounts.length] } : s.legs,
    sensorLight: one(SENSOR_LIGHTS.filter((x) => x.id !== 'red')) as SensorLight,
    scale: scales[Math.floor(rand() * scales.length) % scales.length],
    mechanisms: MECHANISMS.filter(() => rand() < 0.35).map((m) => m.id),
    material: one(MATERIALS) as Material,
    scheme: one(SCHEMES.filter((x) => x.id !== 'custom')) as Scheme,
    wear: one(WEARS) as Wear,
    style: one(STYLES) as Style,
    setting: one(SETTINGS) as Setting,
    gait: one(GAITS) as Gait,
    extra: '',
  });
}

// ---- Prompts -------------------------------------------------------------------------------

export type ImageKind = 'concept' | 'concept_front' | 'concept_side' | 'concept_head' | 'turnaround' | 'hero' | 'poses';
/** Crops of the concept sheet, cut where the director finds them; never drawn on their own. */
export const CONCEPT_CROPS = ['concept_front', 'concept_side', 'concept_head'] as const;
export type ConceptCrop = (typeof CONCEPT_CROPS)[number];
/** AnyMachine's (fal's) size names, and the aspect ratio each one stands for. */
export const SIZES = { landscape_16_9: '16:9', portrait_4_3: '3:4', portrait_16_9: '9:16', square_hd: '1:1' } as const;
export type SizeName = keyof typeof SIZES;
export type MachineAspect = (typeof SIZES)[SizeName];

/**
 * What the director adds after reading approved images: notes on the design (shared by every
 * image) and notes for one image. They are appended after the fixed rules, never mixed into them,
 * so the rules (scale, counts, knees, background, no labels) always reach the model unchanged.
 */
export const DirectorAdditionsSchema = z.object({
  design: z.string().max(1500).default(''),
  images: z
    .object({
      concept: z.string().max(800).optional(),
      concept_front: z.string().max(800).optional(),
      concept_side: z.string().max(800).optional(),
      concept_head: z.string().max(800).optional(),
      turnaround: z.string().max(800).optional(),
      hero: z.string().max(800).optional(),
      poses: z.string().max(800).optional(),
    })
    .default({}),
});
export type DirectorAdditions = z.infer<typeof DirectorAdditionsSchema>;
export const NO_ADDITIONS: DirectorAdditions = { design: '', images: {} };

export type MachineImage = {
  kind: ImageKind;
  /** File name in the AnyMachine folder layout, relative to the jobs file. */
  out: string;
  /** Earlier images of this output sent as references, in order (image 1, image 2). */
  refs: ImageKind[];
  size: SizeName;
  aspect: (typeof SIZES)[SizeName];
  /** The job prompt, without the shared prefix: the fixed job rules, then any director notes. */
  prompt: string;
  /** The fixed job rules alone. */
  rules: string;
  /** prefix + blank line + prompt: exactly what AnyMachine's edit script sends. */
  full: string;
};
export type MachinePrompts = {
  output: Output;
  /** The shared prefix: the fixed machine description, then any director notes on the design. */
  prefix: string;
  /** The fixed machine description alone. */
  rules: string;
  images: MachineImage[];
};

export const IMAGE_FILES: Record<ImageKind, string> = {
  concept: 'refs/concept_sheet.png',
  concept_front: 'refs/concept_front.png',
  concept_side: 'refs/concept_side.png',
  concept_head: 'refs/concept_head.png',
  turnaround: 'refs/turnaround.png',
  hero: 'refs/hero.png',
  poses: 'refs/pose_sheet.png',
};
/**
 * Generate makes this many concept variations from the same spec, and the user picks one. Each is a
 * concept sheet that paints the machine twice, from the front and in side profile, like the repo's
 * concept_sheet; its front, side and head are then cropped out of it (concept_front, concept_side,
 * concept_head). One painting keeps the two angles the same machine, which two separate drawings
 * did not: the image models redrew the first camera angle instead of turning the machine (2026-11-23).
 */
export const CONCEPT_VARIATIONS = 2;

export const IMAGE_NAMES: Record<ImageKind, string> = {
  concept: 'Concept',
  concept_front: 'Concept, front',
  concept_side: 'Concept, side',
  concept_head: 'Concept, head',
  turnaround: 'Turnaround',
  hero: 'Hero image',
  poses: 'Pose sheet',
};

const paint = (id: string) => pick(PAINTS, id).name.toLowerCase();
const metres = (m: number) => `${m} m`;

function legsLine(s: MachineSpec) {
  const plan = planOf(s);
  if (plan.locomotion !== 'legs') return '';
  const n = s.legs.count;
  const word = NUMBER_WORDS[n] ?? String(n);
  const layout: Record<number, string> = {
    2: 'one on each side',
    3: 'evenly spaced around the body',
    4: 'a front pair and a rear pair, two on each side',
    6: 'three on each side',
    8: 'four on each side',
  };
  const joints =
    s.legs.joints === 3
      ? 'THREE joints: a hip at the body, a knee about half way down and an ankle above the foot'
      : 'TWO joints: a hip at the body and one knee about half way down';
  return [
    `Legs: exactly ${word} legs (${layout[n] ?? 'evenly spaced'}), no more and no fewer; count them.`,
    `Each leg has ${joints}.`,
    sentence(pick(KNEES, s.legs.knees).phrase),
    `Feet: ${pick(FEET, s.legs.feet).phrase}.`,
  ].join(' ');
}

function armsLine(s: MachineSpec) {
  if (s.plan === 'arm-rig') return `End effector: ${pick(HANDS, s.hands).one}.`;
  if (s.arms === 'none') return 'Arms: none.';
  return `Arms: ${pick(ARMS, s.arms).phrase}, ending in ${pick(HANDS, s.hands).phrase}.`;
}

/** What the machine is: shared by every image of an output, so they all describe one machine. */
export function machinePrefix(spec: MachineSpec, output: Output = spec.output) {
  const s = normalizeSpec(spec);
  const plan = planOf(s);
  const scale = pick(SCALES, s.scale);
  const light = pick(SENSOR_LIGHTS, s.sensorLight);
  const mechanisms = s.mechanisms.map((id) => pick(MECHANISMS, id).phrase);
  const material = pick(MATERIALS, s.material).phrase;
  return [
    `The machine: ${scale.phrase}, ${/^[aeiou]/i.test(plan.phrase) ? 'an' : 'a'} ${plan.phrase}.`,
    `Scale: it is ${metres(scale.metres)} ${plan.measure} overall; a joint housing is about ${scale.joint} across, so every bolt, panel and joint is sized for a machine that big.`,
    legsLine(s),
    `Build: ${pick(BUILDS, s.build).phrase}${plan.locomotion === 'legs' ? `; ${pick(CARRIES, s.carry).phrase}` : ''}.`,
    armsLine(s),
    `Head: ${pick(HEADS, s.head).phrase}, with small ${light.name.toLowerCase()} sensor lights.`,
    mechanisms.length ? `Visible mechanisms: ${mechanisms.join(', ')}.` : '',
    output === 'mesh'
      ? `Materials: ${material}, all in a matte painted or ceramic finish. No chrome, no mirror or polished metal, no glossy reflections.`
      : `Materials: ${material}.`,
    `Colours: mostly ${paint(s.colours.primary)}, with ${paint(s.colours.secondary)} on the frame and joints and ${paint(s.colours.accent)} accents.`,
    `Design language: ${pick(STYLES, s.style).phrase}.`,
    s.extra ? `Details: ${sentence(s.extra)}` : '',
    [
      'No text, letters, numbers, logos or labels anywhere on the machine',
      s.head === 'face' ? '' : 'no face and no eyes other than the sensor lights',
      s.sensorLight === 'red' ? '' : 'no red lights',
    ]
      .filter(Boolean)
      .join('; ') + '.',
  ]
    .filter(Boolean)
    .join(' ');
}

const restPose: Record<Locomotion, string> = {
  legs: 'Neutral standing pose in every view: all legs planted and nearly straight with knees very slightly bent, the same on both sides; arms, if any, hanging straight down relaxed and identical; head level and looking straight ahead.',
  // Splayed legs keep their splay at rest: straightening them (as above) drew a spider's legs as
  // vertical posts in the production run, which is not the design a modeller builds (2026-11-23).
  wheels: 'Resting pose in every view: all wheels on the ground, arms, if any, folded in close to the body, head level.',
  tracks: 'Resting pose in every view: both tracks flat on the ground, arms, if any, folded in close to the body, head level.',
  segments: 'Resting pose in every view: the body laid out straight along the ground, head level and looking straight ahead.',
  rotors: 'Resting pose in every view: sitting level on the ground with the rotors still, arms, if any, folded in.',
  base: 'Resting pose in every view: the arm raised upright, the elbow slightly bent, the wrist straight.',
};
const SPLAYED_REST =
  'Neutral standing pose in every view: all legs planted in their natural standing splay, as designed: each leg rises up and out from the body to a high knee, then bends down to its foot; the same on both sides; arms, if any, hanging straight down relaxed and identical; head level and looking straight ahead.';
/** The rest pose of a spec: splayed legs keep their splay, other legs stand nearly straight. */
const poseOf = (s: MachineSpec) => (planOf(s).locomotion === 'legs' && s.legs.knees === 'splayed' ? SPLAYED_REST : restPose[planOf(s).locomotion]);

const posedHero: Record<Locomotion, string> = {
  legs: 'Articulated walking pose with every joint visibly bent: each hip, knee and ankle clearly flexed so the joint shapes read, legs spread apart with clear gaps between them, no leg hidden behind the body or crossing another.',
  wheels: 'Every wheel visible, the suspension joints and any arm joints visibly bent so the joint shapes read.',
  tracks: 'Both tracks visible, any arm joints visibly bent so the joint shapes read.',
  segments: 'The body curved in a gentle S so every segment joint is visibly bent and readable.',
  rotors: 'All rotors visible and separated, any arm joints visibly bent.',
  base: 'The arm in a working pose with the shoulder, elbow and wrist all visibly bent so the joint shapes read.',
};

const fourPoses: Record<Locomotion, string> = {
  legs: 'standing neutral; crouched low with every knee deeply bent; mid-stride with one side’s legs lifted and moving forward; and a top view seen from above at a slight tilt',
  wheels: 'parked; turning with the front wheels steered; climbing a step with the suspension flexed; and a top view seen from above at a slight tilt',
  tracks: 'parked; turning; climbing a slope with the body tilted; and a top view seen from above at a slight tilt',
  segments: 'laid out straight; coiled; mid-slither in an S curve; and a top view seen from above at a slight tilt',
  rotors: 'resting on the ground; hovering level; banking into a turn; and a top view seen from above at a slight tilt',
  base: 'folded at rest; reaching forward low; reaching up high; and a top view seen from above at a slight tilt',
};

/** The prompt for one image of the machine, without the shared prefix. */
export function jobPrompt(spec: MachineSpec, kind: ImageKind): string {
  const s = normalizeSpec(spec);
  const plan = planOf(s);
  const scale = pick(SCALES, s.scale);
  const counted = plan.locomotion === 'legs' ? ` Exactly ${NUMBER_WORDS[s.legs.count]} legs in every view.` : '';
  switch (kind) {
    case 'concept':
      // A concept sheet: the machine twice in one painting, so the front and side views are the
      // same machine (the repo's concept_sheet). The front, side and head are cropped from it.
      return [
        `A concept sheet painting of this machine in its world: ${pick(SETTINGS, s.setting).phrase}.`,
        'The SAME machine appears TWICE in one wide scene, identical in every detail, standing apart with clear space between them: on the LEFT seen straight from the FRONT, facing the viewer; on the RIGHT as a true SIDE PROFILE of its left side, facing left.',
        `A 1.75 m tall person stands between the two for scale. Keep the true size: the machine is ${metres(scale.metres)} ${plan.measure}, so ${plan.locomotion === 'legs' ? scale.figure : scale.beside}.`,
        'Both are whole and in frame, nothing cropped, every limb readable.',
        `Its condition: ${pick(WEARS, s.wear).phrase}. Its posture reads as ${pick(GAITS, s.gait).phrase}.`,
        `Cinematic natural light, detailed and believable.${counted}`,
        'No text, captions, labels or watermark in the image.',
      ].join(' ');
    case 'concept_front':
    case 'concept_side':
    case 'concept_head':
      return ''; // Crops of the concept sheet: cut, never drawn.
    case 'turnaround':
      return [
        'Image 1 is the approved concept sheet of this machine, which shows it from the front and from the side; any later images are crops of it: the front view, the side view, then the head.',
        'Make a clean ORTHOGRAPHIC model-sheet turnaround of exactly this machine for a 3D modeller.',
        'Five views in one row, all at the same scale, feet on one shared ground line, evenly spaced, not overlapping: FRONT, LEFT SIDE (front pointing left), REAR, a smaller TOP view (looking straight down, front pointing up), and a THREE-QUARTER front view.',
        'The front, side and rear views are true orthographic projections: no perspective, no foreshortening, camera exactly on the axis.',
        poseOf(s),
        'Remove all dirt, damage, moss and plants: the machine is clean and intact, as it left the factory.',
        `Keep every design detail of the concept: the shapes and split lines of the shells, the joints, the mechanisms, the head and the colours.${counted}`,
        'Plain flat neutral mid-grey background (#8a8a8a), soft even studio lighting, no cast shadows except a faint contact shadow, no scenery, no people, no labels, no text, no arrows, no border.',
      ].join(' ');
    case 'hero':
      return [
        'A studio product photograph of this machine for image-to-3D: ONE single view, three-quarter front, seen from slightly above (about 30 to 40 degrees) so no part hides behind the body.',
        posedHero[plan.locomotion],
        'The whole machine fills about 85% of the frame with a margin on every side, centred, nothing cropped.',
        'Clean and intact, as it left the factory: no dirt, damage or wear.',
        `A clean matte shell in the colours above, every surface matte, no chrome.${counted}`,
        'Plain seamless light grey studio background, soft even lighting, faint contact shadow only, no scenery, no people, no labels, no text, no logos.',
      ].join(' ');
    case 'poses':
      return [
        'Image 1 is this machine. Reproduce it EXACTLY as shown: do not redesign or add anything.',
        `One sheet with the same machine four times in one row, all at the same scale on one shared ground line, evenly spaced, not overlapping: ${fourPoses[plan.locomotion]}.`,
        `Every joint and its bend is clearly readable, so the joint axes and limits can be read from the sheet.${counted}`,
        'Plain flat light grey background, soft even studio lighting, faint contact shadow only, no scenery, no people, no labels, no text, no arrows.',
      ].join(' ');
  }
}

const IMAGE_PLAN: Record<Output, { kind: ImageKind; refs: ImageKind[] }[]> = {
  kit: [
    { kind: 'concept', refs: [] },
    { kind: 'turnaround', refs: ['concept', 'concept_front', 'concept_side', 'concept_head'] },
  ],
  mesh: [
    { kind: 'hero', refs: [] },
    { kind: 'poses', refs: ['hero'] },
  ],
};

function sizeOf(spec: MachineSpec, kind: ImageKind): SizeName {
  if (kind === 'hero' && planOf(spec).tall) return 'portrait_4_3';
  return 'landscape_16_9';
}

/**
 * Every image of the spec's output, in the order they are made. The spec sets the fixed rules;
 * director additions, when there are any, follow them. Pure: same inputs, same prompts.
 */
export function buildMachinePrompts(spec: MachineSpec, additions: DirectorAdditions = NO_ADDITIONS): MachinePrompts {
  const s = normalizeSpec(spec);
  const rules = machinePrefix(s);
  const design = oneLine(additions.design);
  const prefix = design ? `${rules}\n\nNotes on the approved design: ${sentence(design)}` : rules;
  const images = IMAGE_PLAN[s.output]
    .filter((i) => i.kind !== 'poses' || s.poseSheet)
    .map(({ kind, refs }): MachineImage => {
      const jobRules = jobPrompt(s, kind);
      const note = oneLine(additions.images[kind]);
      const prompt = note ? `${jobRules} Also for this image: ${sentence(note)}` : jobRules;
      const size = sizeOf(s, kind);
      return { kind, out: IMAGE_FILES[kind], refs, size, aspect: SIZES[size], prompt, rules: jobRules, full: `${prefix}\n\n${prompt}` };
    });
  return { output: s.output, prefix, rules, images };
}

/**
 * The AnyMachine jobs file (`jobs_turnaround.json` in the repo's own format), so the user can carry
 * on in that repo with the same prompts. Images download with the `out` names, and the repo's edit
 * script skips outputs that already exist, so a downloaded concept is reused rather than redrawn.
 */
export function toAnyMachineJobs(spec: MachineSpec, additions: DirectorAdditions = NO_ADDITIONS) {
  const { prefix, images } = buildMachinePrompts(spec, additions);
  return {
    prefix,
    jobs: images.map((i) => ({ out: i.out, refs: i.refs.map((k) => IMAGE_FILES[k]), size: i.size, prompt: i.prompt })),
  };
}

/** The file names the Download button gives: the jobs file, the spec and each image. */
export const JOBS_FILE = 'jobs_turnaround.json';
export const SPEC_FILE = 'machine_spec.json';

// ---- The full reference run (PIPELINE.md steps 3 and 4) ----------------------------------------
// After the turnaround is approved: five single views from the turnaround and the concept, then one
// close-up plate per mechanism from the side view, front view, turnaround and concept, then three
// more angles of each plate. Wording follows the repo's stilt/jobs_views.json, jobs_closeups.json
// and jobs_closeup_angles.json; the machine description is the same fixed prefix as every image.

export const VIEWS = ['front', 'left', 'rear', 'top', '3q'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = { front: 'Front', left: 'Left side', rear: 'Rear', top: 'Top', '3q': 'Three-quarter' };
export const ANGLES = ['front', 'rear', 'inner'] as const;
export type Angle = (typeof ANGLES)[number];

/** A run image: a single view, a close-up plate of one mechanism, or another angle of a plate. */
export type RunPart = { kind: 'view'; view: View } | { kind: 'closeup'; mechanism: string } | { kind: 'angle'; mechanism: string; angle: Angle };
export const partId = (p: RunPart) =>
  p.kind === 'view' ? `view:${p.view}` : p.kind === 'closeup' ? `closeup:${p.mechanism}` : `angle:${p.mechanism}:${p.angle}`;
export function parsePart(id: string): RunPart | null {
  const [kind, a, b] = id.split(':');
  if (kind === 'view' && (VIEWS as readonly string[]).includes(a)) return { kind, view: a as View };
  if (kind === 'closeup' && /^[a-z0-9_]{1,32}$/.test(a ?? '')) return { kind, mechanism: a };
  if (kind === 'angle' && /^[a-z0-9_]{1,32}$/.test(a ?? '') && (ANGLES as readonly string[]).includes(b)) return { kind, mechanism: a, angle: b as Angle };
  return null;
}

/** A run image's short name: "Front view", "Knee plate", "Knee plate, rear". */
export function partLabel(id: string, mechanismName?: string) {
  const p = parsePart(id);
  if (!p) return 'Image';
  if (p.kind === 'view') return p.view === '3q' ? 'Three-quarter view' : `${VIEW_NAMES[p.view]} view`;
  const name = mechanismName ?? `${p.mechanism.charAt(0).toUpperCase()}${p.mechanism.slice(1).replace(/_/g, ' ')}`;
  return p.kind === 'closeup' ? `${name} plate` : `${name} plate, ${p.angle}`;
}

/** A file-safe name for the machine in the AnyMachine folder: "Quadruped 1" becomes quadruped_1. */
export const machineSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'machine';

/** The repo's file names: refs/<name>_front.png, refs/closeup_knee.png, refs/closeup_knee_rear.png. */
export function partFile(p: RunPart, name: string) {
  return p.kind === 'view'
    ? `refs/${machineSlug(name)}_${p.view}.png`
    : p.kind === 'closeup'
      ? `refs/closeup_${p.mechanism}.png`
      : `refs/closeup_${p.mechanism}_${p.angle}.png`;
}
export const turnaroundFile = (name: string) => `refs/${machineSlug(name)}_turnaround.png`;
export const CONCEPT_FILE = 'refs/concept_sheet.png';

/** What each run image is drawn from, in order (image 1, image 2...), as parts or approved images. */
export type RunRef = 'turnaround' | 'concept' | ConceptCrop | RunPart;
/** Which crop of the concept sheet shows a mechanism best, as the repo's stilt jobs chose. */
export function cropFor(mechanism: string): ConceptCrop {
  if (/head|sensor|eye/.test(mechanism)) return 'concept_head';
  if (/shoulder|elbow|hand|arm|wrist|grip|claw/.test(mechanism)) return 'concept_front';
  return 'concept_side';
}
export function partRefs(p: RunPart): RunRef[] {
  if (p.kind === 'view') return ['turnaround', p.view === 'front' || p.view === 'rear' ? 'concept_front' : 'concept_side'];
  if (p.kind === 'closeup') return [{ kind: 'view', view: 'left' }, { kind: 'view', view: 'front' }, 'turnaround', cropFor(p.mechanism)];
  return [{ kind: 'closeup', mechanism: p.mechanism }, { kind: 'view', view: 'left' }, { kind: 'view', view: 'front' }];
}

function viewSize(spec: MachineSpec, view: View): SizeName {
  const tall = planOf(spec).tall;
  if (view === 'top') return tall ? 'square_hd' : 'portrait_4_3';
  if (view === 'front' || view === 'rear') return tall ? 'portrait_16_9' : 'square_hd';
  return tall ? 'portrait_4_3' : 'landscape_16_9';
}
export const partSize = (spec: MachineSpec, p: RunPart): SizeName => (p.kind === 'view' ? viewSize(spec, p.view) : 'square_hd');

const GREY = 'Plain flat neutral mid-grey background (#8a8a8a), soft even studio lighting';
const NO_MARKS = 'No other views, no text, no labels, no border.';

/** The job prompt of one run image, without the shared prefix. Pure. */
export function partPrompt(spec: MachineSpec, p: RunPart, mechanism?: { name: string; reason: string }): string {
  const s = normalizeSpec(spec);
  const plan = planOf(s);
  const scale = pick(SCALES, s.scale);
  const pose = poseOf(s).replace(' in every view', '');
  const counted = plan.locomotion === 'legs' ? ` Exactly ${NUMBER_WORDS[s.legs.count]} legs.` : '';
  if (p.kind === 'view') {
    const head = 'Reference images: image 1 is the approved turnaround sheet of this machine, image 2 the approved concept.';
    const fill = 'The whole machine fills about 90% of the image, centred, on a ground line near the bottom.';
    const view = {
      front: `Draw ONE single large view only: the FRONT view, true orthographic (no perspective), camera exactly on the forward axis at mid height, perfectly symmetrical left and right. ${pose} ${fill}`,
      left: `Draw ONE single large view only: the LEFT SIDE view with the front pointing to the LEFT of the image, true orthographic (no perspective), camera exactly perpendicular to the machine. ${pose}${plan.locomotion === 'legs' ? ' The legs on the two sides are exactly aligned, so only one side is visible.' : ''} ${fill}`,
      rear: `Draw ONE single large view only: the REAR view, true orthographic (no perspective), camera exactly on the rear axis at mid height, perfectly symmetrical left and right. ${pose} ${fill}`,
      // A plan view, described by what a camera straight overhead sees: "front pointing to the top
      // of the image" alone drew a tall biped standing up, seen from the front (production, 2026-11-23).
      top: `Draw ONE single large view only: the TOP view, a PLAN view from a camera directly overhead looking straight down at the floor, true orthographic (no perspective). You see only the upper surfaces: ${plan.tall ? 'the top of the head, the tops of the shoulders and arms, and the feet showing just beyond them; the chest, legs and face are hidden underneath, so the machine looks short and wide' : 'the top of the body and every limb spread around it, with the feet at the ends'}. The front of the machine points to the TOP edge of the image, perfectly symmetrical left and right. The floor is the plain background. The machine fills about 85% of the image, centred. If a third image is given, it is the top view cut from that turnaround: draw exactly that view, from exactly that camera, only larger and sharper.`,
      '3q': `Draw ONE single large view only: a THREE-QUARTER front-left view seen from a low eye level far away, slight perspective, ${pose.charAt(0).toLowerCase()}${pose.slice(1, -1)}, with a 1.75 m person (a simple grey silhouette) beside it for scale: ${plan.locomotion === 'legs' ? scale.figure : scale.beside}. The whole machine fills about 90% of the image height.`,
    }[p.view];
    return [head, view, 'Clean and intact, as it left the factory.', `${GREY}, faint contact shadow only.${counted}`, NO_MARKS].join(' ');
  }
  const name = mechanism?.name ?? p.mechanism.replace(/_/g, ' ');
  const what = mechanism?.reason ? `${name}: ${mechanism.reason}` : name;
  if (p.kind === 'closeup')
    return [
      'Reference images: image 1 is the approved LEFT SIDE view of this machine, image 2 its FRONT view, image 3 its turnaround sheet, image 4 a crop of the approved concept sheet.',
      `This image is a CLOSE-UP hard-surface reference plate for a 3D modeller: a photoreal studio product render of ONE mechanism of this exact machine, the ${what}.`,
      `Large in frame and sharp, every mechanical part readable and physically plausible as real engineering at this scale (a joint housing is about ${scale.joint} across): bearings, pins, forked clevises, bolted flanges, panel seams and the parts that move.`,
      // The spider's ankle plate drew organic claws while its foot plate drew mechanical ones (production, 2026-11-23).
      'Keep the same shapes, proportions and colours as in the side and front views; do not redesign. Any neighbouring part that shows in frame (a foot, a hand, the next joint) is drawn exactly as in those views. Clean and intact.',
      `${GREY}, no scenery, no people, no text, no labels, no arrows, no border.`,
    ].join(' ');
  const hub = /head|hub|rotor|turntable/.test(p.mechanism);
  const angle = {
    front: 'directly from the FRONT, looking backward',
    rear: 'directly from BEHIND, looking forward',
    inner: hub ? 'from directly ABOVE, looking down' : 'from the INNER side, facing the body',
  }[p.angle];
  return [
    `Reference images: image 1 is the approved CLOSE-UP plate of the ${name} of this machine, then its LEFT SIDE and FRONT views.`,
    `Draw the SAME mechanism with exactly the same parts, shapes, proportions, bolts and panels, but seen ${angle}, so a 3D modeller can understand its full three-dimensional form.`,
    'Do not redesign, add or remove parts. Photoreal studio product render, sharp, large in frame.',
    `${GREY}, no scenery, no people, no text, no labels, no arrows, no border.`,
  ].join(' ');
}

/** Every image a run makes after the turnaround, in order: views, plates, then (at Full) angles. */
export function runParts(mechanisms: readonly { id: string }[], depth: 'full' | 'essentials'): RunPart[] {
  return [
    ...VIEWS.map((view): RunPart => ({ kind: 'view', view })),
    ...mechanisms.map((m): RunPart => ({ kind: 'closeup', mechanism: m.id })),
    ...(depth === 'full' ? mechanisms.flatMap((m) => ANGLES.map((angle): RunPart => ({ kind: 'angle', mechanism: m.id, angle }))) : []),
  ];
}

/** The prompt sent for a run image: the shared prefix (fixed rules, then design notes), then the job. */
export function partFull(spec: MachineSpec, additions: DirectorAdditions, p: RunPart, mechanism?: { name: string; reason: string }, note?: string) {
  const { prefix } = buildMachinePrompts(spec, additions);
  const job = partPrompt(spec, p, mechanism);
  return `${prefix}\n\n${note ? `${job} ${note}` : job}`;
}

/**
 * The four AnyMachine jobs files for a machine, in the repo's format, with the repo's file names.
 * Images that exist download under the same names, so the repo's script skips them.
 */
export function anyMachineJobFiles(
  spec: MachineSpec,
  additions: DirectorAdditions,
  name: string,
  mechanisms: readonly { id: string; name: string; reason: string }[],
) {
  const { prefix, images } = buildMachinePrompts(spec, additions);
  const kit = images.filter((i) => i.kind === 'concept' || i.kind === 'turnaround');
  const kitFile = (k: ImageKind) => (k === 'turnaround' ? turnaroundFile(name) : IMAGE_FILES[k]);
  const fileOf = (r: RunRef) => (r === 'turnaround' ? turnaroundFile(name) : typeof r === 'string' ? IMAGE_FILES[r] : partFile(r, name));
  const job = (p: RunPart) => ({
    out: partFile(p, name),
    refs: partRefs(p).map(fileOf),
    size: partSize(spec, p),
    prompt: partPrompt(spec, p, mechanisms.find((m) => p.kind !== 'view' && m.id === p.mechanism)),
  });
  const parts = runParts(mechanisms, 'full');
  return {
    'jobs_turnaround.json': {
      prefix,
      jobs: kit.map((i) => ({
        out: kitFile(i.kind),
        refs: i.refs.map(kitFile),
        size: i.size,
        prompt: i.prompt,
      })),
    },
    'jobs_views.json': { prefix, jobs: parts.filter((p) => p.kind === 'view').map(job) },
    'jobs_closeups.json': { prefix, jobs: parts.filter((p) => p.kind === 'closeup').map(job) },
    'jobs_closeup_angles.json': { prefix, jobs: parts.filter((p) => p.kind === 'angle').map(job) },
  };
}
