/**
 * The Marketplace vocabularies: status values, their order, their tone, and the rules that
 * go with them (which demand status may follow which). Labels are NOT here: they live in
 * `messages/*.json` under `marketplace.<vocabulary>.<value>`.
 *
 * Isomorphic and pure. Ported from concular-frontend `src/lib/marketplace/vocab.ts`.
 */

import type { ChipStatus } from '@bamboo/components';

/** Semantic tone of a value; `chipStatus()` maps it onto Bamboo `Chip` statuses. */
export type Tone = 'primary' | 'success' | 'warning' | 'destructive' | 'neutral';

/** Bamboo Chip status for a tone (Chip has no separate "primary": both read as neutral). */
export function chipStatus(tone: Tone): ChipStatus {
  switch (tone) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'destructive':
      return 'error';
    default:
      return 'default';
  }
}

function vocabulary<V extends string>(entries: readonly (readonly [V, Tone])[]) {
  const values = entries.map(([value]) => value);
  const tones = Object.fromEntries(entries) as Record<V, Tone>;
  return {
    values,
    tone: (value: V) => tones[value],
    is: (value: unknown): value is V => typeof value === 'string' && (values as readonly string[]).includes(value),
  };
}

// ---- Demands ----------------------------------------------------------------------

export const DEMAND_STATUS = vocabulary([
  ['open', 'primary'],
  ['in_progress', 'warning'],
  ['fulfilled', 'success'],
  ['cancelled', 'neutral'],
] as const);
export type DemandStatus = (typeof DEMAND_STATUS.values)[number];

/**
 * What `POST /demands/{id}/status` accepts: a demand is taken on, then fulfilled or cancelled.
 * `fulfilled` and `cancelled` are terminal. Setting the current status again is a no-op on
 * the server, so `canTransition(s, s)` is true; anything not listed answers 409.
 */
export const DEMAND_TRANSITIONS: Record<DemandStatus, readonly DemandStatus[]> = {
  open: ['in_progress', 'fulfilled', 'cancelled'],
  in_progress: ['fulfilled', 'cancelled'],
  fulfilled: [],
  cancelled: [],
};

export function canTransition(from: DemandStatus, to: DemandStatus): boolean {
  return from === to || DEMAND_TRANSITIONS[from].includes(to);
}

/** Matchfinding runs beside the status (`match_status`). */
export const MATCH_STATUS = vocabulary([
  ['pending', 'neutral'],
  ['running', 'warning'],
  ['completed', 'success'],
  ['failed', 'destructive'],
  ['cancelled', 'neutral'],
] as const);
export type MatchStatus = (typeof MATCH_STATUS.values)[number];

export function isMatchRunning(status: string | null | undefined): boolean {
  return status === 'pending' || status === 'running';
}

// ---- Purchase requests ------------------------------------------------------------

export const PURCHASE_REQUEST_STATUS = vocabulary([
  ['submitted', 'primary'],
  ['in_progress', 'warning'],
  ['accepted', 'success'],
  ['rejected', 'neutral'],
  ['cancelled', 'neutral'],
] as const);
export type PurchaseRequestStatus = (typeof PURCHASE_REQUEST_STATUS.values)[number];

/** Requests still being worked on (what the backend's `has_purchase_requests` counts). */
export const PURCHASE_REQUEST_ACTIVE: readonly PurchaseRequestStatus[] = ['submitted', 'in_progress'];

/** How far an accepted request's approved positions are allocated. */
export const ALLOCATION_STATUS = vocabulary([
  ['none', 'neutral'],
  ['partial', 'warning'],
  ['full', 'success'],
  ['over_allocated', 'destructive'],
] as const);
export type AllocationStatus = (typeof ALLOCATION_STATUS.values)[number];

export const DELIVERY_METHOD = vocabulary([
  ['delivery', 'neutral'],
  ['pickup', 'neutral'],
] as const);
export type DeliveryMethod = (typeof DELIVERY_METHOD.values)[number];

// ---- Listings ----------------------------------------------------------------------

/**
 * The backend's derived listing state: `draft` = not on a platform yet, `incomplete` =
 * content missing, `ready` = complete but not live, `published` = live on some platform.
 */
export const LISTING_STATE = vocabulary([
  ['draft', 'neutral'],
  ['incomplete', 'warning'],
  ['ready', 'primary'],
  ['published', 'success'],
] as const);
export type ListingState = (typeof LISTING_STATE.values)[number];

export const PRICE_MODE = vocabulary([
  ['fixed', 'neutral'],
  ['negotiable', 'neutral'],
  ['on_request', 'neutral'],
  ['giveaway', 'neutral'],
] as const);
export type PriceMode = (typeof PRICE_MODE.values)[number];

/** Modes a variant is sellable in without a price: agreed per enquiry, or free. */
export function priceOptional(mode: string | null | undefined): boolean {
  return mode === 'on_request' || mode === 'giveaway';
}

// ---- Units and VAT -----------------------------------------------------------------

const UNIT_LABELS: Record<string, string> = {
  M3: 'm³',
  M2: 'm²',
  M: 'm',
  KG: 'kg',
  L: 'l',
  LFM: 'lfm',
  PCS: 'Stk.',
};

/** Display label for a Concore unit code in any case (`pcs`, `M2`); unknown codes pass through. */
export function unitLabel(code: string | null | undefined): string {
  if (!code) return '';
  return UNIT_LABELS[code.toUpperCase()] ?? code;
}

/** Units allocated in whole numbers only (pieces). */
export function unitIsIntegerOnly(code: string | null | undefined): boolean {
  return code?.toUpperCase() === 'PCS';
}

export function grossFromNet(net: number, vatRate: number): number {
  return Math.round(net * (1 + vatRate) * 100) / 100;
}

export function netFromGross(gross: number, vatRate: number): number {
  return Math.round((gross / (1 + vatRate)) * 100) / 100;
}
