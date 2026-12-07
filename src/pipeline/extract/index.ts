/**
 * The reference extractor: an implementation of contracts/extract that ships with the prototype
 * so the framework can be run end to end. It is meant to be replaced.
 *
 * - .xlsx / .csv: read as tables, no model (`spreadsheet.ts`).
 * - PDF and images: need a model. The provider slots (Claude, Gemini) exist, but no model
 *   extractor is built yet, so such a document fails with `unsupported_format`.
 */
import { EXTRACT_CONTRACT_VERSION, type ExtractFailureCode, type ExtractJob, type ExtractResult } from '../contracts';
import { extractSheets, parseCsv, readXlsx, type Sheet } from './spreadsheet';

export const REFERENCE_EXTRACTOR = { name: 'reference', version: '0.1.0' };

/** The reference extractor's own limit; the contract leaves limits to the extractor. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export type ModelProvider = 'claude' | 'gemini';

export interface ExtractorConfig {
  /** Which model reads PDFs and images, once a model extractor exists. */
  modelProvider?: ModelProvider;
  anthropicApiKey?: string;
  geminiApiKey?: string;
}

type Kind = 'xlsx' | 'csv' | 'model' | 'unknown';

function kindOf(job: ExtractJob): Kind {
  const name = job.document.name.toLowerCase();
  const type = job.document.media_type.toLowerCase();
  if (name.endsWith('.xlsx') || type.includes('spreadsheetml')) return 'xlsx';
  if (name.endsWith('.csv') || type === 'text/csv') return 'csv';
  if (name.endsWith('.pdf') || type === 'application/pdf' || type.startsWith('image/')) return 'model';
  return 'unknown';
}

export async function runReferenceExtractor(job: ExtractJob, bytes: Uint8Array, config: ExtractorConfig, clock: () => string = () => new Date().toISOString()): Promise<ExtractResult> {
  const started_at = clock();
  const base = { contract_version: EXTRACT_CONTRACT_VERSION, job_id: job.job_id, extractor: REFERENCE_EXTRACTOR, resume_token: null, started_at };
  const failed = (code: ExtractFailureCode, message: string, retryable = false): ExtractResult => ({
    ...base,
    outcome: 'failed',
    units: { total: 0, failed: 0 },
    positions: [],
    failure: { code, retryable, message },
    warnings: [],
    finished_at: clock(),
  });

  if (!job.contract_version.startsWith('1.')) return failed('unsupported_contract', `Contract ${job.contract_version} is not supported.`);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) return failed('too_large', `${bytes.byteLength} bytes is over the limit of ${MAX_DOCUMENT_BYTES}.`);
  if (bytes.byteLength === 0) return failed('unreadable', 'The file is empty.');

  const kind = kindOf(job);
  if (kind === 'unknown') return failed('unsupported_format', `No extractor for ${job.document.media_type} (${job.document.name}).`);
  if (kind === 'model') {
    const provider = config.modelProvider ?? 'claude';
    const key = provider === 'claude' ? config.anthropicApiKey : config.geminiApiKey;
    return failed(
      'unsupported_format',
      key ? `The ${provider} extractor for PDFs and images is not built yet.` : `PDFs and images need a model; no ${provider} API key is configured.`,
    );
  }

  let sheets: Sheet[];
  try {
    sheets = kind === 'csv' ? [{ name: 'CSV', rows: parseCsv(new TextDecoder('utf-8').decode(bytes)) }] : await readXlsx(bytes);
  } catch (error) {
    return failed('unreadable', error instanceof Error ? error.message : 'The file could not be read.');
  }

  const { positions, warnings, failedSheets } = extractSheets(sheets);
  if (positions.length === 0) return failed('unreadable', warnings[0] ?? 'No rows with an item name were found.');
  return {
    ...base,
    outcome: failedSheets > 0 ? 'partial' : 'complete',
    units: { total: sheets.length, failed: failedSheets },
    positions,
    warnings,
    usage: { model_calls: 0 },
    finished_at: clock(),
  };
}
