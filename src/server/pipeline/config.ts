import 'server-only';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { buildingKey, catalogKey, catalogProductsKey, PipelineStore, resourcesKey } from '@/pipeline/store';
import { currentScope } from '@/server/db/scope';

/**
 * The ONLY place that reads the pipeline's environment variables (the names the stack
 * `Prototype-<name>-pipeline` prints as outputs). AWS credentials come from the usual chain:
 * `AWS_PROFILE` on a developer's machine, the compute role when hosted.
 */
export class PipelineConfigError extends Error {
  constructor(missing: string[]) {
    super(`Pipeline is not configured: set ${missing.join(', ')} (see .env.example)`);
    this.name = 'PipelineConfigError';
  }
}

export interface Pipeline {
  store: PipelineStore;
  sqs: SQSClient;
  queueUrl: string;
  /** The PDF extractor's queue (extractors/pdf). Unset: PDFs go to `queueUrl` like every document. */
  pdfQueueUrl?: string;
  bucket: string;
}

let pipeline: Pipeline | undefined;

export function getPipeline(): Pipeline {
  if (pipeline) return pipeline;
  const table = (process.env.PIPELINE_TABLE ?? '').trim();
  const queueUrl = (process.env.PIPELINE_QUEUE_URL ?? '').trim();
  const bucket = (process.env.PIPELINE_BUCKET ?? '').trim();
  const pdfQueueUrl = (process.env.PIPELINE_PDF_QUEUE_URL ?? '').trim() || undefined;
  const region = (process.env.AWS_REGION ?? '').trim() || 'eu-central-1';
  const missing = [
    ['PIPELINE_TABLE', table],
    ['PIPELINE_QUEUE_URL', queueUrl],
    ['PIPELINE_BUCKET', bucket],
  ].filter(([, value]) => !value);
  if (missing.length > 0) throw new PipelineConfigError(missing.map(([name]) => name));

  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
  pipeline = { store: new PipelineStore(dynamo, table), sqs: new SQSClient({ region }), queueUrl, pdfQueueUrl, bucket };
  return pipeline;
}

/** The partition of one building for the caller's organisation, plus the scope it is built from. */
export async function buildingPartition(buildingId: string): Promise<{ pk: string; scope: string }> {
  const { scope } = await currentScope();
  return { pk: buildingKey(scope, buildingId), scope };
}

/** The partition of the caller's organisation's catalogue drafts. */
export async function catalogPartition(): Promise<{ pk: string; scope: string }> {
  const { scope } = await currentScope();
  return { pk: catalogKey(scope), scope };
}

/** The partition of the organisation's synced copy of Concore's product catalogue. */
export async function catalogProductsPartition(): Promise<{ pk: string; scope: string }> {
  const { scope } = await currentScope();
  return { pk: catalogProductsKey(scope), scope };
}

/** The partition of the organisation's take-back systems and wanted records. */
export async function resourcesPartition(): Promise<{ pk: string; scope: string }> {
  const { scope } = await currentScope();
  return { pk: resourcesKey(scope), scope };
}

/** True for an error thrown by the AWS SDK (as opposed to Concore or our own code). */
export function isAwsError(error: unknown): boolean {
  return error instanceof PipelineConfigError || (typeof error === 'object' && error !== null && '$metadata' in error);
}
