/**
 * What take-back systems (`takeback.ts`) and wanted records (`wanted.ts`) share: the product
 * class reference, places, and the offer both are matched against.
 *
 * A match is never a bare number: it lists per criterion whether it fits or is still open, so a
 * person or an agent can see why a record came up and what remains to be checked.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import { fold } from './text';
import type { ConcoreUnit } from './contracts';

/**
 * A product class as audit drafts carry it in `produktklasse`: the code of Concore's product
 * class catalog (`AB.03.04`). Codes are a hierarchy by their dots: `AB.03` stands for every
 * class below it. `label` is for people only.
 */
export interface ProductClassRef {
  code: string;
  label?: string;
}

/** How a product class code is written: parts joined by dots (`AB.03.04`). */
export const PRODUCT_CLASS_CODE = /^[A-Za-z0-9]{1,10}(\.[A-Za-z0-9]{1,10})*$/;

/** A copy without the keys whose value is `undefined`, at every depth: DynamoDB stores none. */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => compact(entry)) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, compact(entry)]),
  ) as T;
}

/** Free extra facts of a record. Searched as text, shown as they are, interpreted by nobody. */
export type Attributes = Record<string, string | number | boolean | string[]>;

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface Place extends GeoPoint {
  street?: string;
  postal_code?: string;
  city: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

export const DIMENSIONS = ['width', 'height', 'depth', 'length'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/**
 * What someone has to give away, as far as it is known: an audit draft (`offerOfDraft` in
 * `scoring.ts`) or anything an agent describes. Every field may be missing; a criterion that
 * cannot be judged counts as `unknown`, not as a miss.
 */
export interface Offer {
  name: string;
  description?: string;
  /** Product class code. */
  product_class?: string;
  amount?: number;
  unit?: ConcoreUnit;
  manufacturers?: string[];
  material?: string;
  /** The audit's `gebrauchszustand`, e.g. `Leicht gebraucht`. */
  condition?: string;
  /** Year of installation. */
  year?: number;
  /** In millimetres. */
  dimensions?: Partial<Record<Dimension, number>>;
  location?: GeoPoint;
  /** Every property value as text, by slug, for vetoes (`ScoringSettings.vetoes`). */
  properties?: Record<string, string[]>;
  /** 0 to 1: how sure the description is (an extraction's confidence). */
  confidence?: number;
}

export type Fit = 'yes' | 'partial' | 'unknown' | 'no';
export const CRITERIA = ['class', 'manufacturer', 'material', 'condition', 'amount', 'age', 'dimensions', 'distance'] as const;
export type Criterion = (typeof CRITERIA)[number];
/** One criterion of a match. Matches carry no `no`: a record that contradicts the offer is not a match. */
export interface MatchReason {
  criterion: Criterion;
  fit: Fit;
}

const FIT_VALUE: Record<Fit, number> = { yes: 1, partial: 0.5, unknown: 0.5, no: 0 };
/** How much each criterion counts in a match's score, unless the organisation set its own (`ScoringSettings`). */
export const DEFAULT_CRITERION_WEIGHTS: Readonly<Record<Criterion, number>> = { class: 3, manufacturer: 2, material: 1, condition: 2, amount: 2, age: 1, dimensions: 2, distance: 1 };
export type CriterionWeights = Readonly<Record<Criterion, number>>;

/** 0 to 1: the weighted share of the criteria that fit. An unknown counts half. */
export function matchScore(reasons: MatchReason[], weights: CriterionWeights = DEFAULT_CRITERION_WEIGHTS): number {
  const weight = reasons.reduce((sum, reason) => sum + weights[reason.criterion], 0);
  if (weight === 0) return 0;
  return Number((reasons.reduce((sum, reason) => sum + weights[reason.criterion] * FIT_VALUE[reason.fit], 0) / weight).toFixed(3));
}

const classKey = (code: string) => code.trim().toUpperCase().replace(/[-_\s]/g, '.');

/**
 * Does a record that names class `listed` cover something of class `offered`? `yes` for the same
 * class or one below the listed one (`AB.03` covers `AB.03.04`); `partial` when the offer is the
 * broader one (`AB.03` offered, `AB.03.04` listed: it may or may not be that class).
 */
export function classFit(listed: string, offered: string): Fit {
  const [a, b] = [classKey(listed), classKey(offered)];
  if (!a || !b) return 'unknown';
  if (a === b || b.startsWith(`${a}.`)) return 'yes';
  return a.startsWith(`${b}.`) ? 'partial' : 'no';
}

/** The best fit among the classes a record lists. A record without classes takes any. */
export function classesFit(listed: ProductClassRef[], offered: string | undefined): Fit {
  if (listed.length === 0) return 'yes';
  if (!offered) return 'unknown';
  const fits = listed.map((entry) => classFit(entry.code, offered));
  return fits.includes('yes') ? 'yes' : fits.includes('partial') ? 'partial' : 'no';
}

/** Names as people write them: `SCHÜCO` is `Schüco International KG`, `PVC, PVC-U` is `PVC`. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [fold(a), fold(b)];
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return ` ${long} `.includes(` ${short} `) || short.split(' ')[0] === long.split(' ')[0];
}

/** Is `value` one of `accepted`? An empty list accepts anything; a missing value is unknown. */
export function listFit(accepted: string[] | undefined, value: string | string[] | undefined): Fit | undefined {
  if (!accepted || accepted.length === 0) return undefined;
  const values = (Array.isArray(value) ? value : [value]).filter((entry): entry is string => Boolean(entry));
  if (values.length === 0) return 'unknown';
  return values.some((entry) => accepted.some((candidate) => sameName(candidate, entry))) ? 'yes' : 'no';
}

/** Great-circle distance in kilometres. */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const [dLat, dLon] = [rad(b.lat - a.lat), rad(b.lon - a.lon)];
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
}

/** Within `radius`: yes. Up to three times as far: partial. Without one of the two places: unknown. */
export function distanceFit(km: number | undefined, radius: number): Fit {
  if (km === undefined) return 'unknown';
  return km <= radius ? 'yes' : km <= radius * 3 ? 'partial' : 'no';
}

/** The search text of a record: everything given, folded like the catalogue's. */
export function searchText(parts: (string | number | boolean | string[] | undefined)[], attributes?: Attributes): string {
  return fold([...parts, ...Object.values(attributes ?? {})].flat().filter((part) => part !== undefined && part !== '').join(' '));
}

/** Every word of `text` occurs in `search`: at the start of a word, or anywhere for 3+ letters (`tür` in `Innentüren`). */
export function textMatches(search: string, text: string | undefined): boolean {
  const haystack = ` ${search}`;
  return fold(text ?? '')
    .split(' ')
    .filter(Boolean)
    .every((word) => haystack.includes(` ${word}`) || (word.length >= 3 && haystack.includes(word)));
}
