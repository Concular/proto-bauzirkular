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
 * The numbers the heuristic turns on (how much each part and each match criterion counts, where
 * the GWP scale ends, how alike a reference must be) are `ScoringSettings`: an organisation may
 * set its own, and `DEFAULT_SCORING_SETTINGS` holds everything else. `scoreInputs` gathers what
 * does not depend on them, `scoreFromInputs` turns that into scores, so a screen can try other
 * settings without the catalogue or the records at hand.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import type { CatalogEntry } from './catalog';
import { fold } from './text';
import type { ConcoreUnit, Draft, PropertyValue } from './contracts';
import { type Criterion, type CriterionWeights, type Dimension, type GeoPoint, type MatchReason, type Offer, CRITERIA, DEFAULT_CRITERION_WEIGHTS, matchScore } from './matching';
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
 * keeps its code. `location` is where the building is, when the caller knows it; `productClass`
 * a class a person chose for scoring (`ScoringChoice`).
 */
export function offerOfDraft(
  product: Draft,
  instances: Draft[] = [],
  options: { label?: (slug: string, value: string) => string; location?: GeoPoint; productClass?: string } = {},
): Offer {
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
    // A class a person chose for scoring wins over what the draft carries.
    product_class: options.productClass ?? text(read('produktklasse')),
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

// ---------------------------------------------------------------- settings

export interface ScoringSettings {
  /** How much each part counts in the total. 0 leaves a part out. */
  parts: { environment: number; wanted: number; takeback: number };
  environment: {
    /** Avoided emissions in kg CO₂e that count as the full GWP score. The scale is logarithmic. */
    full_gwp_kg: number;
    /** Below this share of common words in the two names (0 to 1), a catalogue product is no reference. */
    min_reference_match: number;
    /** How much the avoided GWP and the reference's CPX count in the environment score. 0 leaves one out. */
    gwp_weight: number;
    cpx_weight: number;
  };
  /** How much each criterion counts in the score of a take-back or wanted match. */
  criteria: CriterionWeights;
}

/**
 * Weights are relative within their group (the parts, GWP against CPX, the criteria): only their
 * ratios count. They run from 0 (left out) to 3, the levels the settings screen offers.
 */
export const DEFAULT_SCORING_SETTINGS: ScoringSettings = {
  parts: { environment: 2, wanted: 2, takeback: 2 },
  environment: { full_gwp_kg: 10_000, min_reference_match: 0.5, gwp_weight: 2, cpx_weight: 2 },
  criteria: DEFAULT_CRITERION_WEIGHTS,
};

/** The range each setting may take; a server function validates against it, a reader clamps to it. */
/**
 * The values each setting can take, the steps the settings screen offers: a weight is a level
 * from 0 (left out) to 3, the full-score GWP a power of ten, the name match lenient, medium or
 * strict.
 */
export const SCORING_STEPS = {
  weight: [0, 1, 2, 3],
  full_gwp_kg: [1_000, 10_000, 100_000],
  min_reference_match: [0.3, 0.5, 0.7],
} as const;

/** The step nearest to a stored value (on a log scale for the GWP), or the fallback. */
const nearest = (value: unknown, fallback: number, steps: readonly number[], log = false) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || (log && value <= 0)) return fallback;
  const distance = (step: number) => Math.abs(log ? Math.log10(step) - Math.log10(value) : step - value);
  return steps.reduce((best, step) => (distance(step) < distance(best) ? step : best));
};
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/**
 * Settings as stored, completed with the defaults and moved to the nearest of `SCORING_STEPS`: a
 * setting added later, or one stored out of range, never breaks a score.
 */
