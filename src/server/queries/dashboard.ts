import 'server-only';
import type { ConcoreUnit, Draft, DraftState } from '@/pipeline/contracts';
import { commitBlockers } from '@/pipeline/drafts';
import { matchOffer } from '@/pipeline/draft-matching';
import { DEFAULT_SCORING_SETTINGS, type ScoreInputs, type ScoringSettings, offerOfDraft, scoreInputsOf } from '@/pipeline/scoring';
import { buildingPartition, catalogProductsPartition, getPipeline } from '@/server/pipeline/config';
import { listAudits } from './buildings';
import { choiceKey, choiceLabel, choicesByProduct, loadScoringData, loadScoringSettings } from './draft-scores';
import { listDocumentRows, listRunRows } from './pipeline';

/**
 * The building's dashboard: what the pipeline holds for it (documents, runs, drafts and their
 * quantities) and what its product drafts score. Products carry their `ScoreInputs`, not their
 * scores, so the screen can score them with the saved settings and with settings someone is
 * trying, the same way (`scoreFromInputs`). Nothing here calls Concore except for the building's
 * files and audits.
 */

export type DashboardProduct = {
  auditId: string;
  documentId: string;
  productId: string;
  name: string;
  amount: number | undefined;
  unit: ConcoreUnit;
  state: DraftState;
  inputs: ScoreInputs;
};

export type VetoPropertyOption = { slug: string; label: string; type: 'boolean' | 'select' | 'multiselect'; choices: { value: string; label: string }[] };

export type BuildingDashboard = {
  documents: { total: number; analysed: number; running: number; failed: number; none: number };
  runs: { total: number; lastStartedAt: string | undefined };
  audits: { id: string; name: string; products: number; instances: number }[];
  drafts: {
    products: number;
    instances: number;
    open: number;
    committed: number;
    discarded: number;
    /** Open products with a review reason. */
    review: number;
    /** Open products that cannot be committed until someone fixes them. */
    blocked: number;
    edited: number;
  };
  /** The products' amounts added up per unit, discarded ones left out. */
  quantities: { unit: ConcoreUnit; amount: number; products: number }[];
  scoring: {
    settings: ScoringSettings;
    defaults: ScoringSettings;
    updatedAt: string | undefined;
    catalogEntries: number;
    catalogSyncedAt: string | undefined;
    takebackSystems: number;
    wantedOpen: number;
    /** Properties of this building's audits a veto rule can name: yes/no and choice properties. */
    properties: VetoPropertyOption[];
  };
  /** Product drafts that are not discarded, with what their score is made of. */
  products: DashboardProduct[];
};

