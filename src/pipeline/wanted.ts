/**
 * Wanted records ("Gesuche"): what someone is trying to buy, with how much, in which dimensions
 * and where. Sample data only (`sample-data.ts`), kept per organisation in the pipeline's table
 * so that matching and agents can search it. They are not Concore's marketplace demands
 * (`/demands`), which stay in Concore.
 *
 * Like take-back systems, the shape is loose: a typed core for search and matching, and
 * `attributes` for everything else.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import type { ConcoreUnit } from './contracts';
import {
  type Attributes,
  type Dimension,
  type CriterionWeights,
  type Fit,
  type GeoPoint,
  type MatchReason,
  type Offer,
  type Place,
  type ProductClassRef,
  DIMENSIONS,
  classesFit,
  compact,
  distanceFit,
  distanceKm,
  listFit,
  matchScore,
  searchText,
  textMatches,
} from './matching';

export const WANTED_STATUS = ['open', 'reserved', 'closed'] as const;
export type WantedStatus = (typeof WANTED_STATUS)[number];

export interface WantedRecord {
  id: string;
  title: string;
  description?: string;
  /** Any of these classes will do; a parent class (`AB.03`) stands for all below it. */
  product_classes: ProductClassRef[];
  /** How much is wanted. `min` is the smallest lot worth taking; without it, any part helps. */
  amount: { value: number; unit: ConcoreUnit; min?: number };
  /** Acceptable ranges in millimetres. */
  dimensions?: Partial<Record<Dimension, { min?: number; max?: number }>>;
  materials?: string[];
  manufacturers?: string[];
  /** Acceptable values of the audit's `gebrauchszustand`. */
  conditions?: string[];
  /** Not installed before this year. */
  min_year?: number;
  /** Where it is needed, and how far the buyer would fetch it from. */
  location: Place & { radius_km?: number };
  /** ISO date. */
  needed_by?: string;
  /** EUR per unit. */
  max_price?: number;
  requester: { name: string; organisation?: string };
  status: WantedStatus;
  attributes?: Attributes;
  created_at: string;
  /** Folded text of everything searchable. */
  search: string;
}

/** Complete a record: its search text. */
export function wantedRecord(fields: Omit<WantedRecord, 'search'>): WantedRecord {
  const search = searchText(
    [
      fields.title,
      fields.description,
      ...fields.product_classes.flatMap((entry) => [entry.code, entry.label]),
      fields.materials,
      fields.manufacturers,
      fields.conditions,
      fields.location.city,
      fields.location.postal_code,
      fields.requester.name,
      fields.requester.organisation,
    ],
    fields.attributes,
  );
  return { ...fields, search };
}

/** What a person may change of a record: everything but its id, its free attributes and when it was created. */
export type WantedEdit = Omit<WantedRecord, 'id' | 'attributes' | 'created_at' | 'search'>;

/** The record with a person's changes: `edit` replaces what it covers, the search text follows. */
export function editWantedRecord(record: WantedRecord, edit: WantedEdit): WantedRecord {
  return wantedRecord(compact({ ...edit, id: record.id, attributes: record.attributes, created_at: record.created_at }));
}

export interface WantedQuery {
  /** Free text. Every word must occur. */
  text?: string;
  status?: WantedStatus;
  /** A product class code; records that want it or a class above it. */
  product_class?: string;
  unit?: ConcoreUnit;
  material?: string;
  /** Sort by distance to this point. */
  near?: GeoPoint;
  /** With `near`: only records this close. */
  max_km?: number;
}

export interface WantedHit {
  record: WantedRecord;
  km?: number;
}

/** Filter records in memory. Nearest first with `near`, otherwise newest first. */
export function searchWanted(records: WantedRecord[], query: WantedQuery): WantedHit[] {
  const hits: WantedHit[] = [];
  for (const record of records) {
    if (!textMatches(record.search, query.text)) continue;
    if (query.status && record.status !== query.status) continue;
    if (query.product_class && classesFit(record.product_classes, query.product_class) === 'no') continue;
    if (query.unit && record.amount.unit !== query.unit) continue;
    if (query.material && listFit(record.materials, query.material) === 'no') continue;
    const km = query.near ? distanceKm(query.near, record.location) : undefined;
    if (query.max_km !== undefined && !(km !== undefined && km <= query.max_km)) continue;
    hits.push({ record, km });
  }
  return hits.sort((a, b) => (a.km ?? 0) - (b.km ?? 0) || b.record.created_at.localeCompare(a.record.created_at));
}

