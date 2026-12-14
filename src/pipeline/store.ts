/**
 * The prototype's own data in one DynamoDB table. Everything of one building of one
 * organisation shares a partition, so each screen is one query:
 *
 *   pk  <scope>#B#<buildingId>
 *   sk  DOC#<documentId>                                   a document (Concore file) we know
 *       RUN#<runId>                                        a run; runId starts with its timestamp
 *       CHOICES#<runId>#<slug>                             a select property's choices, as the run saw them
 *       JOB#<runId>#<documentId>                           one document in a run
 *       DRAFT#<auditId>#<documentId>#P#<productId>         a product draft
 *       DRAFT#<auditId>#<documentId>#I#<productId>#<id>    an instance draft
 *       SCORECHOICE#<auditId>#<documentId>#<productId>      what a person chose for a product draft's score
 *
 * Catalogue drafts (products for Concore's product catalogue) belong to the organisation, not to
 * a building, and have a partition of their own:
 *
 *   pk  <scope>#CATALOG
 *   sk  PDRAFT#<draftId>                                   draftId starts with its timestamp
 *
 * The synced copy of Concore's product catalogue, again per organisation:
 *
 *   pk  <scope>#PRODUCTS
 *   sk  P#<productId>                                      a product or component
 *       SYNC                                               the last sync
 *
 * What drafts are matched against, per organisation (sample data, see `sample-data.ts`):
 *
 *   pk  <scope>#RESOURCES
 *   sk  TAKEBACK#<id>                                      a take-back system
 *       WANTED#<id>                                        a wanted record ("Gesuch")
 *       SCORING                                            the organisation's scoring settings
 *
 * Shared by the Next.js server and the Lambda functions; the caller passes the client and the
 * table name.
 */
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { type CatalogEntry, type CatalogSync, catalogDiff } from './catalog';
import type { CatalogDraft, CatalogDraftState } from './catalog-drafts';
import type { Draft, ExtractFailureCode } from './contracts';
import type { AuditProperty, AuditPropertySet } from './drafts';
import type { ScoringSettings } from './scoring';
import type { TakebackSystem } from './takeback';
import type { WantedRecord } from './wanted';

export type JobStatus = 'queued' | 'extracting' | 'extracted' | 'partial' | 'failed';

export interface DocumentRecord {
  document_id: string;
  name: string;
  media_type: string;
  size_bytes: number;
  sha256: string;
  uploaded_at: string;
  /** What a person says the document is. Free text, kept here: Concore's file entry has no such field. */
  description?: string;
  /** A person's notes on the document. Free text for now; in a full environment these become comments. */
  notes?: string;
  /** When `description` or `notes` last changed. */
  annotated_at?: string;
}

export interface RunRecord {
  run_id: string;
  building_id: string;
  audit_id: string;
  audit_name: string;
  started_at: string;
  document_ids: string[];
  /** The audit's properties as they were when the run started. */
  property_set: AuditPropertySet;
}

export interface JobRecord {
  run_id: string;
  document_id: string;
  document_name: string;
  job_id: string;
  audit_id: string;
  status: JobStatus;
  attempt: number;
  deadline: string;
  queued_at: string;
  updated_at: string;
  units?: { total: number; failed: number };
  resume_token?: string | null;
  failure_code?: ExtractFailureCode | 'invalid_result' | 'timeout';
  extractor?: { name: string; version: string };
  result_key?: string;
  products?: number;
  instances?: number;
  warnings?: string[];
}

/** Where a draft lives. `documentId` is `manual` for a draft a person added by hand. */
export interface DraftRef {
  auditId: string;
  documentId: string;
  productId: string;
  instanceId?: string;
}

/**
 * What a person chose for scoring a product draft, where the automatic guess is wrong or has
 * nothing to go on: the catalogue product it is compared with, and its product class. Kept apart
 * from the draft: it is the prototype's own, never sent to Concore.
 */
export interface ScoringChoice {
  audit_id: string;
  document_id: string;
  product_id: string;
  /** A product of the synced catalogue. */
  reference_product_id?: string;
  /** A product class code, e.g. `AB.03.04`. */
  product_class?: string;
  updated_at: string;
}

