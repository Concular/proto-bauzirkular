import 'server-only';
import { cache } from 'react';
import type { ConcoreUnit, Draft } from '@/pipeline/contracts';
import type { AuditPropertySet } from '@/pipeline/drafts';
import type { MatchReason } from '@/pipeline/matching';
import type { ScoringChoice } from '@/pipeline/store';
import {
  type Confidence,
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
 * The score of a product draft (`src/pipeline/scoring.ts`): vetoes, the routes out of the
 * building valued in EUR, the environment potential, and how far to trust the result. Calculated
 * on every read from what is stored right now; nothing is saved with the draft.
 */

/** How many routes a score view carries, best first. */
const ROUTES_SHOWN = 6;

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

export type DraftScoreView = {
  /** 0 to 1; 0 when excluded. */
  total: number | undefined;
  basis: 'route' | 'potential' | undefined;
  excluded: VetoView[];
  checks: VetoView[];
  confidence: Confidence;
  environment:
    | {
        /** The potential before the cap, 0 to 1. */
        score: number | undefined;
        /** What the draft scores without a taker. */
        potential: number | undefined;
        referenceId: string;
        referenceName: string;
        /** How well the reference fits the draft, 0 to 1. */
        match: number;
        sameUnit: boolean;
        gwpPerUnit: number | undefined;
        gwpUnit: string | undefined;
        /** GWP of making the draft's amount new; absent when the reference has another unit. */
        gwpAvoided: number | undefined;
        cpx: number | undefined;
        /** A person picked the reference (`choice.referenceId`). */
        chosen: boolean;
      }
    | undefined;
  /** Best first, at most `ROUTES_SHOWN`. */
  routes: RouteView[];
  routeCount: number;
  /** What a person chose for this score; empty when the automatic guesses stand. */
  choice: {
    referenceId: string | undefined;
    /** The chosen product's name; absent when it is no longer in the synced catalogue. */
    referenceName: string | undefined;
    productClass: string | undefined;
  };
  /** The draft has no product class, so nothing can be matched. */
  missingClass: boolean;
  /** Whether there was anything to match against. */
  matchable: { takeback: boolean; wanted: boolean };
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

function toView(score: DraftScore, choice: DraftScoreView['choice']): DraftScoreView {
  const reference = score.reference;
  return {
    total: score.total,
    basis: score.basis,
    excluded: score.excluded.map(vetoView),
    checks: score.checks.map(vetoView),
    confidence: score.confidence,
    choice,
    missingClass: score.missing_class,
    matchable: score.matchable,
    environment: reference && {
      score: score.environment,
      potential: score.potential,
      referenceId: reference.product_id,
      referenceName: reference.name,
      match: reference.match,
      sameUnit: reference.same_unit,
      gwpPerUnit: reference.gwp_per_unit,
      gwpUnit: reference.gwp_unit,
      gwpAvoided: score.gwp_avoided,
      cpx: reference.cpx,
      chosen: reference.chosen,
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
 * Score a product draft with its instances and what a person chose for it. The building's place is
 * not known to the prototype (Concore's building list carries no coordinates), so distance stays
 * `unknown` in every match.
 */
export function scoreDraft(product: Draft, instances: Draft[], data: ScoringData, label?: ChoiceLabel, choice?: ScoringChoice): DraftScoreView {
  const offer = offerOfDraft(product, instances, { label, productClass: choice?.product_class });
  const referenceId = choice?.reference_product_id;
  return toView(scoreOffer(offer, data, new Date(), { reference_id: referenceId }), {
    referenceId,
    referenceName: referenceId ? data.catalog.find((entry) => entry.product_id === referenceId)?.name : undefined,
    productClass: choice?.product_class,
  });
}

/** Key of a product draft in a map of scoring choices. */
export const choiceKey = (ref: { auditId: string; documentId: string; productId: string }) => `${ref.auditId}/${ref.documentId}/${ref.productId}`;

export function choicesByProduct(choices: ScoringChoice[]): Map<string, ScoringChoice> {
  return new Map(choices.map((choice) => [choiceKey({ auditId: choice.audit_id, documentId: choice.document_id, productId: choice.product_id }), choice]));
}

/**
 * The product classes a person can choose for scoring: those the take-back systems and wanted
 * records name, since a class only matters for matching them. By code; the first label wins.
 */
export function productClassOptions(data: ScoringData): { code: string; label: string | undefined }[] {
  const classes = new Map<string, string | undefined>();
  for (const ref of [...data.takeback.flatMap((system) => system.product_classes), ...data.wanted.flatMap((record) => record.product_classes)]) {
    if (!classes.get(ref.code)) classes.set(ref.code, ref.label);
  }
  return [...classes].map(([code, label]) => ({ code, label })).sort((a, b) => a.code.localeCompare(b.code));
}