export async function getBuildingDashboard(buildingId: string): Promise<BuildingDashboard> {
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  const [documents, runs, audits, stored, data, { settings, updatedAt }, sync, choices] = await Promise.all([
    listDocumentRows(buildingId),
    listRunRows(buildingId),
    listAudits(buildingId),
    store.listBuildingDrafts(pk),
    loadScoringData(),
    loadScoringSettings(),
    catalogProductsPartition().then(({ pk: catalogPk }) => store.getCatalogSync(catalogPk)),
    store.listScoringChoices(pk).then(choicesByProduct),
  ]);

  const products = stored.filter(({ draft }) => draft.item.type === 'PRODUCT');
  const instances = new Map<string, Draft[]>();
  for (const { ref, draft } of stored) {
    if (draft.item.type !== 'INSTANCE') continue;
    const key = choiceKey(ref);
    instances.set(key, [...(instances.get(key) ?? []), draft]);
  }

  // A material is stored as its id; its name is in the choices of the run that made the draft.
  const runIds = [...new Set(products.flatMap(({ draft }) => draft.sources[0]?.run_id ?? []))];
  const propertySets = new Map(await Promise.all(runIds.map(async (id) => [id, (await store.getRun(pk, id))?.property_set] as const)));
  const labels = new Map([...propertySets].map(([id, set]) => [id, choiceLabel(set)] as const));
  const asked = (runId: string | undefined) => propertySets.get(runId ?? '')?.properties.map((property) => property.slug) ?? [];
  const vetoProperties = new Map<string, VetoPropertyOption>();
  for (const property of [...propertySets.values()].flatMap((set) => set?.properties ?? [])) {
    if (vetoProperties.has(property.slug) || (property.type !== 'boolean' && property.type !== 'select' && property.type !== 'multiselect')) continue;
    vetoProperties.set(property.slug, { slug: property.slug, label: property.label, type: property.type, choices: (property.choices ?? []).map((choice) => ({ value: choice.value, label: choice.label })) });
  }

  const open = products.filter(({ draft }) => draft.state === 'draft');
  const kept = products.filter(({ draft }) => draft.state !== 'discarded');
  const quantities = new Map<ConcoreUnit, { amount: number; products: number }>();
  for (const { draft } of kept) {
    if (draft.item.amount === undefined) continue;
    const sum = quantities.get(draft.item.unit) ?? { amount: 0, products: 0 };
    quantities.set(draft.item.unit, { amount: sum.amount + draft.item.amount, products: sum.products + 1 });
  }

  const auditNames = new Map(audits.map((audit) => [audit.id, audit.name]));
  const auditIds = [...new Set([...audits.map((audit) => audit.id), ...stored.map(({ ref }) => ref.auditId)])];
  const now = new Date();

  return {
    documents: {
      total: documents.length,
      analysed: documents.filter((row) => row.analysis === 'extracted' || row.analysis === 'partial').length,
      running: documents.filter((row) => row.analysis === 'queued' || row.analysis === 'extracting').length,
      failed: documents.filter((row) => row.analysis === 'failed').length,
      none: documents.filter((row) => row.analysis === 'none').length,
    },
    runs: { total: runs.length, lastStartedAt: runs.map((run) => run.startedAt).sort().at(-1) },
    audits: auditIds
      .map((id) => ({
        id,
        name: auditNames.get(id) ?? id,
        products: products.filter(({ ref }) => ref.auditId === id).length,
        instances: stored.filter(({ ref, draft }) => ref.auditId === id && draft.item.type === 'INSTANCE').length,
      }))
      .filter((audit) => auditNames.has(audit.id) || audit.products > 0),
    drafts: {
      products: products.length,
      instances: stored.length - products.length,
      open: open.length,
      committed: products.filter(({ draft }) => draft.state === 'committed').length,
      discarded: products.length - kept.length,
      review: open.filter(({ draft }) => draft.review_reasons.length > 0).length,
      blocked: open.filter(({ draft }) => commitBlockers(draft).length > 0).length,
      edited: products.filter(({ draft }) => draft.edited_by_user).length,
    },
    quantities: [...quantities].map(([unit, sum]) => ({ unit, ...sum })).sort((a, b) => b.products - a.products),
    scoring: {
      settings,
      defaults: DEFAULT_SCORING_SETTINGS,
      updatedAt,
      catalogEntries: data.catalog.length,
      catalogSyncedAt: sync?.finished_at,
      takebackSystems: data.takeback.length,
      wantedOpen: data.wanted.filter((record) => record.status === 'open').length,
      properties: [...vetoProperties.values()].sort((a, b) => a.label.localeCompare(b.label, 'de')),
    },
    products: kept.map(({ ref, draft }) => {
      const choice = choices.get(choiceKey(ref));
      const runId = draft.sources[0]?.run_id;
      const offer = offerOfDraft(draft, instances.get(choiceKey(ref)) ?? [], { label: labels.get(runId ?? '') });
      return {
        auditId: ref.auditId,
        documentId: ref.documentId,
        productId: ref.productId,
        name: draft.item.name,
        amount: draft.item.amount,
        unit: draft.item.unit,
        state: draft.state,
        inputs: scoreInputsOf(offer, matchOffer(offer, data, settings.matching, now, { reference_id: choice?.reference_product_id }), asked(runId)),
      };
    }),
  };
}
