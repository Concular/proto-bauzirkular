/**
 * Matching ("Zuordnung"): what a draft is, and who might take it. Scoring (`scoring.ts`) only
 * reads what this finds.
 *
 * - Product class: the draft's own `produktklasse`, a code of Concore's product class catalog
 *   (`AB.01.02`). It is the easiest path to everything else.
 * - Reference product: the catalogue product whose figures (GWP, CPX) stand in for the draft.
 *   First among the products of the draft's class (or a class below or above it), ranked by
 *   name; only where none has a class, by name across the whole catalogue, and then only above
 *   the organisation's threshold. A product a person chose wins over both.
 * - Takers: take-back systems and wanted records, joined by the class.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import type { CatalogEntry } from './catalog';
import type { ConcoreUnit } from './contracts';
import { type CriterionWeights, DEFAULT_CRITERION_WEIGHTS, type Offer, classFit } from './matching';
import { fold } from './text';
import { type TakebackMatch, type TakebackSystem, matchTakeback } from './takeback';
import { type WantedMatch, type WantedRecord, matchWanted } from './wanted';

/** What an organisation sets for matching. */
export interface MatchingSettings {
  /** Below this share of common words in the two names (0 to 1), a product found by name is no reference. */
  min_reference_match: number;
  /** How much each criterion counts in the fit of a take-back or wanted match (applied when routes are valued). */
  criteria: CriterionWeights;
}

export const DEFAULT_MATCHING_SETTINGS: MatchingSettings = { min_reference_match: 0.5, criteria: DEFAULT_CRITERION_WEIGHTS };

/** The thresholds the settings screen offers for a reference found by name. */
export const REFERENCE_MATCH_STEPS = [0.3, 0.5, 0.7] as const;

/** How a reference was found: a person chose it, it shares the draft's class, or only its name fits. */
export type ReferenceSource = 'chosen' | 'class' | 'name';

export interface ReferenceMatch {
  entry: CatalogEntry;
  source: ReferenceSource;
  /** 0 to 1: the share of common words in the two names; 1 for a chosen product. */
  match: number;
  /** The reference is in the draft's unit, so its GWP can be multiplied with the draft's amount. */
  same_unit: boolean;
}

const REFERENCE_UNIT: Record<ConcoreUnit, string> = { m: 'M', 'm²': 'M2', 'm³': 'M3', kg: 'KG', Stück: 'PCS' };

/** The words of a name that say what it is: three letters or more, no bare numbers. */
const nameWordsOf = (name: string) => [...new Set(fold(name).split(' ').filter((word) => word.length >= 3 && !/^\d+$/.test(word)))];

/** Is the entry in the reference unit of the offer? */
const sameUnit = (offer: Offer, entry: CatalogEntry) => Boolean(offer.unit) && entry.reference_unit === REFERENCE_UNIT[offer.unit!];

/** A catalogue product that can stand in for a draft: active and with scores. */
const usable = (entry: CatalogEntry) => entry.status !== 'DISABLED' && Boolean(entry.scores);

/**
 * How well a catalogue product's name fits the offer's, 0 to 1, counted both ways (a ceiling
 * build-up that merely ends in "Linoleum" is no reference for linoleum), a little more when it
 * also names the offer's material. A word of the offer found whole counts fully; found only inside
 * a longer word, half (German compounds: "Wand" is in "Holzständerwand", but also in "Wandgerät").
 * Undefined without a whole word in common: fragments alone are no match.
 */
export function nameMatch(offer: Pick<Offer, 'name' | 'material'>, entry: Pick<CatalogEntry, 'name' | 'search'>): number | undefined {
  const words = nameWordsOf(offer.name);
  if (words.length === 0) return undefined;
  const materialWords = nameWordsOf(offer.material ?? '').filter((word) => !words.includes(word));
  const entryWords = nameWordsOf(entry.name);
  const credits = words.map((word): number => (entryWords.includes(word) ? 1 : word.length >= 4 && entryWords.some((entryWord) => entryWord.includes(word)) ? 0.5 : 0));
  if (!credits.includes(1)) return undefined;
  const shared = credits.reduce((sum, value) => sum + value, 0);
  const found = (word: string) => ` ${entry.search}`.includes(` ${word}`) || (word.length >= 4 && entry.search.includes(word));
  const material = materialWords.some(found) ? 0.1 : 0;
  return Number(Math.min(1, (2 * shared) / (words.length + entryWords.length) + material).toFixed(3));
}

/** The best of these candidates: one in the offer's unit first (it can be multiplied with the amount), then the better name. */
function best(offer: Offer, candidates: { entry: CatalogEntry; match: number }[]): { entry: CatalogEntry; match: number; same_unit: boolean } | undefined {
  let found: { entry: CatalogEntry; match: number; same_unit: boolean } | undefined;
  for (const candidate of candidates) {
    const same_unit = sameUnit(offer, candidate.entry);
    if (!found || Number(same_unit) - Number(found.same_unit) > 0 || (same_unit === found.same_unit && candidate.match > found.match)) found = { ...candidate, same_unit };
  }
  return found;
}

