// Shared by the builder tools (MachineShop, WorldShop): an option has a short name for the UI and a
// phrase for the prompt, and a spec is a zod object over option ids.

export type Choice = { id: string; name: string; phrase: string };
export type Swatch = { id: string; name: string; hex: string };

/** The ids of an option list, as a zod enum tuple. */
export const ids = <T extends readonly { id: string }[]>(list: T) =>
  list.map((x) => x.id) as unknown as [T[number]['id'], ...T[number]['id'][]];

/** The option with this id, or the list's first. */
export const pick = <T extends { id: string }>(list: readonly T[], id: string) => list.find((x) => x.id === id) ?? list[0];

/** A phrase as a sentence: capitalised, with a full stop. */
export const sentence = (s: string) => {
  const t = s.trim();
  return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : '';
};

/** Free text as one plain line. For saving and prompts; never on each keystroke (it trims). */
export const oneLine = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

const GRAPHEMES = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/**
 * The start of a text, at most `max` long, ending on a whole character. Length is counted as limits
 * count it (UTF-16 units), but an emoji, a flag or a letter with its accents is kept or dropped,
 * never split. Without a segmenter (an older browser) it still never leaves half a surrogate pair.
 */
export function cutTo(text: string, max: number, graphemes: Intl.Segmenter | null = GRAPHEMES): string {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  if (graphemes) return text.slice(0, graphemes.segment(text).containing(max)?.index ?? max);
  const pair = /[\uD800-\uDBFF]/.test(text[max - 1]) && /[\uDC00-\uDFFF]/.test(text[max]);
  return text.slice(0, pair ? max - 1 : max);
}

/**
 * Normalising while someone types. A draft keeps every space the person typed: trimming on each
 * change ate the space before the next word (Image playground's Subject took no spaces). Line
 * breaks still become spaces in one-line fields. The final, trimmed form is made on save and in
 * every prompt builder.
 */
export type Normalize = { draft?: boolean };
export const draftLine = (s: string | undefined) => (s ?? '').replace(/[\r\n\t]+/g, ' ');
/** One-line text for a field: trimmed when final, as typed when a draft. */
export const lineFor = (mode: Normalize | undefined) => (mode?.draft ? draftLine : oneLine);
