import 'server-only';
import type { ConcoreUnit, Draft, DraftState, PropertyValue, ReviewReason, UnmappedReason } from '@/pipeline/contracts';
import {
  type AuditPropertySet,
  type AuditPropertyType,
  commitBlockers,
  editableProperties,
  missingMandatory,
  type PropertyChoice,
  REVIEW_CONFIDENCE_THRESHOLD,
} from '@/pipeline/drafts';
import { parseCsv, readXlsx } from '@/pipeline/extract/spreadsheet';
import type { DraftRef, JobRecord, JobStatus, RunRecord, StoredDraft } from '@/pipeline/store';
import { listFiles, unwrap } from '@/server/concore';
import { buildingPartition, getPipeline } from '@/server/pipeline/config';
import { choiceKey, choiceLabel, choicesByProduct, type DraftScoreView, loadScoringData, scoreDraft } from './draft-scores';

/**
 * Reads for the document pipeline. Documents themselves come from Concore (files attached to a
 * building); runs, jobs and drafts come from the prototype's DynamoDB table. View models only.
 */

// ---------------------------------------------------------------- documents

export type AnalysisStatus = 'none' | JobStatus;

export type DocumentRow = {
  id: string;
  name: string;
  contentType: string;
  uploadedAt: string;
  sizeBytes: number | undefined;
  /** A person's description and notes (empty when there are none). */
  description: string;
  notes: string;
  analysis: AnalysisStatus;
  /** The run of the latest analysis. */
  runId: string | undefined;
  products: number | undefined;
  instances: number | undefined;
};

/** A job that is still waiting after its deadline has failed, whatever the record says. */
function effectiveStatus(job: JobRecord, now: string): JobStatus {
  return (job.status === 'queued' || job.status === 'extracting') && now > job.deadline ? 'failed' : job.status;
}

