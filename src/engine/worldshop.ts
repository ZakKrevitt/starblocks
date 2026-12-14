// WorldShop: a place built from choices (setting, place, era, time, weather, mood, size, density,
// condition, light sources, palette, story), the way MachineShop builds a robot. The choices are a
// typed WorldSpec. There are three ways in (build it from the controls, describe it in one box, or
// bring one to four images) and all three end in this same editable spec. The spec is the only
// input to the prompts and to the brief WorldShop hands AnyScene (github.com/apekshik/anyscene,
// SKILL.md step 1). Spec: docs/prd/worldshop.md.

import { z } from 'zod';
import { ids, lineFor, pick, sentence, type Choice, type Normalize, type Swatch } from './shop-spec';

// ---- Options -------------------------------------------------------------------------------

export const WAYS = [
  { id: 'build', name: 'Build it', phrase: 'built from the controls' },
  { id: 'describe', name: 'Describe it', phrase: 'described in words' },
  { id: 'images', name: 'From my images', phrase: 'from the user’s reference images' },
] as const satisfies readonly Choice[];
export type Way = (typeof WAYS)[number]['id'];

/** AnyScene's `setting`: interior, semi_outdoor, exterior. */
export const SETTINGS = [
  { id: 'interior', name: 'Interior', phrase: 'an interior' },
  { id: 'semi_outdoor', name: 'Semi-outdoor', phrase: 'a semi-outdoor space, open on at least one side' },
  { id: 'exterior', name: 'Exterior', phrase: 'an exterior' },
] as const satisfies readonly Choice[];
export type Setting = (typeof SETTINGS)[number]['id'];

export const SIZES = [
  { id: 'closet', name: 'Closet', phrase: 'a closet-sized space', width: 2, depth: 3, height: 2.4 },
  { id: 'small', name: 'Small shop', phrase: 'a small shop-sized space', width: 3.5, depth: 6, height: 2.7 },
  { id: 'room', name: 'Room', phrase: 'a room-sized space', width: 5, depth: 7, height: 2.8 },
  { id: 'hall', name: 'Hall', phrase: 'a hall-sized space', width: 10, depth: 15, height: 4.5 },
  { id: 'large', name: 'Large', phrase: 'a large space', width: 20, depth: 30, height: 8 },
] as const satisfies readonly (Choice & { width: number; depth: number; height: number })[];
export type Size = (typeof SIZES)[number]['id'];

export const LIGHTS = [
  { id: 'fluorescent', name: 'Fluorescent tubes', phrase: 'fluorescent tube lights' },
  { id: 'neon', name: 'Neon', phrase: 'neon signs' },
  { id: 'lanterns', name: 'Lanterns', phrase: 'hanging lanterns' },
  { id: 'window', name: 'Window daylight', phrase: 'daylight through the windows' },
  { id: 'street', name: 'Street light', phrase: 'street light spilling in' },
  { id: 'screens', name: 'Screens', phrase: 'glowing screens' },
  { id: 'fire', name: 'Fire', phrase: 'open flame' },
] as const satisfies readonly Choice[];
export type LightSource = (typeof LIGHTS)[number]['id'];

export const MOODS = [
  { id: 'cosy', name: 'Cosy', phrase: 'cosy' },
  { id: 'lonely', name: 'Lonely', phrase: 'lonely' },
  { id: 'busy', name: 'Busy', phrase: 'busy' },
  { id: 'tense', name: 'Tense', phrase: 'tense' },
  { id: 'nostalgic', name: 'Nostalgic', phrase: 'nostalgic' },
  { id: 'eerie', name: 'Eerie', phrase: 'eerie' },
  { id: 'calm', name: 'Calm', phrase: 'calm' },
] as const satisfies readonly Choice[];
export type Mood = (typeof MOODS)[number]['id'];
export const MOOD_MIN = 3;
export const MOOD_MAX = 5;