export interface WantedMatch extends WantedHit {
  /** 0 to 1. */
  score: number;
  reasons: MatchReason[];
  /** The share of the wanted amount the offer covers, at most 1. Absent when the units differ. */
  coverage?: number;
}

/** A buyer without a stated radius is taken to fetch from this far. */
const DEFAULT_RADIUS_KM = 100;
/** Sizes are measured and written loosely: this much off still fits. */
const DIMENSION_TOLERANCE_MM = 5;

function dimensionsFit(wanted: WantedRecord['dimensions'], offered: Offer['dimensions']): Fit | undefined {
  const fits = DIMENSIONS.flatMap((dimension): Fit[] => {
    const range = wanted?.[dimension];
    if (!range) return [];
    const value = offered?.[dimension];
    if (value === undefined) return ['unknown'];
    return value >= (range.min ?? -Infinity) - DIMENSION_TOLERANCE_MM && value <= (range.max ?? Infinity) + DIMENSION_TOLERANCE_MM ? ['yes'] : ['no'];
  });
  if (fits.length === 0) return undefined;
  return fits.includes('no') ? 'no' : fits.includes('unknown') ? 'unknown' : 'yes';
}

/**
 * The open records an offer could serve, best first. A record is out as soon as one thing known
 * about the offer contradicts it (another class, a dimension outside its range, less than the
 * smallest lot, a material, maker or condition it does not want, too old, too far). What is left
 * in `reasons` either fits or is open because the offer does not say.
 */
export function matchWanted(offer: Offer, records: WantedRecord[], weights?: CriterionWeights): WantedMatch[] {
  const matches: WantedMatch[] = [];
  for (const record of records) {
    if (record.status !== 'open') continue;
    const reasons: MatchReason[] = [];
    const classFit = classesFit(record.product_classes, offer.product_class);
    // The class is what joins an offer to a record: without one on the offer, nothing matches.
    if (classFit === 'unknown') continue;
    reasons.push({ criterion: 'class', fit: classFit });

    const dimensions = dimensionsFit(record.dimensions, offer.dimensions);
    if (dimensions) reasons.push({ criterion: 'dimensions', fit: dimensions });

    let coverage: number | undefined;
    if (offer.amount === undefined || offer.unit !== record.amount.unit) {
      reasons.push({ criterion: 'amount', fit: 'unknown' });
    } else {
      if (record.amount.min !== undefined && offer.amount < record.amount.min) continue;
      coverage = Number(Math.min(1, offer.amount / record.amount.value).toFixed(3));
      reasons.push({ criterion: 'amount', fit: coverage >= 1 ? 'yes' : 'partial' });
    }

    const material = listFit(record.materials, offer.material);
    if (material) reasons.push({ criterion: 'material', fit: material });
    const manufacturer = listFit(record.manufacturers, offer.manufacturers);
    if (manufacturer) reasons.push({ criterion: 'manufacturer', fit: manufacturer });
    const condition = listFit(record.conditions, offer.condition);
    if (condition) reasons.push({ criterion: 'condition', fit: condition });
    if (record.min_year !== undefined) reasons.push({ criterion: 'age', fit: offer.year === undefined ? 'unknown' : offer.year >= record.min_year ? 'yes' : 'no' });

    const km = offer.location ? distanceKm(offer.location, record.location) : undefined;
    reasons.push({ criterion: 'distance', fit: distanceFit(km, record.location.radius_km ?? DEFAULT_RADIUS_KM) });
    if (reasons.some((reason) => reason.fit === 'no')) continue;
    matches.push({ record, km, reasons, coverage, score: matchScore(reasons, weights) });
  }
  return matches.sort((a, b) => b.score - a.score || (a.km ?? 0) - (b.km ?? 0) || b.record.created_at.localeCompare(a.record.created_at));
}
