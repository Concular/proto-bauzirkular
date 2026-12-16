import 'server-only';
import { cache } from 'react';
import type { ConcoreUnit, Draft } from '@/pipeline/contracts';
import type { AuditPropertySet } from '@/pipeline/drafts';
import type { MatchReason } from '@/pipeline/matching';
import type { ScoringChoice } from '@/pipeline/store';
import type { ReferenceSource } from '@/pipeline/draft-matching';
import {
  type Confidence,
  DEFAULT_SCORING_SETTINGS,
  type DraftScore,
  type RouteValue,
  type ScoringData,
  type ScoringSettings,
  type VetoEffect,
  type VetoHit,
  normalizeScoringSettings,
  offerOfDraft,
  scoreOffer,
} from '@/pipeline/scoring';
import { catalogProductsPartition, getPipeline, resourcesPartition } from '@/server/pipeline/config';
import { loadTakebackSystems, loadWantedRecords } from './resources';

/**
 * What a product draft is matched with (`src/pipeline/draft-matching.ts`: its class, the reference
 * product, the takers) and its score (`src/pipeline/scoring.ts`: vetoes, the routes out of the
 * building valued in EUR, the environment potential, how far to trust the result). Calculated on
 * every read from what is stored right now; nothing is saved with the draft.
 */

/** How many routes a score view carries, best first. */
const ROUTES_SHOWN = 6;
/** How many matched takers a match view names. */
const TAKERS_SHOWN = 8;

export type RouteView = {
  kind: 'takeback' | 'wanted';
  id: string;
  /** The system's or record's name. */
  name: string;
  /** Who: the manufacturer of a take-back system, the requester of a wanted record. */
  by: string | undefined;
  city: string | undefined;
  km: number | undefined;
  /** What a wanted record asks for. */
  wanted: { amount: number; unit: ConcoreUnit } | undefined;
  /** What a take-back system charges or pays, as it says. */
  cost: 'free' | 'fee' | 'refund' | undefined;
  fit: number;
  reasons: MatchReason[];
  quantity: number | undefined;
  lotShare: number | undefined;
  revenue: number | undefined;
  co2Value: number;
  net: number;
  expected: number;
  score: number;
};

export type VetoView = { property: string; value: string; effect: VetoEffect };

/** What a draft was matched with ("Zuordnung"), as the panel and the list show it. */
export type MatchView = {
  /** The draft's own product class; `label` from the audit's class catalog. */
  productClass: { code: string; label: string | undefined } | undefined;
  /** The reference product matching found or a person chose. */
  reference: { id: string; name: string; source: ReferenceSource; match: number; sameUnit: boolean } | undefined;
  /** A person chose a reference; it may be missing from the synced catalogue now. */
  chosen: { id: string; name: string | undefined } | undefined;
  takeback: number;
  wanted: number;
  /** The takers it is matched with, best fit first, at most `TAKERS_SHOWN`. */
  takers: { kind: 'takeback' | 'wanted'; id: string; name: string; by: string | undefined; fit: number }[];
  /** Whether there was anything to match against. */
  matchable: { takeback: boolean; wanted: boolean; catalog: boolean };
};

export type DraftScoreView = {
  /** 0 to 1; 0 when excluded. */
  total: number | undefined;
  basis: 'route' | 'potential' | undefined;
  excluded: VetoView[];
  checks: VetoView[];
  confidence: Confidence;
  /** The share of the environment potential a draft scores without a taker. */
  potentialCap: number;
  environment:
    | {
        /** The potential before the cap, 0 to 1. */
        score: number | undefined;
        /** What the draft scores without a taker. */
        potential: number | undefined;
        referenceName: string;
        gwpPerUnit: number | undefined;
        gwpUnit: string | undefined;
        /** GWP of making the draft's amount new; absent when the reference has another unit. */
        gwpAvoided: number | undefined;
        sameUnit: boolean;
        cpx: number | undefined;
      }
    | undefined;
  /** Best first, at most `ROUTES_SHOWN`. */
  routes: RouteView[];
  routeCount: number;
  match: MatchView;
};

/** The organisation's scoring settings (the defaults where it set none), and when they were saved. */
export const loadScoringSettings = cache(async (): Promise<{ settings: ScoringSettings; updatedAt: string | undefined }> => {
  const { store } = getPipeline();
  const { pk } = await resourcesPartition();
  const stored = await store.getScoringSettings(pk);
  return { settings: normalizeScoringSettings(stored?.settings), updatedAt: stored?.updated_at || undefined };
});

/** Everything a score is calculated from, read once per request. */
export const loadScoringData = cache(async (): Promise<ScoringData> => {
  const { store } = getPipeline();
  const [{ pk }, takeback, wanted, { settings }] = await Promise.all([catalogProductsPartition(), loadTakebackSystems(), loadWantedRecords(), loadScoringSettings()]);
  return { catalog: await store.listCatalogEntries(pk), takeback, wanted, settings };
});

const vetoView = (hit: VetoHit): VetoView => ({ property: hit.property, value: hit.rule.value, effect: hit.rule.effect });