type PlaceDefaults = { setting: Setting; size: Size; lights: LightSource[]; moods: Mood[] };
export const PLACES = [
  { id: 'shop', name: 'Shop', phrase: 'a small shop', defaults: { setting: 'interior', size: 'small', lights: ['fluorescent', 'street'], moods: ['cosy', 'busy', 'nostalgic'] } },
  { id: 'kitchen', name: 'Kitchen', phrase: 'a kitchen', defaults: { setting: 'interior', size: 'room', lights: ['fluorescent', 'fire'], moods: ['busy', 'cosy', 'tense'] } },
  { id: 'workshop', name: 'Workshop', phrase: 'a workshop', defaults: { setting: 'interior', size: 'room', lights: ['fluorescent', 'window'], moods: ['busy', 'calm', 'nostalgic'] } },
  { id: 'apartment', name: 'Apartment', phrase: 'an apartment', defaults: { setting: 'interior', size: 'room', lights: ['window', 'screens'], moods: ['cosy', 'lonely', 'calm'] } },
  { id: 'bar', name: 'Bar', phrase: 'a bar', defaults: { setting: 'interior', size: 'room', lights: ['neon', 'lanterns'], moods: ['cosy', 'busy', 'nostalgic'] } },
  { id: 'warehouse', name: 'Warehouse', phrase: 'a warehouse', defaults: { setting: 'interior', size: 'hall', lights: ['fluorescent', 'window'], moods: ['lonely', 'calm', 'eerie'] } },
  { id: 'platform', name: 'Station platform', phrase: 'a station platform', defaults: { setting: 'semi_outdoor', size: 'large', lights: ['fluorescent', 'screens'], moods: ['lonely', 'calm', 'nostalgic'] } },
  { id: 'control', name: 'Control room', phrase: 'a control room', defaults: { setting: 'interior', size: 'hall', lights: ['screens', 'fluorescent'], moods: ['tense', 'busy', 'calm'] } },
  { id: 'market', name: 'Street market', phrase: 'a street market', defaults: { setting: 'exterior', size: 'hall', lights: ['lanterns', 'street'], moods: ['busy', 'cosy', 'nostalgic'] } },
  { id: 'garage', name: 'Garage', phrase: 'a garage', defaults: { setting: 'interior', size: 'room', lights: ['fluorescent', 'street'], moods: ['calm', 'lonely', 'nostalgic'] } },
  { id: 'greenhouse', name: 'Greenhouse', phrase: 'a greenhouse', defaults: { setting: 'interior', size: 'hall', lights: ['window'], moods: ['calm', 'cosy', 'lonely'] } },
  { id: 'ruin', name: 'Ruin', phrase: 'a ruin', defaults: { setting: 'exterior', size: 'hall', lights: ['window', 'fire'], moods: ['eerie', 'lonely', 'calm'] } },
] as const satisfies readonly (Choice & { defaults: PlaceDefaults })[];
export type Place = (typeof PLACES)[number]['id'];

export const ERAS = [
  { id: 'contemporary', name: 'Contemporary', phrase: 'the present day' },
  { id: '1920s', name: '1920s', phrase: 'the 1920s' },
  { id: '1950s', name: '1950s', phrase: 'the 1950s' },
  { id: '1970s', name: '1970s', phrase: 'the 1970s' },
  { id: '1990s', name: '1990s', phrase: 'the 1990s' },
  { id: 'near-future', name: 'Near future', phrase: 'the near future' },
  { id: 'far-future', name: 'Far future', phrase: 'the far future' },
] as const satisfies readonly Choice[];
export type Era = (typeof ERAS)[number]['id'];

/** Time of day. `anyscene` is the value AnyScene's dials know (dawn, day, dusk, night). */
export const TIMES = [
  { id: 'dawn', name: 'Dawn', phrase: 'dawn', anyscene: 'dawn' },
  { id: 'day', name: 'Day', phrase: 'the middle of the day', anyscene: 'day' },
  { id: 'golden', name: 'Golden hour', phrase: 'golden hour', anyscene: 'dusk' },
  { id: 'dusk', name: 'Dusk', phrase: 'dusk', anyscene: 'dusk' },
  { id: 'night', name: 'Night', phrase: 'night', anyscene: 'night' },
  { id: '1am', name: '1 AM', phrase: '1 AM, deep in the night', anyscene: 'night' },
] as const satisfies readonly (Choice & { anyscene: string })[];
export type TimeOfDay = (typeof TIMES)[number]['id'];

export const WEATHERS = [
  { id: 'clear', name: 'Clear', phrase: 'clear weather' },
  { id: 'rain', name: 'Rain', phrase: 'rain falling outside' },
  { id: 'after-rain', name: 'Just after rain', phrase: 'just after rain, everything still wet' },
  { id: 'fog', name: 'Fog', phrase: 'fog' },
  { id: 'snow', name: 'Snow', phrase: 'snow' },
  { id: 'haze', name: 'Heat haze', phrase: 'heat haze' },
] as const satisfies readonly Choice[];
export type Weather = (typeof WEATHERS)[number]['id'];

