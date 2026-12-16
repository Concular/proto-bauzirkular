/**
 * Scores an audit draft for how relevant it is to get it out of the building intact, 0 to 1.
 * What the draft is matched with (its product class, the reference product, the takers) comes from
 * `draft-matching.ts`; this module only values it.
 *
 * - Vetoes first: a property value the organisation names (pollutants, say) excludes a draft or
 *   marks it for a person to check.
 * - Routes: every take-back system and wanted record that fits is a way out. Each is valued in
 *   EUR, as far as it is known: what the taker pays (or charges) and the avoided CO₂e at the
 *   organisation's CO₂ price. Dismantling, disposal and transport are left out for now: they
 *   depend too much on the element for one rate to say anything. The match's fit makes that an
 *   expected value; a log scale makes it a score.
 * - Potential: without a taker that pays off, what remains is the environment potential of the
 *   reference product (avoided GWP of making it new, its Concular CPX), capped. Without a
 *   reference there is no potential, and the score says so instead of counting it as zero.
 *
 * The score is the better of the best route and the potential. Next to it, a confidence (0 to 1,
 * with reasons) says how far to trust it: how sure the extraction was, how the reference was
 * found, what a match leaves open, what is not priced.
 *
 * Everything here is a heuristic for the prototype; every figure says what it is built on.
 * `ScoringSettings` hold what an organisation may set; `scoreInputs` gathers what does not depend
 * on them, `scoreFromInputs` turns that into a score, so a screen can try other settings without
 * the catalogue or the records at hand.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import { fold } from './text';
import type { ConcoreUnit, Draft, PropertyValue } from './contracts';
import {
  DEFAULT_MATCHING_SETTINGS,
  type MatchingData,
  type MatchingSettings,
  type OfferMatches,
  type ReferenceMatch,
  type ReferenceSource,
  REFERENCE_MATCH_STEPS,
  matchOffer,
} from './draft-matching';
import { type Criterion, type Dimension, type GeoPoint, type MatchReason, type Offer, CRITERIA, matchScore } from './matching';
import type { TakebackMatch } from './takeback';
import type { WantedMatch } from './wanted';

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
    properties: propertiesOf([product, ...instances]),
    // A draft a person edited was checked by them; otherwise the least sure source counts.
    confidence: product.edited_by_user ? 1 : Math.min(1, ...[product, ...instances].flatMap((draft) => draft.sources.map((source) => source.confidence))),
  };
}

/** Every property value of the drafts as text (`true` for a yes), by slug: what vetoes look at. */
function propertiesOf(drafts: Draft[]): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  for (const draft of drafts) {
    for (const [slug, value] of Object.entries(draft.item.properties)) {
      const found = typeof value === 'boolean' ? [String(value)] : Array.isArray(value) ? value : typeof value === 'string' ? [value] : value && typeof value === 'object' ? [String(value.value)] : [];
      values[slug] = [...new Set([...(values[slug] ?? []), ...found.filter((entry) => entry.trim())])];
    }
  }
  return values;
}

// ---------------------------------------------------------------- settings

/** `exclude`: the draft scores 0 and says why. `check`: it is scored, and marked for a person to check. */
export type VetoEffect = 'exclude' | 'check';

/** A property value that excludes a draft, or marks it to be checked. */
export interface VetoRule {
  /**
   * The property's slug, or a word in it (`schadstoffbelastung` also finds
   * `schadstoffbelastung-vorhanden`): audits name their properties differently.
   */
  property: string;
  /** The value that triggers the rule, as stored: `true` for a yes, a choice's value. */
  value: string;
  effect: VetoEffect;
}

export interface ScoringSettings {
  vetoes: VetoRule[];
  /** What the draft is matched with (`draft-matching.ts`). */
  matching: MatchingSettings;
  routes: {
    /** What one tonne of avoided CO₂e is worth in a route's value, EUR. 0 leaves CO₂ out. */
    co2_price_eur_t: number;
    /** A route's expected value in EUR that counts as the full score. The scale is logarithmic. */
    full_value_eur: number;
    /** How much a draft can score from its environment potential alone, without a taker (0 to 1). */
    potential_cap: number;
  };
  environment: {
    /** Avoided emissions in kg CO₂e that count as the full GWP score. The scale is logarithmic. */
    full_gwp_kg: number;
    /** How much the avoided GWP and the reference's CPX count in the environment potential. 0 leaves one out. */
    gwp_weight: number;
    cpx_weight: number;
  };
}

