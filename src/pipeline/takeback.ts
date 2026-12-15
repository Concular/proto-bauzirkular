/**
 * Take-back systems: a manufacturer takes products of certain classes back, at certain places,
 * under certain conditions. Sample data only (`sample-data.ts`), kept per organisation in the
 * pipeline's table so that matching and agents can search it next to the product catalogue.
 *
 * The shape is deliberately loose: a small typed core that search and matching rely on (classes,
 * manufacturer, places, what is accepted), and `attributes` for everything else.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import type { ConcoreUnit } from './contracts';
import {
  type Attributes,
  type GeoPoint,
  type MatchReason,
  type Offer,
  type Place,
  type ProductClassRef,
  classesFit,
  compact,
  distanceFit,
  distanceKm,
  listFit,
  matchScore,
  type CriterionWeights,
  sameName,
  searchText,
  textMatches,
} from './matching';

/** Where products are brought to. */
export interface TakebackLocation extends Place {
  name: string;
  /** The system collects within this distance of the place; without it, products are brought. */
  pickup_radius_km?: number;
}

/** What a system accepts. Every field narrows; a missing field accepts anything. */
export interface TakebackConditions {
  /** Only the manufacturer's own products. */
  own_products_only?: boolean;
  materials?: string[];
  /** Values of the audit's `gebrauchszustand`. */
  conditions?: string[];
  min_amount?: { value: number; unit: ConcoreUnit };
  /** Not older than this, counted from the year of installation. */
  max_age_years?: number;
  /** What the giver pays or gets. */
  cost?: 'free' | 'fee' | 'refund';
  /** With a fee or refund: how much, in EUR per unit (what the giver pays, or gets back). */
  price?: { eur: number; unit: ConcoreUnit };
  /** Requirements in words: "sortenrein", "ohne Kleberreste", "auf Paletten". */
  requirements?: string[];
}

export interface TakebackSystem {
  id: string;
  name: string;
  /** The manufacturer's name, as the audit's `hersteller` knows it. */
  manufacturer: string;
  /** The classes it takes back; a parent class (`AB.03`) stands for all below it. */
  product_classes: ProductClassRef[];
  description?: string;
  url?: string;
  locations: TakebackLocation[];
  accepts: TakebackConditions;
  attributes?: Attributes;
  /** Folded text of everything searchable. */
  search: string;
}

/** Complete a system: its search text. */
export function takebackSystem(fields: Omit<TakebackSystem, 'search'>): TakebackSystem {
  const search = searchText(
    [
      fields.name,
      fields.manufacturer,
      fields.description,
      ...fields.product_classes.flatMap((entry) => [entry.code, entry.label]),
      ...fields.locations.flatMap((location) => [location.name, location.city, location.postal_code]),
      fields.accepts.materials,
      fields.accepts.conditions,
      fields.accepts.requirements,
    ],
    fields.attributes,
  );
  return { ...fields, search };
}

/** What a person may change of a system: everything but its id and its free attributes. */
export type TakebackEdit = Omit<TakebackSystem, 'id' | 'attributes' | 'search'>;

/** The system with a person's changes: `edit` replaces what it covers, the search text follows. */
export function editTakebackSystem(system: TakebackSystem, edit: TakebackEdit): TakebackSystem {
  return takebackSystem(compact({ ...edit, id: system.id, attributes: system.attributes }));
}

export interface TakebackQuery {
  /** Free text. Every word must occur. */
  text?: string;
  /** A product class code; systems that cover it or a class below it. */
  product_class?: string;
  manufacturer?: string;
  material?: string;
  /** Sort by distance to this point, nearest location first. */
  near?: GeoPoint;
  /** With `near`: only systems with a location this close. */
  max_km?: number;
}

export interface TakebackHit {
  system: TakebackSystem;
  /** The location nearest to `near`, with its distance. */
  nearest?: { location: TakebackLocation; km: number };
}

