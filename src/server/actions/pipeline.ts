'use server';

import { createHash, randomUUID } from 'node:crypto';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { MAX_PROXIED_UPLOAD_BYTES } from '@/lib/pipeline';
import { CONCORE_UNITS, type Draft, EXTRACT_CONTRACT_VERSION, type ExtractJob, type JobProperty, validateDraft } from '@/pipeline/contracts';
import { type AuditPropertySet, answerableProperties, applyPropertyEdits, commitBlockers, syncCoreProperties, withReview } from '@/pipeline/drafts';
import { ingestResult, resultKey } from '@/pipeline/ingest';
import { buildManualPrompt, MANUAL_DEADLINE_MS, parseManualAnswer } from '@/pipeline/manual';
import { queueFor } from '@/pipeline/routing';
import { type DocumentRecord, type DraftRef, type JobRecord, newRunId, StoreConflictError, type StoredDraft } from '@/pipeline/store';
import { actionFailure } from '@/server/action-failure';
import { attachFile, createItems, detachFile, getDataForDownload, listFiles, readConcoreConfig, unwrap, uploadFiles } from '@/server/concore';
import { buildingPartition, getPipeline, isAwsError } from '@/server/pipeline/config';
import { getAuditPropertySet } from '@/server/queries/buildings';

/**
 * Writes for the document pipeline: upload a document to a building (Concore), start a run
 * (DynamoDB + SQS), edit, discard and commit drafts (DynamoDB, then Concore).
 */

/** What a document may weigh. Independent of what an extractor can read (it fails on its own limit). */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** How long an extractor has before the framework treats the job as failed. */
const JOB_DEADLINE_MS = 15 * 60 * 1000;

const Id = z.string().trim().min(1).max(128).regex(/^[\w-]+$/);
const Ref = z.object({ auditId: Id, documentId: Id, productId: Id, instanceId: Id.optional() });

function failure(action: string, error: unknown): ActionResult<never> {
  if (error instanceof StoreConflictError) return { ok: false, code: 'transition_not_allowed' };
  if (isAwsError(error)) {
    console.error(`[action ${action}]`, error);
    return { ok: false, code: 'storage_unavailable' };
  }
  return actionFailure(action, error);
}

function organisationId(): string {
  const config = readConcoreConfig();
  const id = config.ok ? config.config.organisationId : undefined;
  if (!id) throw new Error('CONCORE_ORGANISATION_ID is not set');
  return id;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------- documents

export type UploadField = 'file';

export async function uploadDocumentAction(_previous: ActionResult<{ id: string }> | null, formData: FormData): Promise<ActionResult<{ id: string }>> {
  const buildingId = Id.safeParse(formData.get('buildingId'));
  const file = formData.get('file');
  if (!buildingId.success) return { ok: false, code: 'invalid_input' };
  if (!(file instanceof File) || file.size === 0) return { ok: false, code: 'invalid_input', fieldErrors: { file: ['required'] } };
  if (file.size > MAX_PROXIED_UPLOAD_BYTES) return { ok: false, code: 'invalid_input', fieldErrors: { file: ['fileTooLarge'] } };

  try {
    const contentType = file.type || 'application/octet-stream';
    const [slot] = await unwrap(
      'uploadFiles',
      uploadFiles({ path: { organisation_id: organisationId() }, body: { files: [{ file_name: file.name, content_type: contentType, category: 'document' }] } }),
    );
    if (!slot) throw new Error('Concore returned no upload slot');

    // Concore hands out a presigned S3 POST: its fields first, the file last.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const form = new FormData();
    for (const [name, value] of Object.entries(slot.fields)) form.append(name, value);
    form.append('file', new Blob([bytes], { type: contentType }), file.name);
    const stored = await fetch(slot.url, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
    if (!stored.ok) throw new Error(`The file store answered ${stored.status}`);

    await unwrap('attachFile', attachFile({ path: { building_id: buildingId.data, file_id: slot.file_id } }));

    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId.data);
    await store.putDocument(pk, {
      document_id: slot.file_id,
      name: file.name,
      media_type: contentType,
      size_bytes: bytes.byteLength,
      sha256: sha256(bytes),
      uploaded_at: new Date().toISOString(),
    });
    revalidatePath(`/buildings/${buildingId.data}/documents`);
    return { ok: true, data: { id: slot.file_id } };
  } catch (error) {
    return failure('uploadDocument', error);
  }
}

const UploadStart = z.object({
  buildingId: Id,
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200),
  sizeBytes: z.number().int().positive(),
});

