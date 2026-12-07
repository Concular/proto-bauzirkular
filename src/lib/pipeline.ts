/**
 * The document pipeline's vocabularies for the UI: which tone a status has and which message
 * key names it. Labels are NOT here: they live in `messages/*.json` under `pipeline.*`.
 *
 * Isomorphic and pure. Types only from `@/pipeline` and `@/server` (nothing is imported at
 * runtime, so the contract validators stay out of the browser bundle).
 */
import type { ConcoreUnit, DraftState, ReviewReason } from '@/pipeline/contracts';
import type { AnalysisStatus, RunStatus } from '@/server/queries/pipeline';
import { EMPTY_VALUE, formatAmount } from './format';
import type { Locale } from './locale';
import type { Tone } from './marketplace';

// ---- Documents -----------------------------------------------------------------------

/** `pipeline.analysisStatus.<key>`: queued and extracting read the same on the documents list. */
export type AnalysisLabel = 'none' | 'analysing' | 'analysed' | 'partial' | 'failed';

const ANALYSIS: Record<AnalysisStatus, { label: AnalysisLabel; tone: Tone }> = {
  none: { label: 'none', tone: 'neutral' },
  queued: { label: 'analysing', tone: 'primary' },
  extracting: { label: 'analysing', tone: 'primary' },
  extracted: { label: 'analysed', tone: 'success' },
  partial: { label: 'partial', tone: 'warning' },
  failed: { label: 'failed', tone: 'destructive' },
};

export const analysisLabel = (status: AnalysisStatus): AnalysisLabel => ANALYSIS[status].label;
export const analysisTone = (status: AnalysisStatus): Tone => ANALYSIS[status].tone;

/** The formats the screens name; everything else shows its media type. */
export type DocumentKind = 'xlsx' | 'csv' | 'pdf';

export function documentKind(name: string, contentType: string): DocumentKind | undefined {
  const extension = name.toLowerCase().split('.').pop();
  if (extension === 'xlsx' || contentType.includes('spreadsheetml')) return 'xlsx';
  if (extension === 'csv' || contentType === 'text/csv') return 'csv';
  if (extension === 'pdf' || contentType === 'application/pdf') return 'pdf';
  return undefined;
}

/** What the reference extractor reads today: spreadsheets. */
export function isAnalysable(name: string, contentType: string): boolean {
  const kind = documentKind(name, contentType);
  return kind === 'xlsx' || kind === 'csv';
}

/** What the upload accepts, and the limit `uploadDocumentAction` enforces. */
export const UPLOAD_ACCEPT = '.xlsx,.csv,.pdf';
/** A fallback upload passes through the app's server; a hosted function takes only a few MB. */
export const MAX_PROXIED_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_RUN_DOCUMENTS = 50;

/** `1536` → `1,5 KB`; `—` when the size is not known. */
export function formatFileSize(bytes: number | undefined, locale: Locale): string {
  if (bytes === undefined) return EMPTY_VALUE;
  if (bytes < 1024) return `${formatAmount(bytes, 0, locale)} B`;
  if (bytes < 1024 * 1024) return `${formatAmount(bytes / 1024, 1, locale)} KB`;
  return `${formatAmount(bytes / (1024 * 1024), 1, locale)} MB`;
}

// ---- Runs ----------------------------------------------------------------------------

const RUN_TONE: Record<RunStatus, Tone> = { running: 'primary', done: 'success', partial: 'warning', failed: 'destructive' };
export const runTone = (status: RunStatus): Tone => RUN_TONE[status];

/** A job has the statuses of a document's analysis, minus "none". */
export const jobTone = (status: Exclude<AnalysisStatus, 'none'>): Tone => ANALYSIS[status].tone;

/** Failure codes with their own sentence under `pipeline.failure.<code>`; others read `unknown`. */
export const FAILURE_CODES = [
  'unsupported_format',
  'unreadable',
  'too_large',
  'quota_exhausted',
  'unsupported_contract',
  'internal',
  'invalid_result',
  'timeout',
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export function failureKey(code: string): FailureCode | 'unknown' {
  return (FAILURE_CODES as readonly string[]).includes(code) ? (code as FailureCode) : 'unknown';
}

// ---- Drafts --------------------------------------------------------------------------

const DRAFT_TONE: Record<DraftState, Tone> = { draft: 'neutral', committing: 'warning', committed: 'success', discarded: 'neutral' };
export const draftTone = (state: DraftState): Tone => DRAFT_TONE[state];

/** A review reason that blocks the commit is an error; the others are notices. */
export function reviewTone(reason: ReviewReason, blockers: readonly ReviewReason[]): Tone {
  return blockers.includes(reason) ? 'destructive' : 'warning';
}

/** Blockers first, so the strongest reason is the one a single chip shows. */
export function orderedReasons(reasons: readonly ReviewReason[], blockers: readonly ReviewReason[]): ReviewReason[] {
  const all = [...new Set([...blockers, ...reasons])];
  return [...all.filter((reason) => blockers.includes(reason)), ...all.filter((reason) => !blockers.includes(reason))];
}

/** Concore's units in form order. The Record makes the compiler keep it equal to `ConcoreUnit`. */
const UNIT_ORDER: Record<ConcoreUnit, number> = { Stück: 0, m: 1, 'm²': 2, 'm³': 3, kg: 4 };
export const DRAFT_UNITS = (Object.keys(UNIT_ORDER) as ConcoreUnit[]).sort((a, b) => UNIT_ORDER[a] - UNIT_ORDER[b]);

/** `?open=<documentId>:<productId>` on the drafts page. */
const OPEN = /^([\w-]{1,128}):([\w-]{1,128})$/;

export function parseOpenDraft(value: string | undefined): { documentId: string; productId: string } | undefined {
  const match = value ? OPEN.exec(value) : null;
  return match ? { documentId: match[1], productId: match[2] } : undefined;
}

export function openDraftParam(ref: { documentId: string; productId: string }): string {
  return `${ref.documentId}:${ref.productId}`;
}

/** An id as the server functions accept it (`[\w-]+`). */
export function isPipelineId(value: string | undefined): value is string {
  return !!value && /^[\w-]{1,128}$/.test(value);
}

/**
 * A free attribute key of an extractor as a label: `schalldaemmung_glaselemente` →
 * `Schalldaemmung Glaselemente`. Only separators and capitals change; the spelling stays the
 * extractor's (no umlauts are guessed: keys are free text, and `value` must not become `valü`).
 */
export function attributeLabel(key: string): string {
  const words = key.split(/[_\-\s]+/).filter(Boolean);
  return words.length === 0 ? key : words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
