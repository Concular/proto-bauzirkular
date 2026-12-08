/**
 * Scores an audit draft for how much it is worth keeping in use, from three sides:
 *
 * - environment: what the synced product catalogue says about a comparable product (the GWP of
 *   making it new, which reuse avoids, and its Concular CPX);
 * - take-back: whether a manufacturer's system would take it back;
 * - wanted: whether someone is looking for it.
 *
 * Everything here is a heuristic for the prototype. Each part says what it is built on (the
 * reference product, the matches with their reasons), so that a score can be checked and argued
 * with. A part without data is absent, not zero, and the total covers the parts there are.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import type { CatalogEntry } from './catalog';
import { fold } from './text';
import type { ConcoreUnit, Draft, PropertyValue } from './contracts';
import type { Dimension, GeoPoint, Offer } from './matching';
import { type TakebackMatch, type TakebackSystem, matchTakeback } from './takeback';
import { type WantedMatch, type WantedRecord, matchWanted } from './wanted';

// ---------------------------------------------------------------- a draft as an offer

/**
 * Property slugs of the audit's property set, by the words in them (`tiefe-dicke`, `hoehe_mm`).
 * A property that names two dimensions (`hoehe-laenge`) answers for both.
 */
const DIMENSION_SLUGS: [Dimension, string[]][] = [
  ['width', ['breite']],
  ['height', ['hohe', 'hoehe']],
  ['depth', ['tiefe', 'dicke', 'starke', 'staerke']],
  ['length', ['lange', 'laenge']],
];
const TO_MM: Record<string, number> = { mm: 1, cm: 10, dm: 100, m: 1000 };

const text = (value: PropertyValue | undefined): string | undefined =>
  typeof value === 'string' ? value.trim() || undefined : Array.isArray(value) ? value[0] : undefined;
const texts = (value: PropertyValue | undefined): string[] => (Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value.trim()] : []);