export function normalizeScoringSettings(value: unknown): ScoringSettings {
  const stored = record(value);
  const parts = record(stored.parts);
  const environment = record(stored.environment);
  const criteria = record(stored.criteria);
  const defaults = DEFAULT_SCORING_SETTINGS;
  const weight = (from: Record<string, unknown>, key: string, fallback: number) => nearest(from[key], fallback, SCORING_STEPS.weight);
  return {
    parts: {
      environment: weight(parts, 'environment', defaults.parts.environment),
      wanted: weight(parts, 'wanted', defaults.parts.wanted),
      takeback: weight(parts, 'takeback', defaults.parts.takeback),
    },
    environment: {
      full_gwp_kg: nearest(environment.full_gwp_kg, defaults.environment.full_gwp_kg, SCORING_STEPS.full_gwp_kg, true),
      min_reference_match: nearest(environment.min_reference_match, defaults.environment.min_reference_match, SCORING_STEPS.min_reference_match),
      gwp_weight: weight(environment, 'gwp_weight', defaults.environment.gwp_weight),
      cpx_weight: weight(environment, 'cpx_weight', defaults.environment.cpx_weight),
    },
    criteria: Object.fromEntries(CRITERIA.map((criterion) => [criterion, weight(criteria, criterion, defaults.criteria[criterion])])) as Record<Criterion, number>,
  };
}

// ---------------------------------------------------------------- environment

const REFERENCE_UNIT: Record<ConcoreUnit, string> = { m: 'M', 'm²': 'M2', 'm³': 'M3', kg: 'KG', Stück: 'PCS' };

