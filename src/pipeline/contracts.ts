/**
 * The pipeline's contracts as TypeScript types, plus validators built from the JSON Schemas in
 * `contracts/`. The schemas are the source of truth; change them, their examples and these types
 * together.
 *
 * `src/pipeline/` is shared by the Next.js server and the Lambda functions in `lambdas/`. It
 * imports nothing from Next.js or `src/server/`, and reads no environment variables.
 */
import Ajv2020 from 'ajv/dist/2020';
import type { ErrorObject, ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import draftSchema from '../../contracts/draft/draft.schema.json';
import jobSchema from '../../contracts/extract/job.schema.json';
import resultSchema from '../../contracts/extract/result.schema.json';

export const EXTRACT_CONTRACT_VERSION = '1.0';
export const DRAFT_SCHEMA_VERSION = '1.1';

// ---------------------------------------------------------------- extract contract

export type FileLocation = { kind: 's3'; bucket: string; key: string } | { kind: 'url'; url: string };

export type PropertyType = 'text' | 'number' | 'boolean' | 'option';

export interface JobProperty {
  slug: string;
  label: string;
  type: PropertyType;
  unit?: string | null;
  options?: string[];
}

export interface ExtractJob {
  contract_version: string;
  job_id: string;
  attempt: number;
  document: { id: string; name: string; media_type: string; size_bytes: number; sha256: string; location: FileLocation };
  context?: {
    language?: 'de' | 'en';
    building?: { id: string; name?: string };
    audit?: { id: string; name?: string };
    property_set?: { id: string; name?: string; properties: JobProperty[] };
  };
  resume_token?: string | null;
  result_location: FileLocation;
  deadline: string;
}

export type Capture = 'structured' | 'text' | 'ocr' | 'handwritten';

export interface PositionAttribute {
  key: string;
  value: string;
  numeric?: number | null;
  unit?: string | null;
}

export interface PositionSource {
  page?: number | null;
  page_end?: number | null;
  sheet?: string | null;
  row?: number | null;
  row_end?: number | null;
  ref?: string | null;
}

export interface Position {
  id: string;
  type_key?: string | null;
  name: string;
  description?: string | null;
  quantity?: number | null;
  unit?: string | null;
  attributes?: PositionAttribute[];
  include?: boolean;
  source: PositionSource;
  confidence: number;
  capture: Capture;
  note?: string | null;
  extensions?: Record<string, unknown>;
}

export type ExtractFailureCode =
  | 'unsupported_format'
  | 'unreadable'
  | 'too_large'
  | 'quota_exhausted'
  | 'unsupported_contract'
  | 'internal';

export interface ExtractResult {
  contract_version: string;
  job_id: string;
  extractor: { name: string; version: string };
  outcome: 'complete' | 'partial' | 'failed';
  units: { total: number; failed: number };
  resume_token?: string | null;
  positions: Position[];
  failure?: { code: ExtractFailureCode; retryable: boolean; message?: string };
  warnings?: string[];
  usage?: Record<string, unknown>;
  started_at?: string;
  finished_at?: string;
}

// ---------------------------------------------------------------- draft schema

export const CONCORE_UNITS = ['m', 'm²', 'm³', 'kg', 'Stück'] as const;
export type ConcoreUnit = (typeof CONCORE_UNITS)[number];

export type DraftState = 'draft' | 'committing' | 'committed' | 'discarded';
export type ReviewReason = 'low_confidence' | 'handwritten' | 'unit_unmapped' | 'property_unmapped' | 'property_conflict' | 'mandatory_missing';
/** Reasons that stop a commit until a person has fixed the draft. */
export const BLOCKING_REVIEW_REASONS: readonly ReviewReason[] = ['unit_unmapped', 'mandatory_missing'];

export type PropertyValue = string | boolean | string[] | { value: number; unit?: string | null };

/**
 * Why an attribute did not become a property value: no property of the audit has its key, its value
 * does not fit the property's type, the property holds a location of the building plan, or it is
 * the document's unit that none of Concore's units matched.
 */
export type UnmappedReason = 'no_property' | 'value_invalid' | 'no_choice' | 'location' | 'unit';

/** An attribute no property took, and why (absent on drafts of schema 1.0). */
export interface UnmappedAttribute extends PositionAttribute {
  reason?: UnmappedReason;
}

/** Where a property value came from: the attribute's key and the position that carried it. */
export interface PropertyOrigin {
  key: string;
  position_id: string;
}

/** A product property on which the positions of one product disagree; the first value was taken. */
export interface PropertyConflict {
  slug: string;
  values: { value: PropertyValue; position_ids: string[] }[];
}

export interface DraftSource extends PositionSource {
  document_id: string;
  run_id: string;
  job_id: string;
  position_id: string;
  extractor: { name: string; version: string };
  confidence: number;
  capture: Capture;
}

export interface DraftItem {
  id: string;
  audit_id: string;
  type: 'PRODUCT' | 'INSTANCE';
  parent_id: string | null;
  name: string;
  description?: string;
  notes?: string;
  amount?: number;
  unit: ConcoreUnit;
  properties: Record<string, PropertyValue>;
  location_id?: string | null;
  availability_date?: string | null;
}

export interface Draft {
  schema_version: string;
  draft_id: string;
  state: DraftState;
  needs_review: boolean;
  review_reasons: ReviewReason[];
  edited_by_user: boolean;
  version: number;
  sources: DraftSource[];
  unmapped_attributes: UnmappedAttribute[];
  /** Per property slug of `item.properties`: which attribute of which position gave the value. */
  property_origins?: Record<string, PropertyOrigin>;
  /** Product properties whose positions disagree. */
  property_conflicts?: PropertyConflict[];
  commit: { concore_item_id?: string; committed_at?: string; error_code?: string };
  item: DraftItem;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------- validators

export type Validation<T> = { ok: true; value: T } | { ok: false; problems: string[] };

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

function describe(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).slice(0, 10).map((error) => `${error.instancePath || '(root)'} ${error.message ?? 'is invalid'}`);
}

function validator<T>(schema: object): (value: unknown) => Validation<T> {
  let compiled: ValidateFunction | undefined;
  return (value) => {
    compiled ??= ajv.compile(schema);
    return compiled(value) ? { ok: true, value: value as T } : { ok: false, problems: describe(compiled.errors) };
  };
}

export const validateExtractJob = validator<ExtractJob>(jobSchema);
export const validateExtractResult = validator<ExtractResult>(resultSchema);
export const validateDraft = validator<Draft>(draftSchema);
