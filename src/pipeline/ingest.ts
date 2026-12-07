/**
 * The framework's side of the extract contract: take a result file, validate it, record the
 * outcome on the job and turn the positions into drafts. An extractor never does any of this.
 */
import { type ExtractResult, validateExtractResult } from './contracts';
import { buildDrafts } from './drafts';
import { buildingKey, type JobRecord, type PipelineStore, StoreConflictError } from './store';

export interface ResultAddress {
  scope: string;
  buildingId: string;
  runId: string;
  documentId: string;
  attempt: number;
}

/** `results/<scope>/<building>/<run>/<document>/attempt-<n>.json` */
export function resultKey(address: ResultAddress): string {
  return `results/${encodeURIComponent(address.scope)}/${address.buildingId}/${address.runId}/${address.documentId}/attempt-${address.attempt}.json`;
}

export function parseResultKey(key: string): ResultAddress | null {
  const match = /^results\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/attempt-(\d+)\.json$/.exec(key);
  if (!match) return null;
  return { scope: decodeURIComponent(match[1]), buildingId: match[2], runId: match[3], documentId: match[4], attempt: Number(match[5]) };
}

export type IngestOutcome =
  | { status: JobRecord['status']; products: number; instances: number }
  | { status: 'ignored'; reason: string };

export async function ingestResult(input: {
  store: PipelineStore;
  address: ResultAddress;
  key: string;
  body: string;
  now: string;
  newId: () => string;
}): Promise<IngestOutcome> {
  const { store, address, now } = input;
  const pk = buildingKey(address.scope, address.buildingId);
  const [run, job] = await Promise.all([store.getRun(pk, address.runId), store.getJob(pk, address.runId, address.documentId)]);
  if (!run || !job) return { status: 'ignored', reason: 'no run or job for this result' };
  if (address.attempt < job.attempt) return { status: 'ignored', reason: 'result of an older attempt' };
  // Rule 5 of the contract: a result written after the deadline is ignored.
  if (now > job.deadline) return { status: 'ignored', reason: 'the deadline had passed' };

  const base = { run_id: job.run_id, document_id: job.document_id, attempt: address.attempt, updated_at: now, result_key: input.key };
  const finish = async (changes: Partial<JobRecord> & Pick<JobRecord, 'status'>, counts = { products: 0, instances: 0 }): Promise<IngestOutcome> => {
    try {
      await store.finishJob(pk, { ...base, ...changes, ...counts });
    } catch (error) {
      if (error instanceof StoreConflictError) return { status: 'ignored', reason: 'a newer attempt exists' };
      throw error;
    }
    return { status: changes.status, ...counts };
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body);
  } catch {
    return finish({ status: 'failed', failure_code: 'invalid_result', warnings: ['The result file is not JSON.'] });
  }
  const validation = validateExtractResult(parsed);
  if (!validation.ok) return finish({ status: 'failed', failure_code: 'invalid_result', warnings: validation.problems });
  const result: ExtractResult = validation.value;
  if (result.job_id !== job.job_id) {
    return finish({ status: 'failed', failure_code: 'invalid_result', warnings: [`The result names job ${result.job_id}.`] });
  }

  const common = { extractor: result.extractor, units: result.units, resume_token: result.resume_token ?? null, warnings: result.warnings ?? [] };
  if (result.outcome === 'failed') {
    return finish({ status: 'failed', failure_code: result.failure?.code ?? 'internal', ...common });
  }

  const drafts = buildDrafts({
    result,
    auditId: run.audit_id,
    documentId: address.documentId,
    runId: address.runId,
    propertySet: run.property_set,
    now,
    newId: input.newId,
  });
  const written = await store.replaceDocumentDrafts(pk, run.audit_id, address.documentId, drafts);
  return finish({ status: result.outcome === 'complete' ? 'extracted' : 'partial', ...common }, { products: written.products, instances: written.instances });
}