export async function listDocumentRows(buildingId: string): Promise<DocumentRow[]> {
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  const [files, known, jobs] = await Promise.all([
    unwrap('listFiles', listFiles({ path: { building_id: buildingId } })),
    store.listDocuments(pk),
    store.listJobs(pk),
  ]);
  const now = new Date().toISOString();
  const records = new Map(known.map((document) => [document.document_id, document]));
  const latest = new Map<string, JobRecord>();
  for (const job of jobs) {
    const current = latest.get(job.document_id);
    if (!current || job.queued_at > current.queued_at) latest.set(job.document_id, job);
  }
  return files.documents
    .map((file) => {
      const job = latest.get(file.file_id);
      return {
        id: file.file_id,
        name: file.file_name,
        contentType: file.content_type,
        uploadedAt: file.created,
        sizeBytes: records.get(file.file_id)?.size_bytes,
        description: records.get(file.file_id)?.description ?? '',
        notes: records.get(file.file_id)?.notes ?? '',
        analysis: job ? effectiveStatus(job, now) : ('none' as const),
        runId: job?.run_id,
        products: job?.products,
        instances: job?.instances,
      };
    })
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

// ---------------------------------------------------------------- runs

export type RunStatus = 'running' | 'done' | 'partial' | 'failed';

export type JobRow = {
  documentId: string;
  documentName: string;
  status: JobStatus;
  attempt: number;
  products: number;
  instances: number;
  failureCode: string | undefined;
  warnings: string[];
  extractor: string | undefined;
};

export type RunRow = {
  id: string;
  auditId: string;
  auditName: string;
  startedAt: string;
  status: RunStatus;
  documents: number;
  finished: number;
  failed: number;
  products: number;
  instances: number;
};

export type RunDetail = RunRow & { jobs: JobRow[] };

function toJobRow(job: JobRecord, now: string): JobRow {
  const status = effectiveStatus(job, now);
  return {
    documentId: job.document_id,
    documentName: job.document_name,
    status,
    attempt: job.attempt,
    products: job.products ?? 0,
    instances: job.instances ?? 0,
    failureCode: status === 'failed' ? (job.failure_code ?? 'timeout') : undefined,
    warnings: job.warnings ?? [],
    extractor: job.extractor ? `${job.extractor.name} ${job.extractor.version}` : undefined,
  };
}

function toRunRow(run: RunRecord, jobs: JobRow[]): RunRow {
  const waiting = jobs.filter((job) => job.status === 'queued' || job.status === 'extracting').length;
  const failed = jobs.filter((job) => job.status === 'failed').length;
  const partial = jobs.some((job) => job.status === 'partial');
  const status: RunStatus = waiting > 0 ? 'running' : failed === jobs.length && jobs.length > 0 ? 'failed' : failed > 0 || partial ? 'partial' : 'done';
  return {
    id: run.run_id,
    auditId: run.audit_id,
    auditName: run.audit_name,
    startedAt: run.started_at,
    status,
    documents: jobs.length,
    finished: jobs.length - waiting,
    failed,
    products: jobs.reduce((sum, job) => sum + job.products, 0),
    instances: jobs.reduce((sum, job) => sum + job.instances, 0),
  };
}

export async function listRunRows(buildingId: string): Promise<RunRow[]> {
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  const [runs, jobs] = await Promise.all([store.listRuns(pk), store.listJobs(pk)]);
  const now = new Date().toISOString();
  return runs.map((run) => toRunRow(run, jobs.filter((job) => job.run_id === run.run_id).map((job) => toJobRow(job, now))));
}

export async function getRunDetail(buildingId: string, runId: string): Promise<RunDetail | null> {
  if (!/^[\w-]{8,64}$/.test(runId)) return null;
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  const [run, jobs] = await Promise.all([store.getRun(pk, runId), store.listJobs(pk, runId)]);
  if (!run) return null;
  const now = new Date().toISOString();
  const rows = jobs.map((job) => toJobRow(job, now));
  return { ...toRunRow(run, rows), jobs: rows };
}

// ---------------------------------------------------------------- drafts

export type DraftView = {
  ref: DraftRef;
  id: string;
  version: number;
  type: 'PRODUCT' | 'INSTANCE';
  name: string;
  description: string;
  amount: number | undefined;
  unit: ConcoreUnit;
  state: DraftState;
  edited: boolean;
  reviewReasons: ReviewReason[];
  /** Reasons that stop a commit until the draft is fixed. */
  blockers: ReviewReason[];
  commitError: string | undefined;
  concoreItemId: string | undefined;
  /** For a product: how many positions it was built from. */
  positions: number;
  /**
   * `label` is Concore's display name for the property; the slug when the run's property set lacks
   * it. `origin` is the document's key the value came from (absent when not recorded).
   */
  properties: { slug: string; label: string; value: string; origin: string | undefined }[];
  /**
   * The properties a person can edit on this draft, empty ones included, in the audit's order.
   * Only filled by `getDraftDetail` (the list does not need them).
   */
  fields: PropertyField[];
  /**
   * What the document said that no property took, and why. For a product this includes its
   * instances' leftovers: `positions` counts how many positions said exactly this.
   */
  unmapped: { key: string; value: string; reason: UnmappedReason | undefined; positions: number }[];
  /** Product properties whose positions disagree; the first value is the one taken. */
  conflicts: { slug: string; label: string; values: { value: string; positions: number }[] }[];
  sources: { documentId: string; place: string; confidence: number }[];
  /** The facts behind the review reasons, for the explanation a review Chip shows. */
  review: {
    /** Positions below `threshold`, and the lowest confidence among them. */
    lowConfidence: { positions: number; lowest: number; threshold: number } | undefined;
    /** Positions read from handwriting. */
    handwritten: number;
    /** Labels of the mandatory properties without a value (empty when the property set is not loaded). */
    missing: string[];
  };
  /** For a product: what it is matched with and how much it is worth keeping in use (`draft-scores.ts`). Absent on instances. */
  score: DraftScoreView | undefined;
};

export type DraftDetail = {
  product: DraftView;
  instances: DraftView[];
};

/** One editable property with its stored value (plain JSON) and, for a select, its choices. */
export type PropertyField = {
  slug: string;
  label: string;
  type: AuditPropertyType;
  required: boolean;
  value: PropertyValue | undefined;
  choices: PropertyChoice[] | undefined;
  openChoices: boolean;
  /** The document's key the value came from, when it differs from the slug. */
  origin: string | undefined;
};

/** Keys compare like the mapping does: case, `-` and `_` ignored. */
const sameKey = (a: string, b: string) => a.toLowerCase().replace(/[-_]/g, '') === b.toLowerCase().replace(/[-_]/g, '');

function fieldsOf(draft: Draft, propertySet: AuditPropertySet | undefined): PropertyField[] {
  if (!propertySet) return [];
  const isProduct = draft.item.type === 'PRODUCT';
  return editableProperties(propertySet, draft.item.type).map((property) => {
    const origin = draft.property_origins?.[property.slug]?.key;
    return {
      slug: property.slug,
      label: property.label,
      type: property.type,
      required: isProduct ? property.mandatoryProduct : property.mandatoryInstance,
      value: draft.item.properties[property.slug],
      choices: property.choices,
      openChoices: property.openChoices ?? false,
      origin: origin && !sameKey(origin, property.slug) ? origin : undefined,
    };
  });
}

/** The audit's properties as the run stored them: label, and the labels of a select's choices. */
type PropertyLabels = ReadonlyMap<string, { label: string; choices?: ReadonlyMap<string, string> }>;

/** A value as people read it: a choice by its label (a product class's code by its name). */
function showValue(value: PropertyValue, choices?: ReadonlyMap<string, string>): string {
  const named = (text: string) => choices?.get(text) ?? text;
  if (Array.isArray(value)) return value.map(named).join(', ');
  if (typeof value === 'object') return value.unit ? `${value.value} ${value.unit}` : String(value.value);
  return typeof value === 'string' ? named(value) : String(value);
}

function place(source: Draft['sources'][number]): string {
  const parts = [
    source.sheet ?? undefined,
    source.page != null ? `p. ${source.page}` : undefined,
    source.row != null ? `row ${source.row}` : undefined,
    source.ref ?? undefined,
  ];
  return parts.filter(Boolean).join(' · ');
}

const MIRRORED_SLUGS: ReadonlySet<string> = new Set(['name', 'beschreibung']);

/** Position of a property in the audit's property set (the labels map keeps its order). */
function order(labels: PropertyLabels, slug: string): number {
  const index = [...labels.keys()].indexOf(slug);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/** Leftover attributes of some drafts, the same key, value and reason counted once per position. */
function gatherUnmapped(drafts: Draft[]): DraftView['unmapped'] {
  const gathered = new Map<string, DraftView['unmapped'][number]>();
  for (const draft of drafts) {
    for (const attribute of draft.unmapped_attributes) {
      const id = JSON.stringify([attribute.key, attribute.value, attribute.reason ?? null]);
      const seen = gathered.get(id);
      if (seen) seen.positions += 1;
      else gathered.set(id, { key: attribute.key, value: attribute.value, reason: attribute.reason, positions: 1 });
    }
  }
  return [...gathered.values()];
}

function toDraftView({ ref, draft }: StoredDraft, labels: PropertyLabels = new Map(), propertySet?: AuditPropertySet): DraftView {
  const unsure = draft.sources.filter((source) => source.confidence < REVIEW_CONFIDENCE_THRESHOLD);
  return {
    ref,
    id: draft.draft_id,
    version: draft.version,
    type: draft.item.type,
    name: draft.item.name,
    description: draft.item.description ?? '',
    amount: draft.item.amount,
    unit: draft.item.unit,
    state: draft.state,
    edited: draft.edited_by_user,
    reviewReasons: draft.review_reasons,
    blockers: commitBlockers(draft),
    commitError: draft.commit.error_code,
    concoreItemId: draft.commit.concore_item_id,
    positions: draft.sources.length,
    properties: Object.entries(draft.item.properties)
      // name and description are mirrored into the properties for Concore; the form above shows them.
      .filter(([slug]) => !MIRRORED_SLUGS.has(slug))
      .map(([slug, value]) => {
        const origin = draft.property_origins?.[slug]?.key;
        return { slug, label: labels.get(slug)?.label ?? slug, value: showValue(value, labels.get(slug)?.choices), origin: origin && !sameKey(origin, slug) ? origin : undefined };
      })
      // In the order of the audit's property set; what it does not list goes last.
      .sort((a, b) => order(labels, a.slug) - order(labels, b.slug)),
    unmapped: gatherUnmapped([draft]),
    fields: fieldsOf(draft, propertySet),
    conflicts: (draft.property_conflicts ?? []).map((conflict) => ({
      slug: conflict.slug,
      label: labels.get(conflict.slug)?.label ?? conflict.slug,
      values: conflict.values.map(({ value, position_ids }) => ({ value: showValue(value, labels.get(conflict.slug)?.choices), positions: position_ids.length })),
    })),
    sources: draft.sources.map((source) => ({ documentId: source.document_id, place: place(source), confidence: source.confidence })),
    review: {
      lowConfidence:
        unsure.length > 0 ? { positions: unsure.length, lowest: Math.min(...unsure.map((source) => source.confidence)), threshold: REVIEW_CONFIDENCE_THRESHOLD } : undefined,
      handwritten: draft.sources.filter((source) => source.capture === 'handwritten').length,
      missing: propertySet ? missingMandatory(draft, propertySet).map((slug) => labels.get(slug)?.label ?? slug) : [],
    },
    score: undefined,
  };
}

/**
 * Product drafts of an audit, optionally of one document and of one run (a product counts for a run
 * when one of its positions came from it). Instances are loaded with `getDraftDetail`.
 */
export async function listProductDraftViews(buildingId: string, auditId: string, documentId?: string, runId?: string): Promise<DraftView[]> {
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  // Instances come along: the audit keeps some properties a score needs (condition, year) on them.
  const [drafts, data, choices] = await Promise.all([store.listAuditDrafts(pk, auditId), loadScoringData(), store.listScoringChoices(pk, auditId).then(choicesByProduct)]);
  const instances = new Map<string, Draft[]>();
  for (const { ref, draft } of drafts) {
    if (draft.item.type === 'INSTANCE') instances.set(ref.productId, [...(instances.get(ref.productId) ?? []), draft]);
  }
  const products = drafts
    .filter((stored) => stored.draft.item.type === 'PRODUCT' && (!documentId || stored.ref.documentId === documentId))
    .filter((stored) => !runId || stored.draft.sources.some((source) => source.run_id === runId));
  // A material is stored as its id; its name is in the choices of the run that made the draft.
  const runIds = [...new Set(products.flatMap((stored) => stored.draft.sources[0]?.run_id ?? []))];
  const sets = new Map(await Promise.all(runIds.map(async (id) => [id, (await store.getRun(pk, id))?.property_set] as const)));
  const labels = new Map([...sets].map(([id, set]) => [id, choiceLabel(set)] as const));
  const asked = (runId: string | undefined) => sets.get(runId ?? '')?.properties.map((property) => property.slug) ?? [];
  return products
    .map((stored) => {
      const runId = stored.draft.sources[0]?.run_id;
      return {
        ...toDraftView(stored),
        score: scoreDraft(stored.draft, instances.get(stored.ref.productId) ?? [], data, labels.get(runId ?? ''), choices.get(choiceKey(stored.ref)), asked(runId)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getDraftDetail(buildingId: string, ref: DraftRef): Promise<DraftDetail | null> {
  const { store } = getPipeline();
  const { pk } = await buildingPartition(buildingId);
  const product = { auditId: ref.auditId, documentId: ref.documentId, productId: ref.productId };
  const [stored, instances, data, choice] = await Promise.all([
    store.getDraft(pk, product),
    store.listInstanceDrafts(pk, product),
    loadScoringData(),
    store.getScoringChoice(pk, product),
  ]);
  if (!stored) return null;
  // The audit's property and choice labels were stored with the run that made the draft.
  const runId = stored.draft.sources[0]?.run_id;
  const run = runId ? await store.getRun(pk, runId) : undefined;
  const labels: PropertyLabels = new Map(
    (run?.property_set.properties ?? []).map((property) => [
      property.slug,
      { label: property.label, ...(property.choices ? { choices: new Map(property.choices.map((choice) => [choice.value, choice.label])) } : {}) },
    ]),
  );
  return {
    // The leftovers live on the instances; the product shows them all at once.
    product: {
      ...toDraftView(stored, labels, run?.property_set),
      unmapped: gatherUnmapped([stored.draft, ...instances.map((instance) => instance.draft)]),
      score: scoreDraft(
        stored.draft,
        instances.map((instance) => instance.draft),
        data,
        choiceLabel(run?.property_set),
        choice,
        run?.property_set.properties.map((property) => property.slug),
      ),
    },
    instances: instances.map((instance) => toDraftView(instance, labels, run?.property_set)).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ---------------------------------------------------------------- document reader

/** How many rows of a sheet the reader shows. */
export const PREVIEW_ROWS = 200;

export type DocumentPreview = {
  id: string;
  name: string;
  contentType: string;
  /** Concore's time-limited link to the file itself (the same one its own app displays). */
  url: string;
  kind: 'pdf' | 'image' | 'table' | 'other';
  /** For `table`: the first PREVIEW_ROWS rows of each sheet, as text. */
  sheets: { name: string; rows: string[][]; totalRows: number }[];
};

function previewKind(name: string, contentType: string): DocumentPreview['kind'] {
  const lower = name.toLowerCase();
  if (contentType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (contentType.startsWith('image/')) return 'image';
  if (lower.endsWith('.csv') || lower.endsWith('.xlsx') || contentType === 'text/csv' || contentType.includes('spreadsheetml')) return 'table';
  return 'other';
}

/** A document of the building, ready to be shown: a link for PDFs and images, rows for tables. */
export async function getDocumentPreview(buildingId: string, documentId: string): Promise<DocumentPreview | null> {
  const files = await unwrap('listFiles', listFiles({ path: { building_id: buildingId } }));
  const file = files.documents.find((candidate) => candidate.file_id === documentId);
  if (!file) return null;
  const kind = previewKind(file.file_name, file.content_type);
  const preview: DocumentPreview = { id: file.file_id, name: file.file_name, contentType: file.content_type, url: file.url, kind, sheets: [] };
  if (kind !== 'table') return preview;
  try {
    const response = await fetch(file.url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Download answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const sheets = file.file_name.toLowerCase().endsWith('.csv') || file.content_type === 'text/csv'
      ? [{ name: file.file_name, rows: parseCsv(new TextDecoder('utf-8').decode(bytes)) }]
      : await readXlsx(bytes);
    preview.sheets = sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.slice(0, PREVIEW_ROWS), totalRows: sheet.rows.length }));
  } catch (error) {
    // The reader then shows the download link only.
    console.error('[query getDocumentPreview] could not read the table', error);
    preview.kind = 'other';
  }
  return preview;
}