const scoringChoiceSk = (ref: Pick<DraftRef, 'auditId' | 'documentId' | 'productId'>) => `SCORECHOICE#${ref.auditId}#${ref.documentId}#${ref.productId}`;

export interface StoredDraft {
  ref: DraftRef;
  draft: Draft;
}

/** A write lost against a newer version, or a state change that is no longer allowed. */
export class StoreConflictError extends Error {
  constructor(message = 'The record changed in the meantime') {
    super(message);
    this.name = 'StoreConflictError';
  }
}

/** A catalogue draft as a list shows it: without EPD groups, properties and notes. */
export type CatalogDraftSummary = Omit<CatalogDraft, 'product' | 'notes'> & { product: Pick<CatalogDraft['product'], 'name' | 'classification'> };

export const catalogProductsKey = (scope: string) => `${scope}#PRODUCTS`;
export const catalogKey = (scope: string) => `${scope}#CATALOG`;
export const resourcesKey = (scope: string) => `${scope}#RESOURCES`;
const catalogSk = (draftId: string) => `PDRAFT#${draftId}`;

export const buildingKey = (scope: string, buildingId: string) => `${scope}#B#${buildingId}`;

/** A run id that sorts by time: `20261130T120400Z-1a2b3c`. */
export function newRunId(now: Date, random: string): string {
  return `${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}-${random.slice(0, 6)}`;
}

const draftSk = (ref: DraftRef) =>
  ref.instanceId
    ? `DRAFT#${ref.auditId}#${ref.documentId}#I#${ref.productId}#${ref.instanceId}`
    : `DRAFT#${ref.auditId}#${ref.documentId}#P#${ref.productId}`;

function refOf(draft: Draft, documentId: string): DraftRef {
  return draft.item.type === 'INSTANCE'
    ? { auditId: draft.item.audit_id, documentId, productId: draft.item.parent_id ?? '', instanceId: draft.draft_id }
    : { auditId: draft.item.audit_id, documentId, productId: draft.draft_id };
}

type Item = Record<string, unknown>;

export class PipelineStore {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  // ------------------------------------------------------------ helpers