export const DENSITIES = [
  { id: 'sparse', name: 'Sparse', phrase: 'sparsely furnished, a few things on each surface' },
  { id: 'lived-in', name: 'Lived-in', phrase: 'lived-in, every surface in use' },
  { id: 'packed', name: 'Packed', phrase: 'packed with things, every surface and wall crowded' },
] as const satisfies readonly Choice[];
export type Density = (typeof DENSITIES)[number]['id'];

export const CONDITIONS = [
  { id: 'pristine', name: 'Pristine', phrase: 'pristine and well kept' },
  { id: 'used', name: 'Used', phrase: 'used, with ordinary wear' },
  { id: 'run-down', name: 'Run-down', phrase: 'run-down: grime, stains, chipped paint and worn edges' },
  { id: 'abandoned', name: 'Abandoned', phrase: 'long abandoned: dust, debris, decay and peeling surfaces' },
] as const satisfies readonly Choice[];
export type Condition = (typeof CONDITIONS)[number]['id'];

/** Palette swatches for a chosen palette; by default the palette comes from the picked concept. */
export const COLOURS = [
  { id: 'cream', name: 'Cream', hex: '#efe6d2' },
  { id: 'concrete', name: 'Concrete', hex: '#a7a59f' },
  { id: 'soot', name: 'Soot', hex: '#2a2a2c' },
  { id: 'rust', name: 'Rust', hex: '#9a4a2a' },
  { id: 'ochre', name: 'Ochre', hex: '#c99a3b' },
  { id: 'sodium', name: 'Sodium orange', hex: '#f0913a' },
  { id: 'red', name: 'Lacquer red', hex: '#b5302a' },
  { id: 'teal', name: 'Teal', hex: '#2f6f6d' },
  { id: 'moss', name: 'Moss', hex: '#5b6b3a' },
  { id: 'navy', name: 'Night blue', hex: '#1f2c4a' },
  { id: 'magenta', name: 'Neon pink', hex: '#e0408c' },
  { id: 'cyan', name: 'Neon cyan', hex: '#33c6e0' },
] as const satisfies readonly Swatch[];
export type Colour = (typeof COLOURS)[number]['id'];
export const PALETTE_MAX = 5;

// ---- The spec ------------------------------------------------------------------------------

export const BRIEF_MAX = 1200;
export const TEXT_MAX = 60;
export const STORY_MAX = 200;
export const REFERENCE_MAX = 4;

export const WorldSpecSchema = z.object({
  version: z.literal(1),
  /** How the user came in. All three ways fill the same controls below. */
  way: z.enum(ids(WAYS)),
  /** Describe it: the one box the director filled the controls from, kept as the record. */
  brief: z.string().max(BRIEF_MAX),
  /** From my images: the uploaded references, treated as the approved concept. */
  references: z.array(z.string().uuid()).max(REFERENCE_MAX),
  setting: z.enum(ids(SETTINGS)),
  place: z.enum(ids(PLACES)),
  /** A place the tiles do not name ("tram depot"); it replaces the tile's name in the prompts. */
  placeText: z.string().max(TEXT_MAX),
  /** City or region ("Lisbon"). */
  where: z.string().max(TEXT_MAX),
  era: z.enum(ids(ERAS)),
  time: z.enum(ids(TIMES)),
  weather: z.enum(ids(WEATHERS)),
  moods: z.array(z.enum(ids(MOODS))).min(MOOD_MIN).max(MOOD_MAX),
  size: z.enum(ids(SIZES)),
  density: z.enum(ids(DENSITIES)),
  condition: z.enum(ids(CONDITIONS)),
  lights: z.array(z.enum(ids(LIGHTS))).min(1).max(LIGHTS.length),
  palette: z.object({
    /** 'concept': taken from the picked concept (the default); 'chosen': these swatches. */
    from: z.enum(['concept', 'chosen']),
    colours: z.array(z.enum(ids(COLOURS))).max(PALETTE_MAX),
  }),
  /** One small line of story ("one tram half-stripped for repair"). */
  story: z.string().max(STORY_MAX),
});
export type WorldSpec = z.infer<typeof WorldSpecSchema>;

const ordered = <T extends string>(list: readonly { id: T }[], chosen: readonly string[]) =>
  list.map((x) => x.id).filter((id) => chosen.includes(id));

/**
 * Fixes a spec instead of sending it: options in list order without repeats, moods topped up to
 * three from the place's own and cut to five, at least one light source, a chosen palette needs a
 * colour (else it comes from the concept), free text as one plain line, references only for the
 * images way.
 */