/**
 * Weights are relative within their group (GWP against CPX, the criteria): only their ratios
 * count, from 0 (left out) to 3.
 */
export const DEFAULT_SCORING_SETTINGS: ScoringSettings = {
  vetoes: [
    { property: 'schadstoffbelastung', value: 'true', effect: 'exclude' },
    { property: 'schadstoffverdacht', value: 'true', effect: 'check' },
  ],
  matching: DEFAULT_MATCHING_SETTINGS,
  routes: {
    co2_price_eur_t: 100,
    full_value_eur: 1_000,
    potential_cap: 0.5,
  },
  environment: { full_gwp_kg: 10_000, gwp_weight: 2, cpx_weight: 2 },
};

/** The values a stepped setting can take, the steps the settings screen offers. */
export const SCORING_STEPS = {
  weight: [0, 1, 2, 3],
  full_gwp_kg: [1_000, 10_000, 100_000],
  min_reference_match: REFERENCE_MATCH_STEPS,
  co2_price_eur_t: [0, 50, 100, 250],
  full_value_eur: [100, 1_000, 10_000],
  potential_cap: [0, 0.25, 0.5, 1],
} as const;

/** How many veto rules an organisation may keep, and how long their texts may be. */
export const SCORING_LIMITS = { vetoes: 20, text: 100 } as const;

/** The step nearest to a stored value (on a log scale for the GWP and EUR), or the fallback. */
const nearest = (value: unknown, fallback: number, steps: readonly number[], log = false) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || (log && value <= 0)) return fallback;
  const distance = (step: number) => (log && step === 0 ? Infinity : Math.abs(log ? Math.log10(step) - Math.log10(value) : step - value));
  return steps.reduce((best, step) => (distance(step) < distance(best) ? step : best));
};
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function vetoRulesOf(value: unknown): VetoRule[] {
  if (!Array.isArray(value)) return DEFAULT_SCORING_SETTINGS.vetoes;
  return value
    .map(record)
    .filter((rule) => typeof rule.property === 'string' && rule.property.trim() && typeof rule.value === 'string' && rule.value.trim() && (rule.effect === 'exclude' || rule.effect === 'check'))
    .slice(0, SCORING_LIMITS.vetoes)
    .map((rule) => ({ property: (rule.property as string).trim().slice(0, SCORING_LIMITS.text), value: (rule.value as string).trim().slice(0, SCORING_LIMITS.text), effect: rule.effect as VetoEffect }));
}

/**
 * Settings as stored, completed with the defaults: stepped settings move to the nearest step,
 * settings no longer used are dropped. A setting added later, or one stored out of range, never
 * breaks a score. Settings stored before routes existed keep their environment and criteria;
 * those stored before matching had its own group keep their threshold and criteria.
 */
export function normalizeScoringSettings(value: unknown): ScoringSettings {
  const stored = record(value);
  const routes = record(stored.routes);
  const environment = record(stored.environment);
  const matching = record(stored.matching);
  const criteria = record(matching.criteria ?? stored.criteria);
  const defaults = DEFAULT_SCORING_SETTINGS;
  const weight = (from: Record<string, unknown>, key: string, fallback: number) => nearest(from[key], fallback, SCORING_STEPS.weight);
  return {
    vetoes: vetoRulesOf(stored.vetoes),
    matching: {
      min_reference_match: nearest(matching.min_reference_match ?? environment.min_reference_match, defaults.matching.min_reference_match, SCORING_STEPS.min_reference_match),
      criteria: Object.fromEntries(CRITERIA.map((criterion) => [criterion, weight(criteria, criterion, defaults.matching.criteria[criterion])])) as Record<Criterion, number>,
    },
    routes: {
      co2_price_eur_t: nearest(routes.co2_price_eur_t, defaults.routes.co2_price_eur_t, SCORING_STEPS.co2_price_eur_t),
      full_value_eur: nearest(routes.full_value_eur, defaults.routes.full_value_eur, SCORING_STEPS.full_value_eur, true),
      potential_cap: nearest(routes.potential_cap, defaults.routes.potential_cap, SCORING_STEPS.potential_cap),
    },
    environment: {
      full_gwp_kg: nearest(environment.full_gwp_kg, defaults.environment.full_gwp_kg, SCORING_STEPS.full_gwp_kg, true),
      gwp_weight: weight(environment, 'gwp_weight', defaults.environment.gwp_weight),
      cpx_weight: weight(environment, 'cpx_weight', defaults.environment.cpx_weight),
    },
  };
}