  private async queryAll(pk: string, prefix: string, options: { newestFirst?: boolean; filter?: { expression: string; names: Record<string, string>; values: Item } } = {}): Promise<Item[]> {
    const items: Item[] = [];
    let cursor: Item | undefined;
    do {
      const page = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
          ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix, ...options.filter?.values },
          ...(options.filter ? { FilterExpression: options.filter.expression, ExpressionAttributeNames: options.filter.names } : {}),
          ScanIndexForward: !options.newestFirst,
          ExclusiveStartKey: cursor,
        }),
      );
      items.push(...(page.Items ?? []));
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return items;
  }

  private async get(pk: string, sk: string): Promise<Item | undefined> {
    const result = await this.client.send(new GetCommand({ TableName: this.table, Key: { pk, sk } }));
    return result.Item;
  }

  private async batch(requests: ({ PutRequest: { Item: Item } } | { DeleteRequest: { Key: Item } })[]): Promise<void> {
    for (let start = 0; start < requests.length; start += 25) {
      let pending: typeof requests | undefined = requests.slice(start, start + 25);
      for (let attempt = 0; pending && pending.length > 0; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
        if (attempt > 6) throw new Error('DynamoDB kept returning unprocessed items');
        const result = await this.client.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending } }));
        pending = result.UnprocessedItems?.[this.table] as typeof requests | undefined;
      }
    }
  }

  private static strip<T>(item: Item): T {
    const { pk: _pk, sk: _sk, kind: _kind, document_ref: _document, ...rest } = item;
    return rest as T;
  }

  // ------------------------------------------------------------ documents

  async putDocument(pk: string, document: DocumentRecord): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: `DOC#${document.document_id}`, kind: 'document', ...document } }));
  }

  async getDocument(pk: string, documentId: string): Promise<DocumentRecord | undefined> {
    const item = await this.get(pk, `DOC#${documentId}`);
    return item ? PipelineStore.strip<DocumentRecord>(item) : undefined;
  }

  async listDocuments(pk: string): Promise<DocumentRecord[]> {
    return (await this.queryAll(pk, 'DOC#')).map((item) => PipelineStore.strip<DocumentRecord>(item));
  }

  // ------------------------------------------------------------ runs and jobs

  /**
   * A run's choice lists go into one item per property (`CHOICES#<runId>#<slug>`), not into the
   * run: a large list (1,000+ manufacturers) would push the run item towards DynamoDB's 400 KB
   * limit, and listing runs doesn't need them.
   */
  async createRun(pk: string, run: RunRecord, jobs: JobRecord[]): Promise<void> {
    const properties = run.property_set.properties.map(({ choices: _choices, ...property }) => property);
    await this.batch([
      { PutRequest: { Item: { pk, sk: `RUN#${run.run_id}`, kind: 'run', ...run, property_set: { ...run.property_set, properties } } } },
      ...run.property_set.properties
        .filter((property) => property.choices)
        .map((property) => ({ PutRequest: { Item: { pk, sk: `CHOICES#${run.run_id}#${property.slug}`, kind: 'choices', slug: property.slug, choices: property.choices } } })),
      ...jobs.map((job) => ({ PutRequest: { Item: { pk, sk: `JOB#${job.run_id}#${job.document_id}`, kind: 'job', ...job } } })),
    ]);
  }

  /** Runs without their choice lists. */
  async listRuns(pk: string): Promise<RunRecord[]> {
    return (await this.queryAll(pk, 'RUN#', { newestFirst: true })).map((item) => PipelineStore.strip<RunRecord>(item));
  }

  /** A run with its choice lists. */
  async getRun(pk: string, runId: string): Promise<RunRecord | undefined> {
    const [item, choiceItems] = await Promise.all([this.get(pk, `RUN#${runId}`), this.queryAll(pk, `CHOICES#${runId}#`)]);
    if (!item) return undefined;
    const run = PipelineStore.strip<RunRecord>(item);
    const choices = new Map(choiceItems.map((choice) => [String(choice.slug), choice.choices as AuditProperty['choices']]));
    return {
      ...run,
      property_set: { ...run.property_set, properties: run.property_set.properties.map((property) => (choices.has(property.slug) ? { ...property, choices: choices.get(property.slug) } : property)) },
    };
  }

  /** Delete requests for a run's record and its choice lists. */
  private async runDeletes(pk: string, runId: string): Promise<{ DeleteRequest: { Key: Item } }[]> {
    const choiceItems = await this.queryAll(pk, `CHOICES#${runId}#`);
    return [`RUN#${runId}`, ...choiceItems.map((choice) => String(choice.sk))].map((sk) => ({ DeleteRequest: { Key: { pk, sk } } }));
  }

  /** Jobs of one run, or of all runs when `runId` is omitted. */
  async listJobs(pk: string, runId?: string): Promise<JobRecord[]> {
    return (await this.queryAll(pk, runId ? `JOB#${runId}#` : 'JOB#')).map((item) => PipelineStore.strip<JobRecord>(item));
  }

  async getJob(pk: string, runId: string, documentId: string): Promise<JobRecord | undefined> {
    const item = await this.get(pk, `JOB#${runId}#${documentId}`);
    return item ? PipelineStore.strip<JobRecord>(item) : undefined;
  }

  /**
   * Record the outcome of an attempt. Only applies while the stored attempt is not newer, so a
   * late result of an old attempt cannot overwrite a retry.
   */
  async finishJob(pk: string, job: Pick<JobRecord, 'run_id' | 'document_id' | 'attempt' | 'status' | 'updated_at'> & Partial<JobRecord>): Promise<void> {
    const { run_id, document_id, ...changes } = job;
    const entries = Object.entries(changes).filter(([, value]) => value !== undefined);
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk, sk: `JOB#${run_id}#${document_id}` },
          UpdateExpression: `SET ${entries.map((_, index) => `#f${index} = :v${index}`).join(', ')}`,
          ConditionExpression: 'attribute_exists(pk) AND #attempt <= :attempt',
          ExpressionAttributeNames: { '#attempt': 'attempt', ...Object.fromEntries(entries.map(([name], index) => [`#f${index}`, name])) },
          ExpressionAttributeValues: { ':attempt': job.attempt, ...Object.fromEntries(entries.map(([, value], index) => [`:v${index}`, value])) },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) throw new StoreConflictError('The job has a newer attempt');
      throw error;
    }
  }

  // ------------------------------------------------------------ drafts

  private draftItem(pk: string, documentId: string, draft: Draft): Item {
    return { pk, sk: draftSk(refOf(draft, documentId)), kind: 'draft', document_ref: documentId, ...draft };
  }

  private static stored(item: Item): StoredDraft {
    const documentId = String(item.document_ref);
    const draft = PipelineStore.strip<Draft>(item);
    return { ref: refOf(draft, documentId), draft };
  }

  /** Product drafts of an audit, optionally of one document. Instances are not read. */
  async listProductDrafts(pk: string, auditId: string, documentId?: string): Promise<StoredDraft[]> {
    const items = documentId
      ? await this.queryAll(pk, `DRAFT#${auditId}#${documentId}#P#`)
      : // Across documents the prefix also covers instances; they are read and filtered out.
        // Fine for a spike; a busy audit wants an index by item type.
        await this.queryAll(pk, `DRAFT#${auditId}#`, { filter: { expression: '#item.#type = :product', names: { '#item': 'item', '#type': 'type' }, values: { ':product': 'PRODUCT' } } });
    return items.map(PipelineStore.stored);
  }

  /** Every draft of an audit, products and instances. One query. */
  /** Every draft of the building, products and instances, across its audits. */
  async listBuildingDrafts(pk: string): Promise<StoredDraft[]> {
    return (await this.queryAll(pk, 'DRAFT#')).map(PipelineStore.stored);
  }

  async listAuditDrafts(pk: string, auditId: string): Promise<StoredDraft[]> {
    return (await this.queryAll(pk, `DRAFT#${auditId}#`)).map(PipelineStore.stored);
  }

  async listInstanceDrafts(pk: string, product: DraftRef): Promise<StoredDraft[]> {
    return (await this.queryAll(pk, `DRAFT#${product.auditId}#${product.documentId}#I#${product.productId}#`)).map(PipelineStore.stored);
  }

  async listDocumentDrafts(pk: string, auditId: string, documentId: string): Promise<StoredDraft[]> {
    return (await this.queryAll(pk, `DRAFT#${auditId}#${documentId}#`)).map(PipelineStore.stored);
  }

  async getDraft(pk: string, ref: DraftRef): Promise<StoredDraft | undefined> {
    const item = await this.get(pk, draftSk(ref));
    return item ? PipelineStore.stored(item) : undefined;
  }

  /**
   * Write a changed draft. `draft.version` must already be one higher than the version that was
   * read; the write fails with StoreConflictError when someone else wrote in between.
   */
  async saveDraft(pk: string, documentId: string, draft: Draft): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: this.draftItem(pk, documentId, draft),
          ConditionExpression: '#version = :expected',
          ExpressionAttributeNames: { '#version': 'version' },
          ExpressionAttributeValues: { ':expected': draft.version - 1 },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) throw new StoreConflictError();
      throw error;
    }
  }

  /** Remove a draft. A product goes with all of its instances. Returns how many drafts were removed. */
  async deleteDraft(pk: string, ref: DraftRef): Promise<number> {
    const product = { auditId: ref.auditId, documentId: ref.documentId, productId: ref.productId };
    const refs = ref.instanceId ? [ref] : [product, ...(await this.listInstanceDrafts(pk, product)).map((stored) => stored.ref)];
    await this.batch([
      ...refs.map((target) => ({ DeleteRequest: { Key: { pk, sk: draftSk(target) } } })),
      // A product's scoring choice goes with it.
      ...(ref.instanceId ? [] : [{ DeleteRequest: { Key: { pk, sk: scoringChoiceSk(product) } } }]),
    ]);
    return refs.length;
  }

  /**
   * Remove everything the pipeline holds for one document: its record, its jobs, all of its
   * drafts (in every audit) and the runs that are empty afterwards. Items already in Concore are
   * not touched. Result files in the bucket expire on their own.
   */
  async deleteDocument(pk: string, documentId: string): Promise<{ drafts: number; jobs: number; runs: number }> {
    const draftItems = await this.queryAll(pk, 'DRAFT#', { filter: { expression: '#ref = :document', names: { '#ref': 'document_ref' }, values: { ':document': documentId } } });
    const allJobs = await this.listJobs(pk);
    const jobs = allJobs.filter((job) => job.document_id === documentId);
    const jobRuns = new Set(jobs.map((job) => job.run_id));
    const remaining = allJobs.filter((job) => job.document_id !== documentId);
    const emptyRuns = [...jobRuns].filter((runId) => !remaining.some((job) => job.run_id === runId));

    const choices = (await this.listScoringChoices(pk)).filter((choice) => choice.document_id === documentId);
    await this.batch([
      ...draftItems.map((item) => ({ DeleteRequest: { Key: { pk, sk: String(item.sk) } } })),
      ...choices.map((choice) => ({ DeleteRequest: { Key: { pk, sk: scoringChoiceSk({ auditId: choice.audit_id, documentId: choice.document_id, productId: choice.product_id }) } } })),
      ...jobs.map((job) => ({ DeleteRequest: { Key: { pk, sk: `JOB#${job.run_id}#${job.document_id}` } } })),
      ...(await Promise.all(emptyRuns.map((runId) => this.runDeletes(pk, runId)))).flat(),
      { DeleteRequest: { Key: { pk, sk: `DOC#${documentId}` } } },
    ]);
    return { drafts: draftItems.length, jobs: jobs.length, runs: emptyRuns.length };
  }

  /**
   * The drafts (products and instances, in every audit) with a position from one of these runs.
   * Reads all drafts of the partition: fine for a spike, a busy building wants an index by run.
   */
  async listRunDrafts(pk: string, runIds: string[]): Promise<StoredDraft[]> {
    const runs = new Set(runIds);
    return (await this.queryAll(pk, 'DRAFT#'))
      .map(PipelineStore.stored)
      .filter((stored) => stored.draft.sources.some((source) => runs.has(source.run_id)));
  }

  /**
   * Remove a run: its record, its jobs, and the drafts it alone produced that are not in Concore
   * (committed and committing drafts stay, and a product that stays keeps its instances). Documents
   * are not touched; result files in the bucket expire on their own.
   */
  async deleteRun(pk: string, runId: string): Promise<{ drafts: number; jobs: number }> {
    const [jobs, drafts] = await Promise.all([this.listJobs(pk, runId), this.listRunDrafts(pk, [runId])]);
    const inConcore = (stored: StoredDraft) => stored.draft.state === 'committed' || stored.draft.state === 'committing';
    const onlyThisRun = (stored: StoredDraft) => stored.draft.sources.every((source) => source.run_id === runId);
    const removedProducts = new Set(
      drafts.filter((stored) => stored.draft.item.type === 'PRODUCT' && onlyThisRun(stored) && !inConcore(stored)).map((stored) => stored.ref.productId),
    );
    const removed = drafts.filter((stored) =>
      stored.draft.item.type === 'PRODUCT' ? removedProducts.has(stored.ref.productId) : onlyThisRun(stored) && !inConcore(stored),
    );
    // Instances of a removed product go with it, even those from other runs (a product of earlier runs
    // cannot be left without its parent). Committed ones keep their link and stay.
    const orphans = (
      await Promise.all(
        [...removedProducts].map(async (productId) => {
          const product = removed.find((stored) => stored.ref.productId === productId && !stored.ref.instanceId)!;
          return this.listInstanceDrafts(pk, product.ref);
        }),
      )
    )
      .flat()
      .filter((stored) => !inConcore(stored) && !removed.some((other) => other.ref.instanceId === stored.ref.instanceId));
    const targets = [...removed, ...orphans];
    await this.batch([
      ...targets.map((stored) => ({ DeleteRequest: { Key: { pk, sk: draftSk(stored.ref) } } })),
      ...targets.filter((stored) => !stored.ref.instanceId).map((stored) => ({ DeleteRequest: { Key: { pk, sk: scoringChoiceSk(stored.ref) } } })),
      ...jobs.map((job) => ({ DeleteRequest: { Key: { pk, sk: `JOB#${job.run_id}#${job.document_id}` } } })),
      ...(await this.runDeletes(pk, runId)),
    ]);
    return { drafts: targets.length, jobs: jobs.length };
  }

  // ------------------------------------------------------------ scoring choices

  /** The scoring choices of the building, of one audit when given. */
  async listScoringChoices(pk: string, auditId?: string): Promise<ScoringChoice[]> {
    return (await this.queryAll(pk, auditId ? `SCORECHOICE#${auditId}#` : 'SCORECHOICE#')).map((item) => PipelineStore.strip<ScoringChoice>(item));
  }

  async getScoringChoice(pk: string, ref: Pick<DraftRef, 'auditId' | 'documentId' | 'productId'>): Promise<ScoringChoice | undefined> {
    const item = await this.get(pk, scoringChoiceSk(ref));
    return item ? PipelineStore.strip<ScoringChoice>(item) : undefined;
  }

  /** Write a product draft's scoring choice; one that chooses nothing is removed. */
  async putScoringChoice(pk: string, choice: ScoringChoice): Promise<void> {
    const sk = scoringChoiceSk({ auditId: choice.audit_id, documentId: choice.document_id, productId: choice.product_id });
    if (!choice.reference_product_id && !choice.product_class) {
      await this.client.send(new DeleteCommand({ TableName: this.table, Key: { pk, sk } }));
      return;
    }
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk, kind: 'scoring_choice', ...choice } }));
  }

  async putDrafts(pk: string, documentId: string, drafts: Draft[]): Promise<void> {
    await this.batch(drafts.map((draft) => ({ PutRequest: { Item: this.draftItem(pk, documentId, draft) } })));
  }

  /**
   * Take in the drafts of a new extraction of one document. Drafts a person touched (edited,
   * committed, discarded, or being committed) stay; the untouched ones are replaced. A fresh
   * instance is dropped when a kept draft already covers its position, and a fresh product is
   * dropped when none of its instances is left.
   */
  async replaceDocumentDrafts(pk: string, auditId: string, documentId: string, fresh: Draft[]): Promise<{ products: number; instances: number; kept: number }> {
    const existing = await this.listDocumentDrafts(pk, auditId, documentId);
    const touched = (draft: Draft) => draft.state !== 'draft' || draft.edited_by_user;
    const keptInstances = existing.filter(({ draft }) => draft.item.type === 'INSTANCE' && touched(draft));
    const productsWithKeptInstances = new Set(keptInstances.map(({ ref }) => ref.productId));
    const kept = existing.filter(({ draft }) => touched(draft) || (draft.item.type === 'PRODUCT' && productsWithKeptInstances.has(draft.draft_id)));
    const keptIds = new Set(kept.map(({ draft }) => draft.draft_id));
    const coveredPositions = new Set(keptInstances.flatMap(({ draft }) => draft.sources.map((source) => source.position_id)));

    const freshInstances = fresh.filter((draft) => draft.item.type === 'INSTANCE' && !draft.sources.some((source) => coveredPositions.has(source.position_id)));
    const freshParents = new Set(freshInstances.map((draft) => draft.item.parent_id));
    const freshProducts = fresh.filter((draft) => draft.item.type === 'PRODUCT' && freshParents.has(draft.draft_id));

    await this.batch(existing.filter(({ draft }) => !keptIds.has(draft.draft_id)).map(({ ref }) => ({ DeleteRequest: { Key: { pk, sk: draftSk(ref) } } })));
    await this.putDrafts(pk, documentId, [...freshProducts, ...freshInstances]);
    return { products: freshProducts.length, instances: freshInstances.length, kept: kept.length };
  }

  // ------------------------------------------------------------ catalogue drafts

  /** `kind` is the record type on every item of the table, so a draft's own kind is stored as `draft_kind`. */
  private static catalogItem(pk: string, draft: CatalogDraft): Item {
    const { kind, ...rest } = draft;
    return { pk, sk: catalogSk(draft.draft_id), ...rest, kind: 'catalog_draft', ...(kind ? { draft_kind: kind } : {}) };
  }

  private static catalogDraft<T extends { kind?: CatalogDraft['kind'] }>(item: Item): T {
    const { draft_kind: kind, ...rest } = PipelineStore.strip<Item>(item);
    return { ...rest, ...(kind ? { kind } : {}) } as T;
  }

  /** Add new drafts. An id that exists already is overwritten: ids are the caller's, made with `newCatalogDraftId`. */
  async putCatalogDrafts(pk: string, drafts: CatalogDraft[]): Promise<void> {
    await this.batch(drafts.map((draft) => ({ PutRequest: { Item: PipelineStore.catalogItem(pk, draft) } })));
  }

  /**
   * Drafts of the organisation, newest first, optionally of one state. Only the fields a list
   * shows are read, so a draft with many EPD rows costs no more than a small one.
   */
  async listCatalogDrafts(pk: string, state?: CatalogDraftState): Promise<CatalogDraftSummary[]> {
    const items: Item[] = [];
    let cursor: Item | undefined;
    do {
      const page = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
          ProjectionExpression: 'schema_version, draft_id, draft_kind, #state, version, confidence, sources, edited_by_user, #commit, created_at, updated_at, product.#name, product.classification',
          ExpressionAttributeNames: { '#state': 'state', '#commit': 'commit', '#name': 'name' },
          ExpressionAttributeValues: { ':pk': pk, ':prefix': 'PDRAFT#', ...(state ? { ':state': state } : {}) },
          ...(state ? { FilterExpression: '#state = :state' } : {}),
          ScanIndexForward: false,
          ExclusiveStartKey: cursor,
        }),
      );
      items.push(...(page.Items ?? []));
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return items.map((item) => ({ ...PipelineStore.catalogDraft<CatalogDraftSummary>(item), product: (item.product as CatalogDraftSummary['product'] | undefined) ?? {} }));
  }

  async getCatalogDraft(pk: string, draftId: string): Promise<CatalogDraft | undefined> {
    const item = await this.get(pk, catalogSk(draftId));
    return item ? PipelineStore.catalogDraft<CatalogDraft>(item) : undefined;
  }

  /**
   * Write a changed draft. `draft.version` must already be one higher than the version that was
   * read; the write fails with StoreConflictError when someone else wrote in between. A commit
   * locks a draft the same way (state `committing`), so it cannot be sent to Concore twice.
   */
  async saveCatalogDraft(pk: string, draft: CatalogDraft): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: PipelineStore.catalogItem(pk, draft),
          ConditionExpression: '#version = :expected',
          ExpressionAttributeNames: { '#version': 'version' },
          ExpressionAttributeValues: { ':expected': draft.version - 1 },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) throw new StoreConflictError();
      throw error;
    }
  }

  async deleteCatalogDraft(pk: string, draftId: string): Promise<void> {
    await this.batch([{ DeleteRequest: { Key: { pk, sk: catalogSk(draftId) } } }]);
  }

  // ------------------------------------------------------------ synced catalogue

  /** Every entry of the organisation's copy. One query; about 1 MB (some hundred entries) per round trip. */
  async listCatalogEntries(pk: string): Promise<CatalogEntry[]> {
    return (await this.queryAll(pk, 'P#')).map((item) => PipelineStore.strip<CatalogEntry>(item));
  }

  async getCatalogSync(pk: string): Promise<CatalogSync | undefined> {
    const item = await this.get(pk, 'SYNC');
    return item ? PipelineStore.strip<CatalogSync>(item) : undefined;
  }

  async putCatalogSync(pk: string, sync: CatalogSync): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: 'SYNC', kind: 'catalog_sync', ...sync } }));
  }

  /** Write the entries of `fresh` that are new or changed; nothing is removed. Returns how many were written. */
  async writeCatalogEntries(pk: string, fresh: CatalogEntry[]): Promise<number> {
    const { write } = catalogDiff(await this.listCatalogEntries(pk), fresh);
    await this.batch(write.map((entry) => ({ PutRequest: { Item: { pk, sk: `P#${entry.product_id}`, kind: 'catalog_entry', ...entry } } })));
    return write.length;
  }

  /** Remove every entry whose product is not in `keep`: what Concore no longer has after a complete sync. */
  async removeCatalogEntriesExcept(pk: string, keep: Set<string>): Promise<{ removed: number; count: number }> {
    const existing = await this.listCatalogEntries(pk);
    const gone = existing.filter((entry) => !keep.has(entry.product_id));
    await this.batch(gone.map((entry) => ({ DeleteRequest: { Key: { pk, sk: `P#${entry.product_id}` } } })));
    return { removed: gone.length, count: existing.length - gone.length };
  }

  /** The products one page of a running sync returned, kept until the sync ends. */
  async putCatalogSeen(pk: string, page: number, productIds: string[]): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: `SEEN#${String(page).padStart(4, '0')}`, kind: 'catalog_seen', product_ids: productIds } }));
  }

  /** Every product the running sync has seen so far. */
  async listCatalogSeen(pk: string): Promise<string[]> {
    return (await this.queryAll(pk, 'SEEN#')).flatMap((item) => (item.product_ids as string[] | undefined) ?? []);
  }

  async clearCatalogSeen(pk: string): Promise<void> {
    const items = await this.queryAll(pk, 'SEEN#');
    await this.batch(items.map((item) => ({ DeleteRequest: { Key: { pk, sk: item.sk } } })));
  }

  // ------------------------------------------------------------ take-back systems and wanted records

  async listTakebackSystems(pk: string): Promise<TakebackSystem[]> {
    return (await this.queryAll(pk, 'TAKEBACK#')).map((item) => PipelineStore.strip<TakebackSystem>(item));
  }

  async listWantedRecords(pk: string): Promise<WantedRecord[]> {
    return (await this.queryAll(pk, 'WANTED#')).map((item) => PipelineStore.strip<WantedRecord>(item));
  }

  async getTakebackSystem(pk: string, id: string): Promise<TakebackSystem | undefined> {
    const item = await this.get(pk, `TAKEBACK#${id}`);
    return item ? PipelineStore.strip<TakebackSystem>(item) : undefined;
  }

  async getWantedRecord(pk: string, id: string): Promise<WantedRecord | undefined> {
    const item = await this.get(pk, `WANTED#${id}`);
    return item ? PipelineStore.strip<WantedRecord>(item) : undefined;
  }

  /** Write one take-back system over what is stored under its id. */
  async putTakebackSystem(pk: string, system: TakebackSystem): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: `TAKEBACK#${system.id}`, kind: 'takeback_system', ...system } }));
  }

  /** Write one wanted record over what is stored under its id. */
  async putWantedRecord(pk: string, record: WantedRecord): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: `WANTED#${record.id}`, kind: 'wanted_record', ...record } }));
  }

  /** Remove take-back systems or wanted records by id. An id that is not there is skipped. */
  async deleteResources(pk: string, kind: 'takeback' | 'wanted', ids: string[]): Promise<void> {
    const prefix = kind === 'takeback' ? 'TAKEBACK#' : 'WANTED#';
    await this.batch([...new Set(ids)].map((id) => ({ DeleteRequest: { Key: { pk, sk: `${prefix}${id}` } } })));
  }

  /** The organisation's scoring settings as stored (unchecked: `normalizeScoringSettings` reads them), or undefined. */
  async getScoringSettings(pk: string): Promise<{ settings: unknown; updated_at: string } | undefined> {
    const item = await this.get(pk, 'SCORING');
    return item ? { settings: item.settings, updated_at: String(item.updated_at ?? '') } : undefined;
  }

  async putScoringSettings(pk: string, settings: ScoringSettings, updatedAt: string): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.table, Item: { pk, sk: 'SCORING', kind: 'scoring_settings', settings, updated_at: updatedAt } }));
  }

  /** Back to the defaults. */
  async deleteScoringSettings(pk: string): Promise<void> {
    await this.client.send(new DeleteCommand({ TableName: this.table, Key: { pk, sk: 'SCORING' } }));
  }

  /** Replace everything in the partition with these records: what is not among them is removed. */
  async replaceResources(pk: string, takeback: TakebackSystem[], wanted: WantedRecord[]): Promise<void> {
    const puts = [
      ...takeback.map((system) => ({ pk, sk: `TAKEBACK#${system.id}`, kind: 'takeback_system', ...system })),
      ...wanted.map((record) => ({ pk, sk: `WANTED#${record.id}`, kind: 'wanted_record', ...record })),
    ];
    const kept = new Set(puts.map((item) => item.sk));
    const existing = [...(await this.queryAll(pk, 'TAKEBACK#')), ...(await this.queryAll(pk, 'WANTED#'))];
    await this.batch([
      ...existing.filter((item) => !kept.has(String(item.sk))).map((item) => ({ DeleteRequest: { Key: { pk, sk: item.sk } } })),
      ...puts.map((Item) => ({ PutRequest: { Item } })),
    ]);
  }
}