/** A length in millimetres; a bare number is taken as millimetres, as building lists write them. */
function millimetres(value: PropertyValue | undefined): number | undefined {
  if (typeof value === 'string') {
    const parsed = Number(value.replace(',', '.'));
    return value.trim() && Number.isFinite(parsed) ? parsed : undefined;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const factor = TO_MM[(value.unit ?? 'mm').toLowerCase()];
  return factor ? value.value * factor : undefined;
}

/** The value most of the drafts give for a property; the earlier one on a tie. */
function common(drafts: Draft[], slug: string): PropertyValue | undefined {
  const counts = new Map<string, { value: PropertyValue; count: number }>();
  for (const draft of drafts) {
    const value = draft.item.properties[slug];
    if (value === undefined) continue;
    const key = JSON.stringify(value);
    counts.set(key, { value, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.value;
}

/**
 * What a product draft offers. Properties the audit keeps on the instance (condition, year) are
 * read from the instances: the value most of them carry. `label` turns a stored choice into the
 * text people read, for properties whose stored value is an id (the material); the product class
 * keeps its code. `location` is where the building is, when the caller knows it.
 */
export function offerOfDraft(product: Draft, instances: Draft[] = [], options: { label?: (slug: string, value: string) => string; location?: GeoPoint } = {}): Offer {
  const read = (slug: string) => product.item.properties[slug] ?? common(instances, slug);
  const named = (slug: string) => texts(read(slug)).map((value) => options.label?.(slug, value) ?? value);
  const slugs = new Set([product, ...instances].flatMap((draft) => Object.keys(draft.item.properties)));
  const dimensions: Offer['dimensions'] = {};
  for (const [dimension, starts] of DIMENSION_SLUGS) {
    const slug = [...slugs].find((candidate) => starts.some((start) => fold(candidate).replace(/ /g, '').includes(start)));
    const value = slug ? millimetres(read(slug)) : undefined;
    if (value !== undefined) dimensions[dimension] = value;
  }
  const year = Number.parseInt(text(read('einbaujahr')) ?? '', 10);
  return {
    name: product.item.name,
    description: product.item.description,
    product_class: text(read('produktklasse')),
    amount: product.item.amount,
    unit: product.item.unit,
    manufacturers: named('hersteller'),
    material: named('material')[0],
    condition: named('gebrauchszustand')[0],
    year: Number.isFinite(year) ? year : undefined,
    dimensions,
    location: options.location,
  };
}

// ---------------------------------------------------------------- environment

const REFERENCE_UNIT: Record<ConcoreUnit, string> = { m: 'M', 'm²': 'M2', 'm³': 'M3', kg: 'KG', Stück: 'PCS' };

/** Below this share of common words in the two names, a catalogue product is no reference. */
const MIN_REFERENCE_MATCH = 0.5;
/** Avoided emissions that count as the full score: 10 t CO₂e. The scale is logarithmic. */
const FULL_GWP_KG = 10_000;

export interface EnvironmentScore {
  /** 0 to 1: the mean of the avoided-GWP score and the CPX, whichever exist. */
  score: number;
  /** The catalogue product the figures are taken from, and how well it fits the draft (0 to 1). */
  reference: { product_id: string; name: string; match: number; same_unit: boolean };
  /** GWP of making 1 reference unit new (modules A1 to A3; the total where they are not split out). */
  gwp_per_unit?: number;
  gwp_unit?: string;
  /** `gwp_per_unit` times the draft's amount: what reuse avoids. Only when the units agree. */
  gwp_avoided?: number;
  /** Concular CPX of the reference, 0 to 1. */
  cpx?: number;
}

/** The words of a name that say what it is: three letters or more, no bare numbers. */
const nameWordsOf = (name: string) => [...new Set(fold(name).split(' ').filter((word) => word.length >= 3 && !/^\d+$/.test(word)))];

/**
 * The catalogue product that stands in for the offer: the one whose name shares most words with
 * the offer's, counted both ways (a ceiling build-up that merely ends in "Linoleum" is no
 * reference for linoleum), a little better when it also names the offer's material, and
 * preferably in the offer's unit. `match` is that share, 0 to 1, so a reference can be shown with
 * how far to trust it.
 */
export function findReference(offer: Offer, catalog: CatalogEntry[]): { entry: CatalogEntry; match: number; same_unit: boolean } | undefined {
  const words = nameWordsOf(offer.name);
  const materialWords = nameWordsOf(offer.material ?? '').filter((word) => !words.includes(word));
  if (words.length === 0) return undefined;
  const unit = offer.unit ? REFERENCE_UNIT[offer.unit] : undefined;
  const found = (word: string, haystack: string) => haystack.includes(` ${word}`) || (word.length >= 4 && haystack.includes(word));
  let best: { entry: CatalogEntry; match: number; same_unit: boolean; rank: number } | undefined;
  for (const entry of catalog) {
    if (entry.status === 'DISABLED' || !entry.scores) continue;
    const entryWords = nameWordsOf(entry.name);
    const shared = words.filter((word) => found(word, ` ${entryWords.join(' ')}`)).length;
    if (shared === 0) continue;
    const material = materialWords.some((word) => found(word, ` ${entry.search}`)) ? 0.1 : 0;
    const match = Math.min(1, (2 * shared) / (words.length + entryWords.length) + material);
    const same_unit = Boolean(unit) && entry.reference_unit === unit;
    // A reference in the draft's unit can be multiplied with its amount, so it outranks a slightly better name.
    const rank = match + (same_unit ? 0.25 : 0);
    if (!best || rank > best.rank) best = { entry, match: Number(match.toFixed(3)), same_unit, rank };
  }
  return best && best.match >= MIN_REFERENCE_MATCH ? { entry: best.entry, match: best.match, same_unit: best.same_unit } : undefined;
}

export function scoreEnvironment(offer: Offer, catalog: CatalogEntry[]): EnvironmentScore | undefined {
  const reference = findReference(offer, catalog);
  if (!reference) return undefined;
  const scores = reference.entry.scores;
  const perUnit = scores?.gwp?.a1_a3 ?? scores?.gwp?.total;
  const avoided = reference.same_unit && perUnit !== undefined && offer.amount !== undefined ? Number((perUnit * offer.amount).toPrecision(6)) : undefined;
  const cpx = scores?.cpx?.score;
  const parts = [
    ...(avoided !== undefined ? [Math.min(1, Math.log10(1 + Math.max(0, avoided)) / Math.log10(1 + FULL_GWP_KG))] : []),
    ...(cpx !== undefined ? [cpx] : []),
  ];
  if (parts.length === 0) return undefined;
  return {
    score: Number((parts.reduce((sum, part) => sum + part, 0) / parts.length).toFixed(3)),
    reference: { product_id: reference.entry.product_id, name: reference.entry.name, match: reference.match, same_unit: reference.same_unit },
    gwp_per_unit: perUnit,
    gwp_unit: scores?.gwp?.unit,
    gwp_avoided: avoided,
    cpx,
  };
}

// ---------------------------------------------------------------- the three together

export interface ScoringData {
  /** The synced product catalogue; empty when it was never synced. */
  catalog: CatalogEntry[];
  takeback: TakebackSystem[];
  wanted: WantedRecord[];
}

export interface DraftScore {
  /** 0 to 1 over the parts that exist; absent when none does. */
  total?: number;
  environment?: EnvironmentScore;
  /** Absent when there are no take-back systems to match against. `score` is the best match's, 0 without a match. */
  takeback?: { score: number; matches: TakebackMatch[] };
  /** Absent when there are no wanted records. `score` is the best match's, 0 without a match. */
  wanted?: { score: number; matches: WantedMatch[] };
}

/** The three parts count the same for now. */
export const SCORE_WEIGHTS = { environment: 1, wanted: 1, takeback: 1 } as const;

/** How many matches a score carries. */
const MATCHES_KEPT = 5;

export function scoreOffer(offer: Offer, data: ScoringData, now: Date = new Date()): DraftScore {
  const environment = scoreEnvironment(offer, data.catalog);
  const takebackMatches = data.takeback.length > 0 ? matchTakeback(offer, data.takeback, now) : undefined;
  const wantedMatches = data.wanted.length > 0 ? matchWanted(offer, data.wanted) : undefined;
  const takeback = takebackMatches && { score: takebackMatches[0]?.score ?? 0, matches: takebackMatches.slice(0, MATCHES_KEPT) };
  const wanted = wantedMatches && { score: wantedMatches[0]?.score ?? 0, matches: wantedMatches.slice(0, MATCHES_KEPT) };
  const parts = [
    ...(environment ? [[SCORE_WEIGHTS.environment, environment.score] as const] : []),
    ...(wanted ? [[SCORE_WEIGHTS.wanted, wanted.score] as const] : []),
    ...(takeback ? [[SCORE_WEIGHTS.takeback, takeback.score] as const] : []),
  ];
  const weight = parts.reduce((sum, [share]) => sum + share, 0);
  const total = weight > 0 ? Number((parts.reduce((sum, [share, score]) => sum + share * score, 0) / weight).toFixed(3)) : undefined;
  return { total, environment, takeback, wanted };
}