// ---------------------------------------------------------------- vetoes

const slugKey = (text: string) => fold(text).replace(/ /g, '');

/**
 * The property a rule names among these slugs: the same slug; else, of those that contain the
 * rule's word, the one that is nothing but that word (`schadstoffbelastung` rather than
 * `schadstoffbelastung-art`), else the shortest, else the first by alphabet. Independent of the
 * order of `slugs`, so a screen and the score resolve a rule the same way.
 */
export function vetoProperty(rule: Pick<VetoRule, 'property'>, slugs: string[]): string | undefined {
  if (slugs.includes(rule.property)) return rule.property;
  const key = slugKey(rule.property);
  if (!key) return undefined;
  const candidates = slugs.filter((slug) => slugKey(slug).includes(key));
  return candidates.sort((a, b) => Number(slugKey(b) === key) - Number(slugKey(a) === key) || a.length - b.length || a.localeCompare(b))[0];
}

export interface VetoHit {
  rule: VetoRule;
  /** The slug the rule found. */
  property: string;
}

/**
 * The rules a draft triggers, by effect, and the excluding rules it leaves unanswered (no value, or
 * "not specified"): a draft that might be excluded is less certain. A value on any instance counts.
 * `asked` are the slugs of the audit's properties: a rule counts as unanswered only when its
 * property is among them or carries a value somewhere ("not specified"). A property the audit does
 * not have cannot be answered, so it says nothing.
 */
export function vetoesOf(
  properties: Record<string, string[]>,
  rules: VetoRule[],
  asked: string[] = [],
): { excluded: VetoHit[]; checks: VetoHit[]; unanswered: VetoRule[] } {
  const slugs = [...new Set([...asked, ...Object.keys(properties)])];
  const result = { excluded: [] as VetoHit[], checks: [] as VetoHit[], unanswered: [] as VetoRule[] };
  for (const rule of rules) {
    const property = vetoProperty(rule, slugs);
    const values = property ? (properties[property] ?? []).filter((value) => value !== 'not_specified') : [];
    if (property && values.some((value) => fold(value) === fold(rule.value))) {
      (rule.effect === 'exclude' ? result.excluded : result.checks).push({ rule, property });
    } else if (property && values.length === 0 && rule.effect === 'exclude' && !result.unanswered.some((other) => other.property === rule.property)) {
      result.unanswered.push(rule);
    }
  }
  return result;
}

// ---------------------------------------------------------------- environment potential