function nearest(system: TakebackSystem, point: GeoPoint | undefined): TakebackHit['nearest'] {
  if (!point) return undefined;
  return system.locations.map((location) => ({ location, km: distanceKm(point, location) })).sort((a, b) => a.km - b.km)[0];
}

/** Filter systems in memory. Nearest first with `near`, otherwise by name. */
export function searchTakeback(systems: TakebackSystem[], query: TakebackQuery): TakebackHit[] {
  const hits: TakebackHit[] = [];
  for (const system of systems) {
    if (!textMatches(system.search, query.text)) continue;
    if (query.product_class && classesFit(system.product_classes, query.product_class) === 'no') continue;
    if (query.manufacturer && !sameName(system.manufacturer, query.manufacturer)) continue;
    if (query.material && listFit(system.accepts.materials, query.material) === 'no') continue;
    const near = nearest(system, query.near);
    if (query.max_km !== undefined && !(near && near.km <= query.max_km)) continue;
    hits.push({ system, nearest: near });
  }
  return hits.sort((a, b) => (a.nearest?.km ?? 0) - (b.nearest?.km ?? 0) || a.system.name.localeCompare(b.system.name, 'de'));
}

export interface TakebackMatch extends TakebackHit {
  /** 0 to 1. */
  score: number;
  reasons: MatchReason[];
}

/** Bringing something this far is taken to be reasonable where a system does not collect. */
const BRING_RADIUS_KM = 150;

/**
 * The systems that could take an offer back, best first. A system is out as soon as one thing
 * known about the offer contradicts it (another class, another maker where only its own products
 * are taken, a material or condition it does not accept, too little, too old, too far). What is
 * left in `reasons` either fits or is open because the offer does not say.
 */
export function matchTakeback(offer: Offer, systems: TakebackSystem[], now: Date = new Date(), weights?: CriterionWeights): TakebackMatch[] {
  const matches: TakebackMatch[] = [];
  for (const system of systems) {
    const accepts = system.accepts;
    const reasons: MatchReason[] = [];
    const classFit = classesFit(system.product_classes, offer.product_class);
    // The class is what joins an offer to a record: without one on the offer, nothing matches.
    if (classFit === 'unknown') continue;
    reasons.push({ criterion: 'class', fit: classFit });

    const manufacturer = listFit([system.manufacturer], offer.manufacturers) ?? 'unknown';
    if (accepts.own_products_only) {
      reasons.push({ criterion: 'manufacturer', fit: manufacturer });
    } else if (manufacturer === 'yes') {
      reasons.push({ criterion: 'manufacturer', fit: 'yes' });
    }

    const material = listFit(accepts.materials, offer.material);
    if (material) reasons.push({ criterion: 'material', fit: material });
    const condition = listFit(accepts.conditions, offer.condition);
    if (condition) reasons.push({ criterion: 'condition', fit: condition });

    if (accepts.min_amount) {
      const comparable = offer.amount !== undefined && offer.unit === accepts.min_amount.unit;
      reasons.push({ criterion: 'amount', fit: !comparable ? 'unknown' : offer.amount! >= accepts.min_amount.value ? 'yes' : 'no' });
    }
    if (accepts.max_age_years !== undefined) {
      reasons.push({ criterion: 'age', fit: offer.year === undefined ? 'unknown' : now.getUTCFullYear() - offer.year <= accepts.max_age_years ? 'yes' : 'no' });
    }

    const near = nearest(system, offer.location);
    reasons.push({ criterion: 'distance', fit: distanceFit(near?.km, near?.location.pickup_radius_km ?? BRING_RADIUS_KM) });
    if (reasons.some((reason) => reason.fit === 'no')) continue;
    matches.push({ system, nearest: near, reasons, score: matchScore(reasons, weights) });
  }
  return matches.sort((a, b) => b.score - a.score || (a.nearest?.km ?? 0) - (b.nearest?.km ?? 0) || a.system.name.localeCompare(b.system.name, 'de'));
}
