import 'server-only';
import { cache } from 'react';
import type { ConcoreUnit, Draft } from '@/pipeline/contracts';
import type { AuditPropertySet } from '@/pipeline/drafts';
import type { MatchReason } from '@/pipeline/matching';
import { type DraftScore, type ScoringData, type ScoringSettings, normalizeScoringSettings, offerOfDraft, scoreOffer } from '@/pipeline/scoring';
import { catalogProductsPartition, getPipeline, resourcesPartition } from '@/server/pipeline/config';
import { loadTakebackSystems, loadWantedRecords } from './resources';

/**
 * The score of a product draft (`src/pipeline/scoring.ts`): what the synced catalogue says about a
 * comparable product, and which take-back systems and wanted records fit. Calculated on every
 * read from what is stored right now; nothing is saved with the draft.
 */

export type DraftScoreView = {
  /** 0 to 1 over the parts that exist. */
  total: number | undefined;
  environment:
    | {
        score: number;
        referenceId: string;
        referenceName: string;
        /** How well the reference fits the draft, 0 to 1. */
        match: number;
        gwpPerUnit: number | undefined;
        gwpUnit: string | undefined;
        /** GWP of making the draft's amount new; absent when the reference has another unit. */
        gwpAvoided: number | undefined;
        cpx: number | undefined;
      }
    | undefined;
  /** Absent when no take-back systems are loaded. */
  takeback: { score: number; matches: { id: string; name: string; manufacturer: string; city: string | undefined; km: number | undefined; score: number; reasons: MatchReason[] }[] } | undefined;
  /** Absent when no wanted records are loaded. */
  wanted:
    | { score: number; matches: { id: string; title: string; city: string; km: number | undefined; amount: number; unit: ConcoreUnit; coverage: number | undefined; score: number; reasons: MatchReason[] }[] }
    | undefined;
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

function toView(score: DraftScore): DraftScoreView {
  const environment = score.environment;
  return {
    total: score.total,
    environment: environment && {
      score: environment.score,
      referenceId: environment.reference.product_id,
      referenceName: environment.reference.name,
      match: environment.reference.match,
      gwpPerUnit: environment.gwp_per_unit,
      gwpUnit: environment.gwp_unit,
      gwpAvoided: environment.gwp_avoided,
      cpx: environment.cpx,
    },
    takeback: score.takeback && {
      score: score.takeback.score,
      matches: score.takeback.matches.map((match) => ({
        id: match.system.id,
        name: match.system.name,
        manufacturer: match.system.manufacturer,
        city: match.nearest?.location.city,
        km: match.nearest?.km,
        score: match.score,
        reasons: match.reasons,
      })),
    },
    wanted: score.wanted && {
      score: score.wanted.score,
      matches: score.wanted.matches.map((match) => ({
        id: match.record.id,
        title: match.record.title,
        city: match.record.location.city,
        km: match.km,
        amount: match.record.amount.value,
        unit: match.record.amount.unit,
        coverage: match.coverage,
        score: match.score,
        reasons: match.reasons,
      })),
    },
  };
}

/** A stored choice as people read it, from the property set of the run that made the draft. */
export type ChoiceLabel = (slug: string, value: string) => string;

export function choiceLabel(propertySet: AuditPropertySet | undefined): ChoiceLabel {
  const labels = new Map((propertySet?.properties ?? []).map((property) => [property.slug, new Map((property.choices ?? []).map((choice) => [choice.value, choice.label]))]));
  return (slug, value) => labels.get(slug)?.get(value) ?? value;
}

/**
 * Score a product draft with its instances. The building's place is not known to the prototype
 * (Concore's building list carries no coordinates), so distance stays `unknown` in every match.
 */
export function scoreDraft(product: Draft, instances: Draft[], data: ScoringData, label?: ChoiceLabel): DraftScoreView {
  return toView(scoreOffer(offerOfDraft(product, instances, { label }), data));
}