function routeView(route: RouteValue, score: DraftScore): RouteView | undefined {
  const figures = {
    fit: route.fit,
    quantity: route.quantity,
    lotShare: route.lot_share,
    revenue: route.revenue,
    co2Value: route.co2_value,
    net: route.net,
    expected: route.expected,
    score: route.score,
  };
  if (route.kind === 'takeback') {
    const match = score.takeback.find((candidate) => candidate.system.id === route.id);
    if (!match) return undefined;
    const { system, nearest } = match;
    return { kind: 'takeback', id: system.id, name: system.name, by: system.manufacturer, city: nearest?.location.city ?? system.locations[0]?.city, km: nearest?.km, wanted: undefined, cost: system.accepts.cost, reasons: match.reasons, ...figures };
  }
  const match = score.wanted.find((candidate) => candidate.record.id === route.id);
  if (!match) return undefined;
  const { record } = match;
  return { kind: 'wanted', id: record.id, name: record.title, by: record.requester.organisation ?? record.requester.name, city: record.location.city, km: match.km, wanted: { amount: record.amount.value, unit: record.amount.unit }, cost: undefined, reasons: match.reasons, ...figures };
}

function toView(score: DraftScore, match: MatchView, settings: ScoringSettings): DraftScoreView {
  const reference = score.reference;
  return {
    total: score.total,
    basis: score.basis,
    excluded: score.excluded.map(vetoView),
    checks: score.checks.map(vetoView),
    confidence: score.confidence,
    potentialCap: settings.routes.potential_cap,
    match,
    environment: reference &&
      score.reference_product && {
        score: score.environment,
        potential: score.potential,
        referenceName: score.reference_product.name,
        gwpPerUnit: reference.gwp_per_unit,
        gwpUnit: score.reference_product.gwp_unit,
        gwpAvoided: score.gwp_avoided,
        sameUnit: reference.same_unit,
        cpx: reference.cpx,
      },
    routes: score.routes.slice(0, ROUTES_SHOWN).flatMap((route) => routeView(route, score) ?? []),
    routeCount: score.routes.length,
  };
}

/** A stored choice as people read it, from the property set of the run that made the draft. */
export type ChoiceLabel = (slug: string, value: string) => string;

export function choiceLabel(propertySet: AuditPropertySet | undefined): ChoiceLabel {
  const labels = new Map((propertySet?.properties ?? []).map((property) => [property.slug, new Map((property.choices ?? []).map((choice) => [choice.value, choice.label]))]));
  return (slug, value) => labels.get(slug)?.get(value) ?? value;
}

/**
 * Match a product draft with its instances, then score it. `asked` are the slugs of its audit's
 * properties. The building's place is not known to the prototype (Concore's building list carries
 * no coordinates), so distance stays `unknown` in every match.
 */
export function scoreDraft(product: Draft, instances: Draft[], data: ScoringData, label?: ChoiceLabel, choice?: ScoringChoice, asked: string[] = []): DraftScoreView {
  const settings = data.settings ?? DEFAULT_SCORING_SETTINGS;
  const offer = offerOfDraft(product, instances, { label });
  const referenceId = choice?.reference_product_id;
  const score = scoreOffer(offer, data, new Date(), { reference_id: referenceId, asked });
  const { matches } = score;
  const entry = matches.reference?.entry;
  return toView(
    score,
    {
      productClass: matches.product_class ? { code: matches.product_class, label: labelOf(label, 'produktklasse', matches.product_class) } : undefined,
      reference: matches.reference && entry && { id: entry.product_id, name: entry.name, source: matches.reference.source, match: matches.reference.match, sameUnit: matches.reference.same_unit },
      chosen: referenceId ? { id: referenceId, name: data.catalog.find((candidate) => candidate.product_id === referenceId)?.name } : undefined,
      takeback: matches.takeback.length,
      wanted: matches.wanted.length,
      takers: [
        ...matches.takeback.map(({ system, score }) => ({ kind: 'takeback' as const, id: system.id, name: system.name, by: system.manufacturer, fit: score })),
        ...matches.wanted.map(({ record, score }) => ({ kind: 'wanted' as const, id: record.id, name: record.title, by: record.requester.organisation ?? record.requester.name, fit: score })),
      ]
        .sort((a, b) => b.fit - a.fit)
        .slice(0, TAKERS_SHOWN),
      matchable: matches.matchable,
    },
    settings,
  );
}

/** A choice's label, when it differs from the stored value. */
const labelOf = (label: ChoiceLabel | undefined, slug: string, value: string) => {
  const found = label?.(slug, value);
  return found && found !== value ? found : undefined;
};

/** Key of a product draft in a map of scoring choices. */
export const choiceKey = (ref: { auditId: string; documentId: string; productId: string }) => `${ref.auditId}/${ref.documentId}/${ref.productId}`;

export function choicesByProduct(choices: ScoringChoice[]): Map<string, ScoringChoice> {
  return new Map(choices.map((choice) => [choiceKey({ auditId: choice.audit_id, documentId: choice.document_id, productId: choice.product_id }), choice]));
}