export interface EnvironmentScore {
  /** 0 to 1: the weighted mean of the avoided-GWP score and the CPX, whichever exist. */
  score: number;
  /**
   * The catalogue product the figures are taken from, and how well it fits the draft (0 to 1).
   * `chosen` when a person picked it: its match is then 1.
   */
  reference: { product_id: string; name: string; match: number; same_unit: boolean; chosen: boolean };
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
 * how far to trust it; below `minMatch` there is no reference.
 *
 * A word of the offer found whole in the product's name counts fully; found only inside a longer
 * word, half (German compounds: "Wand" is in "Holzständerwand", but also in "Wandgerät"). A
 * product needs at least one whole word in common: fragments alone are no reference.
 */
export function findReference(
  offer: Offer,
  catalog: CatalogEntry[],
  minMatch: number = DEFAULT_SCORING_SETTINGS.environment.min_reference_match,
): { entry: CatalogEntry; match: number; same_unit: boolean } | undefined {
  const words = nameWordsOf(offer.name);
  const materialWords = nameWordsOf(offer.material ?? '').filter((word) => !words.includes(word));
  if (words.length === 0) return undefined;
  const unit = offer.unit ? REFERENCE_UNIT[offer.unit] : undefined;
  /** 1 for a whole word of the name, 0.5 for part of a longer one (four letters or more), else 0. */
  const credit = (word: string, entryWords: string[]): number => (entryWords.includes(word) ? 1 : word.length >= 4 && entryWords.some((entryWord) => entryWord.includes(word)) ? 0.5 : 0);
  const found = (word: string, haystack: string) => haystack.includes(` ${word}`) || (word.length >= 4 && haystack.includes(word));
  let best: { entry: CatalogEntry; match: number; same_unit: boolean; rank: number } | undefined;
  for (const entry of catalog) {
    if (entry.status === 'DISABLED' || !entry.scores) continue;
    const entryWords = nameWordsOf(entry.name);
    const credits = words.map((word) => credit(word, entryWords));
    if (!credits.includes(1)) continue;
    const shared = credits.reduce((sum, value) => sum + value, 0);
    const material = materialWords.some((word) => found(word, ` ${entry.search}`)) ? 0.1 : 0;
    const match = Math.min(1, (2 * shared) / (words.length + entryWords.length) + material);
    const same_unit = Boolean(unit) && entry.reference_unit === unit;
    // A reference in the draft's unit can be multiplied with its amount, so it outranks a slightly better name.
    const rank = match + (same_unit ? 0.25 : 0);
    if (!best || rank > best.rank) best = { entry, match: Number(match.toFixed(3)), same_unit, rank };
  }
  return best && best.match >= minMatch ? { entry: best.entry, match: best.match, same_unit: best.same_unit } : undefined;
}

/**
 * The reference of an offer: the catalogue product a person chose (whatever its name, so its
 * match is 1), or else the one `findReference` finds. A chosen product that is not in the synced
 * catalogue is no reference.
 */
function referenceOf(offer: Offer, catalog: CatalogEntry[], minMatch: number, chosenId: string | undefined) {
  if (!chosenId) {
    const found = findReference(offer, catalog, minMatch);
    return found && { ...found, chosen: false };
  }
  const entry = catalog.find((candidate) => candidate.product_id === chosenId);
  const unit = offer.unit ? REFERENCE_UNIT[offer.unit] : undefined;
  return entry && { entry, match: 1, same_unit: Boolean(unit) && entry.reference_unit === unit, chosen: true };
}

/** The figures of a reference that a score is made of. */
function referenceFigures(offer: Offer, reference: { entry: CatalogEntry; same_unit: boolean }) {
  const scores = reference.entry.scores;
  const perUnit = scores?.gwp?.a1_a3 ?? scores?.gwp?.total;
  const avoided = reference.same_unit && perUnit !== undefined && offer.amount !== undefined ? Number((perUnit * offer.amount).toPrecision(6)) : undefined;
  return { perUnit, unit: scores?.gwp?.unit, avoided, cpx: scores?.cpx?.score };
}

/** 0 to 1 from the avoided GWP and the CPX, weighted as the settings say; undefined when neither counts. */
export function environmentScoreOf(avoided: number | undefined, cpx: number | undefined, settings: ScoringSettings['environment'] = DEFAULT_SCORING_SETTINGS.environment): number | undefined {
  const parts = [
    ...(avoided !== undefined && settings.gwp_weight > 0
      ? [[settings.gwp_weight, Math.min(1, Math.log10(1 + Math.max(0, avoided)) / Math.log10(1 + settings.full_gwp_kg))] as const]
      : []),
    ...(cpx !== undefined && settings.cpx_weight > 0 ? [[settings.cpx_weight, cpx] as const] : []),
  ];
  const weight = parts.reduce((sum, [share]) => sum + share, 0);
  return weight > 0 ? Number((parts.reduce((sum, [share, score]) => sum + share * score, 0) / weight).toFixed(3)) : undefined;
}

export function scoreEnvironment(
  offer: Offer,
  catalog: CatalogEntry[],
  settings: ScoringSettings['environment'] = DEFAULT_SCORING_SETTINGS.environment,
  chosenReferenceId?: string,
): EnvironmentScore | undefined {
  const reference = referenceOf(offer, catalog, settings.min_reference_match, chosenReferenceId);
  if (!reference) return undefined;
  const figures = referenceFigures(offer, reference);
  const score = environmentScoreOf(figures.avoided, figures.cpx, settings);
  if (score === undefined) return undefined;
  return {
    score,
    reference: { product_id: reference.entry.product_id, name: reference.entry.name, match: reference.match, same_unit: reference.same_unit, chosen: reference.chosen },
    gwp_per_unit: figures.perUnit,
    gwp_unit: figures.unit,
    gwp_avoided: figures.avoided,
    cpx: figures.cpx,
  };
}

// ---------------------------------------------------------------- the three together

export interface ScoringData {
  /** The synced product catalogue; empty when it was never synced. */
  catalog: CatalogEntry[];
  takeback: TakebackSystem[];
  wanted: WantedRecord[];
  /** The organisation's settings; the defaults when absent. */
  settings?: ScoringSettings;
}

/** What a person chose for one offer's score (the product class goes into the offer). */
export interface ScoringOptions {
  /** The catalogue product to compare with, in place of the one found by name. */
  reference_id?: string;
}

export interface DraftScore {
  /** 0 to 1 over the parts that exist; absent when none does. */
  total?: number;
  environment?: EnvironmentScore;
  /**
   * Absent when there are no take-back systems to match against, or the offer has no product
   * class to match with. `score` is the best match's, 0 without a match.
   */
  takeback?: { score: number; matches: TakebackMatch[] };
  /** Absent when there are no wanted records, or the offer has no product class. `score` is the best match's, 0 without a match. */
  wanted?: { score: number; matches: WantedMatch[] };
  /**
   * True when the offer has no product class. Matching starts from the class, so without one
   * nothing could match: take-back and wanted are left out rather than counted as 0.
   */
  missing_class: boolean;
}

/** How many matches a score carries. */
const MATCHES_KEPT = 5;

type PartScores = { environment?: number; wanted?: number; takeback?: number };

/** The weighted mean of the parts there are; a part weighted 0 is left out. */
function totalOf(parts: PartScores, weights: ScoringSettings['parts']): number | undefined {
  const counted = (['environment', 'wanted', 'takeback'] as const).flatMap((part) => (parts[part] !== undefined && weights[part] > 0 ? [[weights[part], parts[part]!] as const] : []));
  const weight = counted.reduce((sum, [share]) => sum + share, 0);
  return weight > 0 ? Number((counted.reduce((sum, [share, score]) => sum + share * score, 0) / weight).toFixed(3)) : undefined;
}

/** Take-back systems and wanted records are joined to an offer by its product class. */
const hasClass = (offer: Offer) => Boolean(offer.product_class?.trim());

export function scoreOffer(offer: Offer, data: ScoringData, now: Date = new Date(), options: ScoringOptions = {}): DraftScore {
  const settings = data.settings ?? DEFAULT_SCORING_SETTINGS;
  const environment = scoreEnvironment(offer, data.catalog, settings.environment, options.reference_id);
  const missing_class = !hasClass(offer);
  const takebackMatches = data.takeback.length > 0 && !missing_class ? matchTakeback(offer, data.takeback, now, settings.criteria) : undefined;
  const wantedMatches = data.wanted.length > 0 && !missing_class ? matchWanted(offer, data.wanted, settings.criteria) : undefined;
  const takeback = takebackMatches && { score: takebackMatches[0]?.score ?? 0, matches: takebackMatches.slice(0, MATCHES_KEPT) };
  const wanted = wantedMatches && { score: wantedMatches[0]?.score ?? 0, matches: wantedMatches.slice(0, MATCHES_KEPT) };
  return { total: totalOf({ environment: environment?.score, wanted: wanted?.score, takeback: takeback?.score }, settings.parts), environment, takeback, wanted, missing_class };
}

// ---------------------------------------------------------------- trying other settings

/**
 * What a score is made of that no setting changes: the best reference however well it fits, its
 * avoided GWP and CPX, and the criteria of every match. Small enough to send to a browser.
 */
export interface ScoreInputs {
  environment?: { match: number; avoided?: number; cpx?: number };
  /** The reasons of each take-back match; absent when there are no take-back systems or the offer has no product class. */
  takeback?: MatchReason[][];
  /** The reasons of each wanted match; absent when there are no wanted records or the offer has no product class. */
  wanted?: MatchReason[][];
}

export function scoreInputs(offer: Offer, data: ScoringData, now: Date = new Date(), options: ScoringOptions = {}): ScoreInputs {
  const reference = referenceOf(offer, data.catalog, 0, options.reference_id);
  const figures = reference && referenceFigures(offer, reference);
  return {
    environment: reference && figures ? { match: reference.match, avoided: figures.avoided, cpx: figures.cpx } : undefined,
    // A match is a match whatever the weights: they only change its score.
    takeback: data.takeback.length > 0 && hasClass(offer) ? matchTakeback(offer, data.takeback, now).map((match) => match.reasons) : undefined,
    wanted: data.wanted.length > 0 && hasClass(offer) ? matchWanted(offer, data.wanted).map((match) => match.reasons) : undefined,
  };
}

/** The scores `scoreOffer` gives with these settings, from the inputs alone. */
export function scoreFromInputs(inputs: ScoreInputs, settings: ScoringSettings): PartScores & { total?: number } {
  const env = inputs.environment;
  const environment = env && env.match >= settings.environment.min_reference_match ? environmentScoreOf(env.avoided, env.cpx, settings.environment) : undefined;
  const best = (matches: MatchReason[][] | undefined) => matches && Math.max(0, ...matches.map((reasons) => matchScore(reasons, settings.criteria)));
  const parts = { environment, takeback: best(inputs.takeback), wanted: best(inputs.wanted) };
  return { ...parts, total: totalOf(parts, settings.parts) };
}