/**
 * The reference of an offer by its class: among the usable products whose class is the offer's,
 * below it or above it, the best by unit and name (a name sharing nothing still qualifies, since
 * the class already says what it is).
 */
export function findReferenceByClass(offer: Offer, catalog: CatalogEntry[]): ReferenceMatch | undefined {
  const offered = offer.product_class?.trim();
  if (!offered) return undefined;
  const candidates = catalog
    .filter((entry) => usable(entry) && entry.product_class?.code && classFit(entry.product_class.code, offered) !== 'no')
    .map((entry) => ({ entry, match: nameMatch(offer, entry) ?? 0 }));
  const found = best(offer, candidates);
  return found && { ...found, source: 'class' };
}

/**
 * The reference of an offer by name alone: among the usable products whose name fits at least
 * `minMatch`, the best by unit and name. The threshold comes first, so a weak candidate in the
 * right unit never hides a good one in another.
 */
export function findReferenceByName(offer: Offer, catalog: CatalogEntry[], minMatch: number = DEFAULT_MATCHING_SETTINGS.min_reference_match): ReferenceMatch | undefined {
  const candidates = catalog.flatMap((entry) => {
    const match = usable(entry) ? nameMatch(offer, entry) : undefined;
    return match !== undefined && match >= minMatch ? [{ entry, match }] : [];
  });
  const found = best(offer, candidates);
  return found && { ...found, source: 'name' };
}

/** A product a person chose, whatever its name; none when it is no longer in the synced catalogue. */
export function chosenReference(offer: Offer, catalog: CatalogEntry[], chosenId: string): ReferenceMatch | undefined {
  const entry = catalog.find((candidate) => candidate.product_id === chosenId);
  return entry && { entry, source: 'chosen', match: 1, same_unit: sameUnit(offer, entry) };
}

export interface MatchingData {
  /** The synced product catalogue; empty when it was never synced. */
  catalog: CatalogEntry[];
  takeback: TakebackSystem[];
  wanted: WantedRecord[];
}

export interface OfferMatches {
  /** The offer's product class code, when it has one. */
  product_class?: string;
  /** The reference product: chosen, by class, or by name above the threshold. */
  reference?: ReferenceMatch;
  /**
   * For a reference found by name: the one each threshold of `REFERENCE_MATCH_STEPS` gives, so a
   * screen can try another threshold without the catalogue at hand. Empty otherwise.
   */
  by_threshold: { min: number; reference: ReferenceMatch | undefined }[];
  /** A person chose a reference that is no longer in the synced catalogue. */
  chosen_missing: boolean;
  takeback: TakebackMatch[];
  wanted: WantedMatch[];
  /** Whether there was anything to match against: take-back systems loaded, open wanted records, a catalogue. */
  matchable: { takeback: boolean; wanted: boolean; catalog: boolean };
}

/**
 * Everything an offer is matched with. Take-back systems and wanted records need the offer's
 * class: without one, none is matched (a record without classes would otherwise take anything).
 */
export function matchOffer(
  offer: Offer,
  data: MatchingData,
  settings: MatchingSettings = DEFAULT_MATCHING_SETTINGS,
  now: Date = new Date(),
  options: { reference_id?: string } = {},
): OfferMatches {
  const product_class = offer.product_class?.trim() || undefined;
  const chosen = options.reference_id ? chosenReference(offer, data.catalog, options.reference_id) : undefined;
  const byClass = chosen ? undefined : findReferenceByClass(offer, data.catalog);
  const by_threshold = chosen || byClass ? [] : REFERENCE_MATCH_STEPS.map((min) => ({ min, reference: findReferenceByName(offer, data.catalog, min) }));
  const byName = by_threshold.find((step) => step.min === settings.min_reference_match)?.reference ?? (chosen || byClass ? undefined : findReferenceByName(offer, data.catalog, settings.min_reference_match));
  return {
    product_class,
    reference: chosen ?? byClass ?? byName,
    by_threshold,
    chosen_missing: Boolean(options.reference_id) && !chosen,
    // Ranked with the default weights: the settings' weights are applied when the routes are valued
    // (`scoring.ts`), so a screen can try other weights on the same matches.
    takeback: product_class && data.takeback.length > 0 ? matchTakeback(offer, data.takeback, now) : [],
    wanted: product_class && data.wanted.length > 0 ? matchWanted(offer, data.wanted) : [],
    matchable: { takeback: data.takeback.length > 0, wanted: data.wanted.some((record) => record.status === 'open'), catalog: data.catalog.length > 0 },
  };
}