export function normalizeWorld(spec: WorldSpec, mode?: Normalize): WorldSpec {
  const field = (s: string, max: number) => lineFor(mode)(s).slice(0, max);
  const place = pick(PLACES, spec.place);
  let moods = ordered(MOODS, spec.moods).slice(0, MOOD_MAX);
  for (const m of place.defaults.moods) if (moods.length < MOOD_MIN && !moods.includes(m)) moods = [...moods, m];
  for (const m of MOODS) if (moods.length < MOOD_MIN && !moods.includes(m.id)) moods = [...moods, m.id];
  const lights = ordered(LIGHTS, spec.lights);
  const colours = [...new Set(spec.palette.colours)].slice(0, PALETTE_MAX);
  return {
    ...spec,
    brief: (mode?.draft ? spec.brief : spec.brief.trim()).slice(0, BRIEF_MAX),
    references: spec.way === 'images' ? [...new Set(spec.references)].slice(0, REFERENCE_MAX) : [],
    placeText: field(spec.placeText, TEXT_MAX),
    where: field(spec.where, TEXT_MAX),
    story: field(spec.story, STORY_MAX),
    moods: ordered(MOODS, moods),
    lights: lights.length ? lights : [...place.defaults.lights],
    palette: spec.palette.from === 'chosen' && colours.length ? { from: 'chosen', colours } : { from: 'concept', colours: [] },
  };
}

/** The spec a place tile starts from: its own setting, size, lights and moods over the rest. */
export function applyPlace(base: WorldSpec, place: Place): WorldSpec {
  const d = pick(PLACES, place).defaults;
  return normalizeWorld({ ...base, place, setting: d.setting, size: d.size, lights: [...d.lights], moods: [...d.moods] });
}

export const DEFAULT_WORLD: WorldSpec = applyPlace(
  {
    version: 1,
    way: 'build',
    brief: '',
    references: [],
    setting: 'interior',
    place: 'shop',
    placeText: '',
    where: 'Tokyo',
    era: 'contemporary',
    time: '1am',
    weather: 'rain',
    moods: ['cosy', 'lonely', 'nostalgic'],
    size: 'small',
    density: 'packed',
    condition: 'used',
    lights: ['fluorescent'],
    palette: { from: 'concept', colours: [] },
    story: '',
  },
  'shop',
);

/** Validates untrusted JSON (a request body, an uploaded world_spec.json) and fixes it. */
export function parseWorld(input: unknown): WorldSpec {
  return normalizeWorld(WorldSpecSchema.parse(input));
}

/** A coherent random world, for the dice. `rand` is injectable so tests are repeatable. */
export function randomWorld(rand: () => number = Math.random, base: WorldSpec = DEFAULT_WORLD): WorldSpec {
  const one = <T extends { id: string }>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length].id;
  const place = one(PLACES) as Place;
  const s = applyPlace({ ...base, way: 'build', brief: '', references: [], placeText: '', story: '' }, place);
  // Daylight through windows reads only in the day; a ruin is never pristine.
  const time = one(TIMES) as TimeOfDay;
  const dark = time === 'night' || time === '1am';
  const conditions: Condition[] = place === 'ruin' ? ['run-down', 'abandoned'] : CONDITIONS.map((c) => c.id);
  const shuffled = [...MOODS].sort(() => rand() - 0.5).map((m) => m.id);
  const extra = LIGHTS.filter((l) => !s.lights.includes(l.id) && rand() < 0.2).map((l) => l.id);
  const lights = [...s.lights, ...extra].filter((l) => !(dark && l === 'window'));
  return normalizeWorld({
    ...s,
    where: '',
    era: one(ERAS) as Era,
    time,
    weather: one(s.setting === 'interior' ? WEATHERS.filter((w) => w.id !== 'haze') : WEATHERS) as Weather,
    moods: shuffled.slice(0, MOOD_MIN + Math.floor(rand() * 2)) as Mood[],
    density: one(DENSITIES) as Density,
    condition: conditions[Math.floor(rand() * conditions.length) % conditions.length],
    lights: lights.length ? lights : ['street'],
    palette: { from: 'concept', colours: [] },
  });
}

// ---- What the world is -------------------------------------------------------------------------

/** The place's name in words: the typed place when there is one, else the tile's. */
export const placeName = (s: Pick<WorldSpec, 'place' | 'placeText'>) => s.placeText || pick(PLACES, s.place).phrase.replace(/^an? /, '');