/** The figures of a reference that a score is made of. */
function referenceFigures(reference: ReferenceMatch) {
  const scores = reference.entry.scores;
  return { perUnit: scores?.gwp?.a1_a3 ?? scores?.gwp?.total, unit: scores?.gwp?.unit, cpx: scores?.cpx?.score };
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

// ---------------------------------------------------------------- what a score is made of

export interface ScoringData extends MatchingData {
  /** The organisation's settings; the defaults when absent. */
  settings?: ScoringSettings;
}

/** What a person chose for one offer's matching. */
export interface ScoringOptions {
  /** The catalogue product to compare with, in place of the one found by class or name. */
  reference_id?: string;
}

/** A taker that fits: what it is, how well it fits, and what it takes and pays. */
export interface RouteInput {
  kind: 'takeback' | 'wanted';
  id: string;
  reasons: MatchReason[];
  /**
   * How much of the lot it takes, in the lot's unit: all of it for a take-back system, up to the
   * wanted amount for a wanted record. Absent when that is unclear (no amount, another unit).
   */
  absorbed?: number;
  /** EUR per unit the giver gets (a buyer's price, a refund) or pays (a fee: negative). Absent when not known. */
  eur_per_unit?: number;
}

/** A reference product as a score uses it. */
export interface ReferenceInput {
  source: ReferenceSource;
  match: number;
  same_unit: boolean;
  gwp_per_unit?: number;
  cpx?: number;
}

/**
 * What a score is made of that no scoring setting changes: the lot, its property values, how sure
 * the extraction was, and what matching found. Small enough to send to a browser.
 */
export interface ScoreInputs {
  lot: { amount?: number; unit?: ConcoreUnit };
  properties: Record<string, string[]>;
  /** The slugs of the audit's properties: which a veto rule can expect an answer for. */
  asked: string[];
  /** 0 to 1: the least sure source of the draft; 1 when a person edited it. */
  extraction?: number;
  product_class?: string;
  /** Whether there was anything to match against. */
  matchable: OfferMatches['matchable'];
  /** A reference chosen by a person or found by class: the same whatever the threshold. */
  reference?: ReferenceInput;
  /** A reference found by name, per threshold (`REFERENCE_MATCH_STEPS`); empty when `reference` is set. */
  by_threshold: { min: number; reference?: ReferenceInput }[];
  routes: RouteInput[];
}

/** EUR per unit of the offer that a take-back system pays (refund) or charges (fee); 0 when free. */
function takebackPrice(match: TakebackMatch, unit: ConcoreUnit | undefined): number | undefined {
  const { cost, price } = match.system.accepts;
  if (cost === 'free') return 0;
  if (!cost || !price || price.unit !== unit) return undefined;
  return cost === 'refund' ? price.eur : -price.eur;
}

const referenceInput = (reference: ReferenceMatch | undefined): ReferenceInput | undefined => {
  if (!reference) return undefined;
  const figures = referenceFigures(reference);
  return { source: reference.source, match: reference.match, same_unit: reference.same_unit, gwp_per_unit: figures.perUnit, cpx: figures.cpx };
};

/** The inputs of a score from an offer and what it was matched with. */
export function scoreInputsOf(offer: Offer, matches: OfferMatches, asked: string[] = []): ScoreInputs {
  const lotKnown = offer.amount !== undefined;
  const routes: RouteInput[] = [
    ...matches.takeback.map((match) => ({ kind: 'takeback' as const, id: match.system.id, reasons: match.reasons, absorbed: offer.amount, eur_per_unit: takebackPrice(match, offer.unit) })),
    ...matches.wanted.map((match) => {
      const sameUnit = lotKnown && offer.unit === match.record.amount.unit;
      return {
        kind: 'wanted' as const,
        id: match.record.id,
        reasons: match.reasons,
        absorbed: sameUnit ? Math.min(offer.amount!, match.record.amount.value) : undefined,
        eur_per_unit: sameUnit ? match.record.max_price : undefined,
      };
    }),
  ];
  const fixed = matches.reference && matches.reference.source !== 'name' ? matches.reference : undefined;
  return {
    lot: { amount: offer.amount, unit: offer.unit },
    properties: offer.properties ?? {},
    asked,
    extraction: offer.confidence,
    product_class: matches.product_class,
    matchable: matches.matchable,
    reference: referenceInput(fixed),
    by_threshold: fixed ? [] : matches.by_threshold.map((step) => ({ min: step.min, reference: referenceInput(step.reference) })),
    routes,
  };
}

/** The reference a score counts with these settings. */
export function referenceFor(inputs: ScoreInputs, settings: ScoringSettings): ReferenceInput | undefined {
  return inputs.reference ?? inputs.by_threshold.find((step) => step.min === settings.matching.min_reference_match)?.reference;
}

// ---------------------------------------------------------------- from inputs to a score

/** A route valued in EUR. Every amount is for what the taker takes (`quantity`). */
export interface RouteValue {
  kind: RouteInput['kind'];
  id: string;
  /** 0 to 1: how well the taker fits (the weighted criteria). */
  fit: number;
  /** What the figures are for: what the taker takes, or the whole lot when that is unclear. */
  quantity?: number;
  /** The share of the lot the taker takes, 0 to 1. */
  lot_share?: number;
  /** What the taker pays (a fee: negative); absent when not known. */
  revenue?: number;
  co2_value: number;
  /** Revenue and the CO₂ value; costs are not counted yet. */
  net: number;
  /** `net` times `fit`. */
  expected: number;
  /** 0 to 1 from `expected` on the log scale up to `full_value_eur`. */
  score: number;
}

export type ConfidenceCode = 'extraction' | 'reference' | 'unit_mismatch' | 'no_reference' | 'no_class' | 'open_criteria' | 'price_unknown' | 'amount_unclear' | 'veto_unanswered';

export interface ConfidenceReason {
  code: ConfidenceCode;
  /** 0 to 1: how much this alone limits the confidence. */
  value: number;
  /** A veto rule's property, for `veto_unanswered`. */
  detail?: string;
}

export interface Confidence {
  /** The weakest reason's value; 1 without reasons. */
  value: number;
  level: 'high' | 'medium' | 'low';
  /** Weakest first. */
  reasons: ConfidenceReason[];
}

export interface ScoreResult {
  /** 0 to 1; 0 when excluded; absent with neither a route nor a potential. */
  total?: number;
  excluded: VetoHit[];
  checks: VetoHit[];
  /** The reference counted with these settings. */
  reference?: ReferenceInput;
  /** The environment potential, 0 to 1, before the cap; absent without a reference. */
  environment?: number;
  /** `environment` times the cap: what the draft scores without a taker. */
  potential?: number;
  /** Avoided GWP of the whole lot in kg CO₂e; absent without a reference in the lot's unit. */
  gwp_avoided?: number;
  /** Best first. */
  routes: RouteValue[];
  /** Where the total comes from. */
  basis?: 'route' | 'potential';
  confidence: Confidence;
}

const valueScore = (expected: number, full: number) => (expected <= 0 ? 0 : Number(Math.min(1, Math.log10(1 + expected) / Math.log10(1 + full)).toFixed(3)));
const money = (value: number) => Math.round(value * 100) / 100;

function routeValue(route: RouteInput, inputs: ScoreInputs, settings: ScoringSettings, gwpPerUnit: number | undefined): RouteValue {
  const { routes: rates } = settings;
  const quantity = route.absorbed ?? inputs.lot.amount;
  const q = quantity ?? 0;
  const revenue = route.eur_per_unit !== undefined && quantity !== undefined ? money(route.eur_per_unit * q) : undefined;
  const co2_value = money(gwpPerUnit !== undefined ? ((gwpPerUnit * q) / 1000) * rates.co2_price_eur_t : 0);
  const net = money((revenue ?? 0) + co2_value);
  const fit = matchScore(route.reasons, settings.matching.criteria);
  const expected = money(fit * net);
  return {
    kind: route.kind,
    id: route.id,
    fit,
    quantity,
    lot_share: route.absorbed !== undefined && inputs.lot.amount ? Number(Math.min(1, route.absorbed / inputs.lot.amount).toFixed(3)) : undefined,
    revenue,
    co2_value,
    net,
    expected,
    score: valueScore(expected, rates.full_value_eur),
  };
}

function confidenceOf(inputs: ScoreInputs, reference: ReferenceInput | undefined, best: RouteInput | undefined, unanswered: VetoRule[]): Confidence {
  const reasons: ConfidenceReason[] = [];
  const add = (code: ConfidenceCode, value: number, detail?: string) => value < 1 && reasons.push({ code, value: Number(Math.max(0, value).toFixed(3)), ...(detail ? { detail } : {}) });
  if (inputs.extraction !== undefined) add('extraction', inputs.extraction);
  if (reference) {
    // A reference found by class or chosen by a person says what the draft is; one found by name only guesses.
    if (reference.source === 'name') add('reference', reference.match);
    if (!reference.same_unit) add('unit_mismatch', 0.7);
  } else if (inputs.matchable.catalog) {
    add('no_reference', 0.5);
  }
  if (!inputs.product_class) add('no_class', 0.6);
  if (best) {
    const open = best.reasons.filter((reason) => reason.fit === 'unknown').length / Math.max(1, best.reasons.length);
    add('open_criteria', 1 - open / 2);
    if (best.eur_per_unit === undefined) add('price_unknown', 0.6);
    if (best.absorbed === undefined) add('amount_unclear', 0.6);
  }
  for (const rule of unanswered) add('veto_unanswered', 0.5, rule.property);
  reasons.sort((a, b) => a.value - b.value);
  const value = reasons[0]?.value ?? 1;
  return { value, level: value >= 0.8 ? 'high' : value >= 0.5 ? 'medium' : 'low', reasons };
}

/** The score with these settings, from the inputs alone. */
export function scoreFromInputs(inputs: ScoreInputs, settings: ScoringSettings = DEFAULT_SCORING_SETTINGS): ScoreResult {
  const reference = referenceFor(inputs, settings);
  const gwpPerUnit = reference?.same_unit ? reference.gwp_per_unit : undefined;
  const gwp_avoided = gwpPerUnit !== undefined && inputs.lot.amount !== undefined ? Number((gwpPerUnit * inputs.lot.amount).toPrecision(6)) : undefined;
  const environment = reference ? environmentScoreOf(gwp_avoided, reference.cpx, settings.environment) : undefined;
  const potential = environment === undefined ? undefined : Number((environment * settings.routes.potential_cap).toFixed(3));

  const valued = inputs.routes.map((route, index) => ({ route, value: routeValue(route, inputs, settings, gwpPerUnit), index }));
  valued.sort((a, b) => b.value.score - a.value.score || b.value.expected - a.value.expected || b.value.fit - a.value.fit || a.index - b.index);
  const routes = valued.map(({ value }) => value);
  const bestRoute = routes[0];

  const vetoes = vetoesOf(inputs.properties, settings.vetoes, inputs.asked);
  const fromRoute = bestRoute !== undefined && bestRoute.score > 0 && bestRoute.score >= (potential ?? 0);
  const basis = fromRoute ? 'route' : potential !== undefined ? 'potential' : bestRoute ? 'route' : undefined;
  const best = basis === 'route' ? valued[0]?.route : undefined;
  const total = basis === undefined ? undefined : vetoes.excluded.length > 0 ? 0 : basis === 'route' ? bestRoute!.score : potential;
  return {
    total,
    excluded: vetoes.excluded,
    checks: vetoes.checks,
    reference,
    environment,
    potential,
    gwp_avoided,
    routes,
    basis,
    confidence: confidenceOf(inputs, reference, best, vetoes.unanswered),
  };
}

// ---------------------------------------------------------------- matching and scoring together

export interface DraftScore extends ScoreResult {
  matches: OfferMatches;
  /** The catalogue product behind `reference`, with its figures. */
  reference_product?: { product_id: string; name: string; gwp_unit?: string };
  /** The matches behind the routes, by id. */
  takeback: TakebackMatch[];
  wanted: WantedMatch[];
}

/** Match an offer and score it with the organisation's settings. */
export function scoreOffer(offer: Offer, data: ScoringData, now: Date = new Date(), options: ScoringOptions & { asked?: string[] } = {}): DraftScore {
  const settings = data.settings ?? DEFAULT_SCORING_SETTINGS;
  const matches = matchOffer(offer, data, settings.matching, now, options);
  const result = scoreFromInputs(scoreInputsOf(offer, matches, options.asked), settings);
  const entry = matches.reference?.entry;
  return {
    ...result,
    matches,
    reference_product: result.reference && entry ? { product_id: entry.product_id, name: entry.name, gwp_unit: referenceFigures(matches.reference!).unit } : undefined,
    takeback: matches.takeback,
    wanted: matches.wanted,
  };
}