/**
 * Step 1 of a direct upload: ask Concore for a presigned S3 POST. The browser then sends the file
 * straight to S3, so it never passes through this server (a hosted function accepts only a few
 * MB). Whether the file can be analysed is not asked here: any document is kept and viewable.
 */
export async function startUploadAction(
  input: z.input<typeof UploadStart>,
): Promise<ActionResult<{ fileId: string; url: string; fields: Record<string, string> }>> {
  const parsed = UploadStart.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { fileName, contentType, sizeBytes } = parsed.data;
  if (sizeBytes > MAX_UPLOAD_BYTES) return { ok: false, code: 'invalid_input', fieldErrors: { file: ['fileTooLarge'] } };
  try {
    const [slot] = await unwrap(
      'uploadFiles',
      uploadFiles({ path: { organisation_id: organisationId() }, body: { files: [{ file_name: fileName, content_type: contentType || 'application/octet-stream', category: 'document' }] } }),
    );
    if (!slot) throw new Error('Concore returned no upload slot');
    return { ok: true, data: { fileId: slot.file_id, url: slot.url, fields: slot.fields } };
  } catch (error) {
    return failure('startUpload', error);
  }
}

const UploadFinish = z.object({
  buildingId: Id,
  fileId: Id,
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/**
 * Step 2: the file is in S3, so attach it to the building and remember it here. Safe to call again
 * if the answer got lost: attaching and the record are both idempotent.
 */
export async function finishUploadAction(input: z.input<typeof UploadFinish>): Promise<ActionResult<{ id: string }>> {
  const parsed = UploadFinish.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, fileId, fileName, contentType, sizeBytes, sha256: digest } = parsed.data;
  try {
    await unwrap('attachFile', attachFile({ path: { building_id: buildingId, file_id: fileId } }));
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    await store.putDocument(pk, {
      document_id: fileId,
      name: fileName,
      media_type: contentType || 'application/octet-stream',
      size_bytes: sizeBytes,
      sha256: digest,
      uploaded_at: new Date().toISOString(),
    });
    revalidatePath(`/buildings/${buildingId}/documents`);
    return { ok: true, data: { id: fileId } };
  } catch (error) {
    return failure('finishUpload', error);
  }
}

// ---------------------------------------------------------------- runs

const StartRun = z.object({ buildingId: Id, auditId: Id, documentIds: z.array(Id).min(1).max(50) });

function jobProperties(propertySet: AuditPropertySet): JobProperty[] {
  return propertySet.properties.map((property) => ({
    slug: property.slug,
    label: property.label,
    type:
      property.type === 'select' || property.type === 'multiselect'
        ? 'option'
        : property.type === 'number_range'
          ? 'number'
          : property.type === 'date'
            ? 'text'
            : property.type,
    ...(property.choices ? { options: property.choices.map((choice) => choice.value) } : {}),
  }));
}

/** Start "extract these documents for this audit": one run, one job and one queue message per document. */
export async function startRunAction(input: z.input<typeof StartRun>): Promise<ActionResult<{ runId: string }>> {
  const parsed = StartRun.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, auditId } = parsed.data;
  const documentIds = [...new Set(parsed.data.documentIds)];

  try {
    const { store, sqs, queueUrl, pdfQueueUrl, bucket } = getPipeline();
    const { pk, scope } = await buildingPartition(buildingId);
    const organisation = organisationId();
    const [files, audit, known, locale] = await Promise.all([
      unwrap('listFiles', listFiles({ path: { building_id: buildingId } })),
      getAuditPropertySet(auditId),
      store.listDocuments(pk),
      getLocale(),
    ]);
    const fileById = new Map(files.documents.map((file) => [file.file_id, file]));
    if (documentIds.some((id) => !fileById.has(id))) return { ok: false, code: 'not_found' };
    const knownById = new Map(known.map((document) => [document.document_id, document]));

    const now = new Date();
    const runId = newRunId(now, randomUUID());
    const deadline = new Date(now.getTime() + JOB_DEADLINE_MS).toISOString();
    const jobs: JobRecord[] = [];
    const messages: ExtractJob[] = [];

    for (const documentId of documentIds) {
      const file = fileById.get(documentId)!;
      const download = await unwrap('getDataForDownload', getDataForDownload({ path: { organisation_id: organisation, file_id: documentId } }));
      let document: DocumentRecord | undefined = knownById.get(documentId);
      if (!document) {
        // A file that reached the building another way: learn its size and hash once.
        const response = await fetch(download.url, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) throw new Error(`Download answered ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        document = { document_id: documentId, name: file.file_name, media_type: file.content_type, size_bytes: bytes.byteLength, sha256: sha256(bytes), uploaded_at: file.created };
        await store.putDocument(pk, document);
      }
      const jobId = `${runId}.${documentId}`;
      jobs.push({
        run_id: runId,
        document_id: documentId,
        document_name: file.file_name,
        job_id: jobId,
        audit_id: auditId,
        status: 'queued',
        attempt: 1,
        deadline,
        queued_at: now.toISOString(),
        updated_at: now.toISOString(),
      });
      messages.push({
        contract_version: EXTRACT_CONTRACT_VERSION,
        job_id: jobId,
        attempt: 1,
        document: { id: documentId, name: file.file_name, media_type: document.media_type, size_bytes: document.size_bytes, sha256: document.sha256, location: { kind: 'url', url: download.url } },
        context: {
          language: locale === 'en' ? 'en' : 'de',
          building: { id: buildingId },
          audit: { id: auditId, name: audit.name },
          property_set: { id: audit.propertySet.id, name: audit.propertySet.name, properties: jobProperties(audit.propertySet) },
        },
        resume_token: null,
        result_location: { kind: 's3', bucket, key: resultKey({ scope, buildingId, runId, documentId, attempt: 1 }) },
        deadline,
      });
    }

    // Records first: a result that arrives before its job exists would be ignored.
    await store.createRun(pk, { run_id: runId, building_id: buildingId, audit_id: auditId, audit_name: audit.name, started_at: now.toISOString(), document_ids: documentIds, property_set: audit.propertySet }, jobs);
    for (const message of messages) {
      await sqs.send(new SendMessageCommand({ QueueUrl: queueFor(message.document, { queueUrl, pdfQueueUrl }), MessageBody: JSON.stringify(message) }));
    }
    revalidatePath(`/buildings/${buildingId}`, 'layout');
    return { ok: true, data: { runId } };
  } catch (error) {
    return failure('startRun', error);
  }
}

// ---------------------------------------------------------------- manual runs

const PrepareManualRun = StartRun;

/**
 * The manual extractor, step 1: open a run whose jobs wait for a person, and return the prompt
 * (instructions, answer format, one download link per document) to take to their own AI
 * environment. Nothing is queued. The links are Concore's presigned URLs, so they expire; copy
 * the prompt again for fresh ones.
 */
export async function prepareManualRunAction(input: z.input<typeof PrepareManualRun>): Promise<ActionResult<{ runId: string; prompt: string }>> {
  const parsed = PrepareManualRun.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, auditId } = parsed.data;
  const documentIds = [...new Set(parsed.data.documentIds)];

  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const organisation = organisationId();
    const [files, audit, locale] = await Promise.all([unwrap('listFiles', listFiles({ path: { building_id: buildingId } })), getAuditPropertySet(auditId), getLocale()]);
    const fileById = new Map(files.documents.map((file) => [file.file_id, file]));
    if (documentIds.some((id) => !fileById.has(id))) return { ok: false, code: 'not_found' };

    const now = new Date();
    const runId = newRunId(now, randomUUID());
    const deadline = new Date(now.getTime() + MANUAL_DEADLINE_MS).toISOString();
    const jobs: JobRecord[] = [];
    const links: { jobId: string; name: string; mediaType: string; url: string }[] = [];
    for (const documentId of documentIds) {
      const file = fileById.get(documentId)!;
      const download = await unwrap('getDataForDownload', getDataForDownload({ path: { organisation_id: organisation, file_id: documentId } }));
      const jobId = `${runId}.${documentId}`;
      jobs.push({
        run_id: runId,
        document_id: documentId,
        document_name: file.file_name,
        job_id: jobId,
        audit_id: auditId,
        status: 'extracting',
        attempt: 1,
        deadline,
        queued_at: now.toISOString(),
        updated_at: now.toISOString(),
      });
      links.push({ jobId, name: file.file_name, mediaType: file.content_type, url: download.url });
    }
    await store.createRun(pk, { run_id: runId, building_id: buildingId, audit_id: auditId, audit_name: audit.name, started_at: now.toISOString(), document_ids: documentIds, property_set: audit.propertySet }, jobs);

    const prompt = buildManualPrompt({ language: locale === 'en' ? 'en' : 'de', auditName: audit.name, properties: answerableProperties(audit.propertySet), jobs: links });
    revalidatePath(`/buildings/${buildingId}`, 'layout');
    return { ok: true, data: { runId, prompt } };
  } catch (error) {
    return failure('prepareManualRun', error);
  }
}

const ImportManual = z.object({ buildingId: Id, text: z.string().max(4 * 1024 * 1024) });

export type ImportOutcome = {
  /** Results that became drafts (complete or partial). */
  imported: number;
  /** Results that were read but not usable: invalid, or the document failed. */
  failed: number;
  /** Results whose job is unknown here, expired, or replaced by a newer attempt. */
  ignored: number;
  products: number;
  instances: number;
  /** Why results were refused: the contract validator's own technical wording, a few lines at most. */
  problems: string[];
  /** The run of the first result, to open it. */
  runId: string | undefined;
};

/**
 * The manual extractor, step 2: read what the person pasted back (one answer or several, with
 * or without prose and code fences around them) and run each through the same ingest as an
 * extractor's result file. Safe to repeat: a result replaces the drafts of its document that are
 * not committed yet.
 */
export async function importManualResultAction(input: z.input<typeof ImportManual>): Promise<ActionResult<ImportOutcome>> {
  const parsed = ImportManual.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input', fieldErrors: { text: ['required'] } };
  const { buildingId, text } = parsed.data;
  const answer = parseManualAnswer(text);
  if (!answer.ok) return { ok: false, code: 'invalid_input', fieldErrors: { text: [answer.reason === 'empty' ? 'required' : 'noJson'] } };

  try {
    const { store } = getPipeline();
    const { pk, scope } = await buildingPartition(buildingId);
    const jobs = new Map((await store.listJobs(pk)).map((job) => [job.job_id, job]));
    const outcome: ImportOutcome = { imported: 0, failed: 0, ignored: 0, products: 0, instances: 0, problems: [], runId: undefined };

    for (const result of answer.results) {
      const job = jobs.get(String(result.job_id));
      if (!job) {
        outcome.ignored += 1;
        continue;
      }
      const address = { scope, buildingId, runId: job.run_id, documentId: job.document_id, attempt: job.attempt };
      const done = await ingestResult({ store, address, key: resultKey(address), body: JSON.stringify(result), now: new Date().toISOString(), newId: randomUUID });
      outcome.runId ??= job.run_id;
      if (done.status === 'ignored') outcome.ignored += 1;
      else if (done.status === 'extracted' || done.status === 'partial') {
        outcome.imported += 1;
        outcome.products += done.products;
        outcome.instances += done.instances;
      } else {
        outcome.failed += 1;
        const stored = await store.getJob(pk, job.run_id, job.document_id);
        outcome.problems.push(...(stored?.warnings ?? []).slice(0, 3).map((problem) => `${job.document_name}: ${problem}`));
      }
    }
    outcome.problems = outcome.problems.slice(0, 8);
    revalidatePath(`/buildings/${buildingId}`, 'layout');
    return { ok: true, data: outcome };
  } catch (error) {
    return failure('importManualResult', error);
  }
}

// ---------------------------------------------------------------- drafts

const EditDraft = z.object({
  buildingId: Id,
  ref: Ref,
  version: z.number().int().positive(),
  name: z.string().trim().min(1, 'required').max(500, 'tooLong'),
  description: z.string().trim().max(5000, 'tooLong'),
  amount: z.number().min(0, 'invalidNumber').nullable(),
  unit: z.enum(CONCORE_UNITS),
  /** The draft's editable properties by slug; `null` clears one. Checked against the run's property set. */
  properties: z
    .record(
      z.string().min(1).max(200),
      z.union([
        z.string().max(5000),
        z.boolean(),
        z.array(z.string().max(500)).max(500),
        z.object({ value: z.number(), unit: z.string().max(50).nullish() }),
        z.null(),
      ]),
    )
    .optional(),
});

export type DraftField = 'name' | 'description' | 'amount' | 'unit';

async function propertySetOf(pk: string, draft: Draft): Promise<AuditPropertySet> {
  const runId = draft.sources[0]?.run_id;
  const run = runId ? await getPipeline().store.getRun(pk, runId) : undefined;
  return run?.property_set ?? { id: 'none', name: '', properties: [] };
}

function draftsPath(buildingId: string) {
  return `/buildings/${buildingId}/drafts`;
}

export async function updateDraftAction(input: z.input<typeof EditDraft>): Promise<ActionResult<{ version: number }>> {
  const parsed = EditDraft.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { buildingId, ref, version, name, description, amount, unit, properties } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const stored = await store.getDraft(pk, ref);
    if (!stored) return { ok: false, code: 'not_found' };
    if (stored.draft.state !== 'draft' || stored.draft.version !== version) return { ok: false, code: 'transition_not_allowed' };

    const propertySet = await propertySetOf(pk, stored.draft);
    const withProperties = properties ? applyPropertyEdits(stored.draft, properties, propertySet) : { ok: true as const, draft: stored.draft };
    if (!withProperties.ok) {
      return { ok: false, code: 'invalid_input', fieldErrors: Object.fromEntries(withProperties.invalid.map((slug) => [`property:${slug}`, ['invalidValue']])) };
    }
    const { description: _description, amount: _amount, ...item } = withProperties.draft.item;
    const edited: Draft = {
      ...withProperties.draft,
      item: syncCoreProperties({ ...item, name, unit, ...(description ? { description } : {}), ...(amount !== null ? { amount } : {}) }, propertySet),
      edited_by_user: true,
      version: version + 1,
      updated_at: new Date().toISOString(),
    };
    // The form only offers Concore's units, so an edited draft has a mapped unit.
    const reviewed = withReview(edited, propertySet, false);
    const validation = validateDraft(reviewed);
    if (!validation.ok) {
      console.error('[action updateDraft] the edited draft is not valid', validation.problems);
      return { ok: false, code: 'invalid_input' };
    }
    await store.saveDraft(pk, ref.documentId, reviewed);
    revalidatePath(draftsPath(buildingId));
    return { ok: true, data: { version: reviewed.version } };
  } catch (error) {
    return failure('updateDraft', error);
  }
}

const SetState = z.object({ buildingId: Id, ref: Ref, to: z.enum(['discarded', 'draft']) });

/** Discard a product with its instances, or restore them. Committed drafts are left alone. */
export async function setDraftStateAction(input: z.input<typeof SetState>): Promise<ActionResult<{ changed: number }>> {
  const parsed = SetState.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, ref, to } = parsed.data;
  const from = to === 'discarded' ? 'draft' : 'discarded';
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const product = { auditId: ref.auditId, documentId: ref.documentId, productId: ref.productId };
    const targets = ref.instanceId
      ? [await store.getDraft(pk, ref)]
      : [await store.getDraft(pk, product), ...(await store.listInstanceDrafts(pk, product))];
    const now = new Date().toISOString();
    let changed = 0;
    for (const stored of targets) {
      if (!stored || stored.draft.state !== from) continue;
      await store.saveDraft(pk, ref.documentId, { ...stored.draft, state: to, version: stored.draft.version + 1, updated_at: now });
      changed += 1;
    }
    revalidatePath(draftsPath(buildingId));
    return { ok: true, data: { changed } };
  } catch (error) {
    return failure('setDraftState', error);
  }
}

const DeleteDraft = z.object({ buildingId: Id, ref: Ref });

/**
 * After an instance is gone, its product's amount (the sum of its instances) and sources follow the
 * remaining instances. An amount a person set by hand (not the sum before) stays, and a product in
 * Concore is not touched. The last instance going leaves the product for the person to delete.
 */
async function shrinkProduct(store: ReturnType<typeof getPipeline>['store'], pk: string, product: StoredDraft, before: StoredDraft[]): Promise<void> {
  if (product.draft.state !== 'draft') return;
  const remaining = await store.listInstanceDrafts(pk, product.ref);
  if (remaining.length === 0) return;
  const sum = (drafts: StoredDraft[]) => drafts.reduce((total, stored) => total + (stored.draft.item.amount ?? 0), 0);
  const wasSum = Math.abs((product.draft.item.amount ?? 0) - sum(before)) < 1e-9;
  const amount = wasSum ? sum(remaining) : product.draft.item.amount;
  const positions = new Set(remaining.flatMap((stored) => stored.draft.sources.map((source) => source.position_id)));
  const sources = product.draft.sources.filter((source) => positions.has(source.position_id));
  if (amount === product.draft.item.amount && sources.length === product.draft.sources.length) return;
  await store.saveDraft(pk, product.ref.documentId, { ...product.draft, version: product.draft.version + 1, sources, item: { ...product.draft.item, amount } });
}

/**
 * Delete a draft for good (discarding only sets it aside). A product goes with its instances.
 * Refused once Concore holds an item for it: from then on the item is managed in Concore.
 */
export async function deleteDraftAction(input: z.input<typeof DeleteDraft>): Promise<ActionResult<{ deleted: number }>> {
  const parsed = DeleteDraft.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, ref } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const product = { auditId: ref.auditId, documentId: ref.documentId, productId: ref.productId };
    const targets = ref.instanceId ? [await store.getDraft(pk, ref)] : [await store.getDraft(pk, product), ...(await store.listInstanceDrafts(pk, product))];
    if (!targets[0]) return { ok: false, code: 'not_found' };
    if (targets.some((stored) => stored && (stored.draft.state === 'committed' || stored.draft.state === 'committing'))) {
      return { ok: false, code: 'transition_not_allowed' };
    }
    // Read before the delete: whether the product's amount was the sum of its instances.
    const [parent, siblings] = ref.instanceId ? await Promise.all([store.getDraft(pk, product), store.listInstanceDrafts(pk, product)]) : [undefined, []];
    const deleted = await store.deleteDraft(pk, ref);
    if (parent) await shrinkProduct(store, pk, parent, siblings);
    revalidatePath(draftsPath(buildingId));
    return { ok: true, data: { deleted } };
  } catch (error) {
    return failure('deleteDraft', error);
  }
}

const Annotate = z.object({
  buildingId: Id,
  documentId: Id,
  description: z.string().trim().max(2000, 'tooLong'),
  notes: z.string().trim().max(20000, 'tooLong'),
});

export type AnnotateField = 'description' | 'notes';

/**
 * Save a person's description and notes for a document. They live in our own table next to the
 * document record (Concore's file entry has no such fields); the last save wins.
 */
export async function annotateDocumentAction(input: z.input<typeof Annotate>): Promise<ActionResult<{ saved: true }>> {
  const parsed = Annotate.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { buildingId, documentId, description, notes } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    let record = await store.getDocument(pk, documentId);
    if (!record) {
      // A file attached to the building outside this app has no record yet: make one from Concore's.
      const files = await unwrap('listFiles', listFiles({ path: { building_id: buildingId } }));
      const file = files.documents.find((candidate) => candidate.file_id === documentId);
      if (!file) return { ok: false, code: 'not_found' };
      record = { document_id: file.file_id, name: file.file_name, media_type: file.content_type, size_bytes: 0, sha256: '', uploaded_at: file.created };
    }
    // Empty text clears the field: the client drops undefined values.
    await store.putDocument(pk, { ...record, description: description || undefined, notes: notes || undefined, annotated_at: new Date().toISOString() });
    revalidatePath(`/buildings/${buildingId}/documents`);
    return { ok: true, data: { saved: true } };
  } catch (error) {
    return failure('annotateDocument', error);
  }
}

const DeleteDocument = z.object({ buildingId: Id, documentId: Id });

/**
 * Delete a document: its analysis results, drafts and runs here, then detach the file from the
 * building in Concore (the upload itself stays in Concore). Items already committed to Concore
 * are not touched. Refused while an analysis of the document is still running.
 */
export async function deleteDocumentAction(input: z.input<typeof DeleteDocument>): Promise<ActionResult<{ drafts: number }>> {
  const parsed = DeleteDocument.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, documentId } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const now = new Date().toISOString();
    const jobs = (await store.listJobs(pk)).filter((job) => job.document_id === documentId);
    if (jobs.some((job) => (job.status === 'queued' || job.status === 'extracting') && now <= job.deadline)) {
      return { ok: false, code: 'transition_not_allowed' };
    }
    // Our records first: if detaching fails the document is still listed and can be deleted again.
    const removed = await store.deleteDocument(pk, documentId);
    await unwrap('detachFile', detachFile({ path: { building_id: buildingId, file_id: documentId } }));
    revalidatePath(`/buildings/${buildingId}/documents`);
    revalidatePath(draftsPath(buildingId));
    revalidatePath(`/buildings/${buildingId}/runs`);
    return { ok: true, data: { drafts: removed.drafts } };
  } catch (error) {
    return failure('deleteDocument', error);
  }
}

const Commit = z.object({ buildingId: Id, ref: Ref });

export type CommitOutcome = { committed: number; failed: number };

/**
 * Commit one product with its instances to Concore. The product goes first and the instances
 * follow with the id Concore returned for it, so this works whether or not Concore keeps the
 * ids we send. Each draft is locked (`committing`) before anything is sent, so a second click
 * cannot create the items twice.
 */
export async function commitProductAction(input: z.input<typeof Commit>): Promise<ActionResult<CommitOutcome>> {
  const parsed = Commit.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId, ref } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const productRef: DraftRef = { auditId: ref.auditId, documentId: ref.documentId, productId: ref.productId };
    const product = await store.getDraft(pk, productRef);
    if (!product) return { ok: false, code: 'not_found' };
    if (product.draft.state !== 'draft') return { ok: false, code: 'transition_not_allowed' };
    const instances = (await store.listInstanceDrafts(pk, productRef)).filter(({ draft }) => draft.state === 'draft');
    const all = [product, ...instances];
    if (all.some(({ draft }) => commitBlockers(draft).length > 0 || !validateDraft(draft).ok)) return { ok: false, code: 'rejected' };

    // Lock. A conflict here means someone else is editing or committing: nothing has been sent.
    const locked: StoredDraft[] = [];
    try {
      for (const stored of all) {
        const draft: Draft = { ...stored.draft, state: 'committing', version: stored.draft.version + 1 };
        await store.saveDraft(pk, ref.documentId, draft);
        locked.push({ ref: stored.ref, draft });
      }
    } catch (error) {
      await release(pk, ref.documentId, locked, undefined);
      throw error;
    }

    const finish = async (stored: StoredDraft, concoreId: string | undefined) => {
      const now = new Date().toISOString();
      const { error_code: _error, ...commit } = stored.draft.commit;
      const draft: Draft = concoreId
        ? { ...stored.draft, state: 'committed', version: stored.draft.version + 1, updated_at: now, commit: { concore_item_id: concoreId, committed_at: now } }
        : { ...stored.draft, state: 'draft', version: stored.draft.version + 1, updated_at: now, commit: { ...commit, error_code: 'rejected' } };
      await store.saveDraft(pk, ref.documentId, draft);
    };

    const [lockedProduct, ...lockedInstances] = locked;
    let productId: string | undefined;
    try {
      const created = await unwrap('createItems', createItems({ body: { items: [lockedProduct.draft.item] } }));
      const row = created.results[0];
      productId = row?.success ? (row.item?.id ?? row.id ?? undefined) : undefined;
      if (!productId) console.error('[action commitProduct] Concore refused the product', row?.error);
    } catch (error) {
      await release(pk, ref.documentId, locked, 'unavailable');
      throw error;
    }
    if (!productId) {
      await release(pk, ref.documentId, locked, 'rejected');
      revalidatePath(draftsPath(buildingId));
      return { ok: true, data: { committed: 0, failed: locked.length } };
    }
    await finish(lockedProduct, productId);

    let committed = 1;
    if (lockedInstances.length > 0) {
      try {
        const created = await unwrap(
          'createItems',
          createItems({ body: { items: lockedInstances.map(({ draft }) => ({ ...draft.item, parent_id: productId })) } }),
        );
        for (const [index, stored] of lockedInstances.entries()) {
          const row = created.results.find((result) => result.index === index);
          const id = row?.success ? (row.item?.id ?? row.id ?? undefined) : undefined;
          if (!id) console.error('[action commitProduct] Concore refused an instance', row?.error);
          await finish(stored, id);
          if (id) committed += 1;
        }
      } catch (error) {
        await release(pk, ref.documentId, lockedInstances, 'unavailable');
        throw error;
      }
    }
    revalidatePath(draftsPath(buildingId));
    return { ok: true, data: { committed, failed: locked.length - committed } };
  } catch (error) {
    return failure('commitProduct', error);
  }
}

/** Put locked drafts back to `draft`, with the failure code of the attempt if there was one. */
async function release(pk: string, documentId: string, locked: StoredDraft[], errorCode: string | undefined): Promise<void> {
  const { store } = getPipeline();
  const now = new Date().toISOString();
  for (const stored of locked) {
    try {
      await store.saveDraft(pk, documentId, {
        ...stored.draft,
        state: 'draft',
        version: stored.draft.version + 1,
        updated_at: now,
        commit: errorCode ? { ...stored.draft.commit, error_code: errorCode } : stored.draft.commit,
      });
    } catch (error) {
      console.error('[action commitProduct] could not release a draft', stored.draft.draft_id, error);
    }
  }
}

// ---------------------------------------------------------------- runs

const RunIds = z.object({ buildingId: Id, runIds: z.array(Id).min(1).max(100) });

/**
 * Delete analysis runs with their jobs and the drafts only they produced; what is in Concore stays.
 * A run still waiting for a result may go too (a manual run waits a week): a result that arrives
 * later finds no job and is ignored.
 */
export async function deleteRunsAction(input: z.input<typeof RunIds>): Promise<ActionResult<{ runs: number; drafts: number }>> {
  const parsed = RunIds.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    let runs = 0;
    let drafts = 0;
    // One after the other: runs may share products' instances.
    for (const runId of new Set(parsed.data.runIds)) {
      if (!(await store.getRun(pk, runId))) continue;
      const removed = await store.deleteRun(pk, runId);
      runs += 1;
      drafts += removed.drafts;
    }
    revalidatePath(`/buildings/${buildingId}`, 'layout');
    return { ok: true, data: { runs, drafts } };
  } catch (error) {
    return failure('deleteRuns', error);
  }
}

/** One draft as the export writes it: plain values, choices by their label, numbers as numbers. */
export type RunExportRow = {
  runStartedAt: string;
  auditName: string;
  documentName: string;
  type: 'PRODUCT' | 'INSTANCE';
  /** For an instance: its product's name. */
  productName: string;
  name: string;
  description: string;
  amount: number | null;
  unit: string;
  state: Draft['state'];
  reviewReasons: Draft['review_reasons'];
  values: Record<string, string | number | boolean | { value: number; unit: string | null }>;
};

export type RunExport = { properties: { slug: string; label: string }[]; rows: RunExportRow[] };

/**
 * The drafts of some runs for a CSV: one row per product and per instance, products first with
 * their instances below. Columns for properties are the union of the runs' property sets. The
 * texts (headers, states) are the client's: this returns data only.
 */
export async function exportRunsAction(input: z.input<typeof RunIds>): Promise<ActionResult<RunExport>> {
  const parsed = RunIds.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { buildingId } = parsed.data;
  const runIds = [...new Set(parsed.data.runIds)];
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const [runs, jobs, stored] = await Promise.all([
      Promise.all(runIds.map((runId) => store.getRun(pk, runId))),
      Promise.all(runIds.map((runId) => store.listJobs(pk, runId))),
      store.listRunDrafts(pk, runIds),
    ]);
    const runById = new Map(runs.filter((run) => run !== undefined).map((run) => [run.run_id, run]));
    const documentNames = new Map(jobs.flat().map((job) => [job.document_id, job.document_name]));

    const properties = new Map<string, { label: string; choices: Map<string, string> }>();
    for (const run of runById.values()) {
      // The item's own fields (name, amount …) have columns of their own.
      for (const property of answerableProperties(run.property_set)) {
        if (!properties.has(property.slug)) properties.set(property.slug, { label: property.label, choices: new Map((property.choices ?? []).map((choice) => [choice.value, choice.label])) });
      }
    }
    const named = (slug: string, value: string) => properties.get(slug)?.choices.get(value) ?? value;

    const products = stored.filter((entry) => entry.draft.item.type === 'PRODUCT');
    const productNames = new Map(products.map((entry) => [entry.draft.draft_id, entry.draft.item.name]));
    const toRow = (entry: StoredDraft): RunExportRow => {
      const { draft } = entry;
      const run = runById.get(draft.sources.find((source) => runById.has(source.run_id))?.run_id ?? '');
      const values: RunExportRow['values'] = {};
      for (const [slug, value] of Object.entries(draft.item.properties)) {
        if (!properties.has(slug)) continue;
        values[slug] = Array.isArray(value)
          ? value.map((item) => named(slug, item)).join('; ')
          : typeof value === 'string'
            ? named(slug, value)
            : typeof value === 'object'
              ? { value: value.value, unit: value.unit ?? null }
              : value;
      }
      return {
        runStartedAt: run?.started_at ?? '',
        auditName: run?.audit_name ?? '',
        documentName: documentNames.get(entry.ref.documentId) ?? entry.ref.documentId,
        type: draft.item.type,
        productName: draft.item.type === 'INSTANCE' ? (productNames.get(draft.item.parent_id ?? '') ?? '') : draft.item.name,
        name: draft.item.name,
        description: draft.item.description ?? '',
        amount: draft.item.amount ?? null,
        unit: draft.item.unit,
        state: draft.state,
        reviewReasons: draft.review_reasons,
        values,
      };
    };
    const rows = products
      .sort((a, b) => a.ref.documentId.localeCompare(b.ref.documentId) || a.draft.item.name.localeCompare(b.draft.item.name))
      .flatMap((product) => [
        toRow(product),
        ...stored
          .filter((entry) => entry.draft.item.type === 'INSTANCE' && entry.ref.productId === product.ref.productId)
          .sort((a, b) => a.draft.item.name.localeCompare(b.draft.item.name))
          .map(toRow),
      ]);
    return { ok: true, data: { properties: [...properties].map(([slug, { label }]) => ({ slug, label })), rows } };
  } catch (error) {
    return failure('exportRuns', error);
  }
}