/** A file-safe, kebab-case scene name, AnyScene's folder style: "lisbon-tram-depot". */
export function worldSlug(spec: Pick<WorldSpec, 'place' | 'placeText' | 'where'>) {
  const words = `${spec.where} ${placeName(spec)}`;
  return words.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'world';
}

const roomLine = (s: WorldSpec) => {
  const size = pick(SIZES, s.size);
  return `${size.width} x ${size.depth} m, ${size.height} m to the ${s.setting === 'interior' ? 'ceiling' : 'awning or roofline'}`;
};

/**
 * What the world is, in one paragraph: shared by every image of the world so they all describe one
 * place. Deterministic: same spec, same words.
 */
export function worldPrefix(spec: WorldSpec): string {
  const s = normalizeWorld(spec);
  const place = placeName(s);
  const where = s.where ? ` in ${s.where}` : '';
  const article = /^[aeiou]/i.test(place) ? 'an' : 'a';
  const palette =
    s.palette.from === 'chosen'
      ? `Palette: ${s.palette.colours.map((c) => pick(COLOURS, c).name.toLowerCase()).join(', ')}.`
      : '';
  return [
    `The place: ${article} ${place}${where}, ${pick(SETTINGS, s.setting).phrase}, in ${pick(ERAS, s.era).phrase}.`,
    `Time: ${pick(TIMES, s.time).phrase}; ${pick(WEATHERS, s.weather).phrase}.`,
    `Mood: ${s.moods.map((m) => pick(MOODS, m).phrase).join(', ')}.`,
    `Size: a real, tight space of about ${roomLine(s)}; density sells realism more than size.`,
    `It is ${pick(DENSITIES, s.density).phrase}, and ${pick(CONDITIONS, s.condition).phrase}.`,
    `Light comes only from real sources that would be there: ${s.lights.map((l) => pick(LIGHTS, l).phrase).join(', ')}.`,
    palette,
    s.story ? `Story: ${sentence(s.story)}` : '',
    'No real-world brand names or logos.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * AnyScene's brief.md (SKILL.md step 1): the place, time and weather, the mood words, the room size
 * in metres, where the street or door is, and the real light sources. Zones and hero spots come
 * from the scene plan, so the brief names them as the next step's job.
 */
export function worldBrief(spec: WorldSpec): string {
  const s = normalizeWorld(spec);
  const size = pick(SIZES, s.size);
  const name = placeName(s);
  return [
    `# ${sentence(`${name}${s.where ? `, ${s.where}` : ''}`).replace(/\.$/, '')}`,
    '',
    `- Place: ${name}${s.where ? ` in ${s.where}` : ''} (${pick(SETTINGS, s.setting).name.toLowerCase()}), ${pick(ERAS, s.era).phrase}.`,
    `- Time and weather: ${pick(TIMES, s.time).phrase}, ${pick(WEATHERS, s.weather).phrase}.`,
    `- Mood: ${s.moods.join(', ')}.`,
    `- Size: ${size.width} x ${size.depth} m, ${size.height} m high. The street or door is at y = 0 and the space runs deep along +Y.`,
    `- Density: ${pick(DENSITIES, s.density).name.toLowerCase()}. Condition: ${pick(CONDITIONS, s.condition).name.toLowerCase()}.`,
    `- Light sources (practicals): ${s.lights.map((l) => pick(LIGHTS, l).name.toLowerCase()).join(', ')}.`,
    s.palette.from === 'chosen'
      ? `- Palette: ${s.palette.colours.map((c) => `${pick(COLOURS, c).name.toLowerCase()} ${pick(COLOURS, c).hex}`).join(', ')}.`
      : '- Palette: taken from the picked concept.',
    s.story ? `- Story: ${sentence(s.story)}` : '',
    s.way === 'describe' && s.brief ? `\nThe user's description:\n\n> ${s.brief.replace(/\n+/g, ' ')}` : '',
    s.way === 'images' ? '\nThe user brought reference images: treat them as the approved concept.' : '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** The stages a world goes through in WorldShop, in order (docs/prd/worldshop.md, The flow). */
export const STAGES = [
  { id: 'concept', name: 'Concept', note: 'Two variations, each a wide shot and a detail shot' },
  { id: 'plan', name: 'Scene plan', note: 'Floor plan and prop list in AnyScene’s plan format' },
  { id: 'props', name: 'Prop references', note: 'One reference image per generated prop' },
] as const;
