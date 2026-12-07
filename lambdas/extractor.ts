/**
 * Extractor Lambda: one SQS message is one ExtractJob (contracts/extract). It downloads the
 * document, runs the reference extractor and writes one ExtractResult file. It never touches
 * DynamoDB, drafts or Concore: that is the framework's side (lambdas/ingest.ts).
 *
 * To replace the extractor, deploy another function on the same queue that keeps this contract.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, ParameterNotFound, SSMClient } from '@aws-sdk/client-ssm';
import type { SQSEvent } from 'aws-lambda';
import { EXTRACT_CONTRACT_VERSION, type ExtractJob, type ExtractResult, type FileLocation, validateExtractJob } from '../src/pipeline/contracts';
import { type ExtractorConfig, type ModelProvider, REFERENCE_EXTRACTOR, runReferenceExtractor } from '../src/pipeline/extract';

const s3 = new S3Client({});
const ssm = new SSMClient({});

/** A model key from SSM. A parameter that does not exist means "not configured", not an error. */
async function optionalSecret(name: string | undefined): Promise<string | undefined> {
  if (!name) return undefined;
  try {
    const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    return result.Parameter?.Value?.trim() || undefined;
  } catch (error) {
    if (error instanceof ParameterNotFound) return undefined;
    throw error;
  }
}

let cachedConfig: Promise<ExtractorConfig> | undefined;
function config(): Promise<ExtractorConfig> {
  cachedConfig ??= (async () => {
    const [anthropicApiKey, geminiApiKey] = await Promise.all([
      optionalSecret(process.env.ANTHROPIC_API_KEY_PARAMETER),
      optionalSecret(process.env.GEMINI_API_KEY_PARAMETER),
    ]);
    const provider = process.env.EXTRACT_MODEL_PROVIDER;
    return { modelProvider: provider === 'gemini' || provider === 'claude' ? (provider as ModelProvider) : undefined, anthropicApiKey, geminiApiKey };
  })();
  return cachedConfig;
}

async function download(location: FileLocation): Promise<Uint8Array> {
  if (location.kind === 's3') {
    const object = await s3.send(new GetObjectCommand({ Bucket: location.bucket, Key: location.key }));
    if (!object.Body) throw new Error('The object has no body');
    return object.Body.transformToByteArray();
  }
  const response = await fetch(location.url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Download answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function writeResult(job: ExtractJob, result: ExtractResult): Promise<void> {
  if (job.result_location.kind !== 's3') throw new Error('This extractor writes results to S3 only');
  await s3.send(
    new PutObjectCommand({
      Bucket: job.result_location.bucket,
      Key: job.result_location.key,
      Body: JSON.stringify(result),
      ContentType: 'application/json',
    }),
  );
}

export async function handler(event: SQSEvent): Promise<void> {
  for (const record of event.Records) {
    let body: unknown;
    try {
      body = JSON.parse(record.body);
    } catch {
      console.error('[extractor] message is not JSON; dropped', record.messageId);
      continue;
    }
    const validation = validateExtractJob(body);
    if (!validation.ok) {
      // Without a valid job there is no result location to report to.
      console.error('[extractor] invalid job; dropped', record.messageId, validation.problems);
      continue;
    }
    const job = validation.value;
    const started_at = new Date().toISOString();
    let result: ExtractResult;
    try {
      result = await runReferenceExtractor(job, await download(job.document.location), await config());
    } catch (error) {
      console.error('[extractor] job failed', job.job_id, error);
      result = {
        contract_version: EXTRACT_CONTRACT_VERSION,
        job_id: job.job_id,
        extractor: REFERENCE_EXTRACTOR,
        outcome: 'failed',
        units: { total: 0, failed: 0 },
        resume_token: null,
        positions: [],
        failure: { code: 'internal', retryable: true, message: error instanceof Error ? error.message.slice(0, 500) : 'Unknown error' },
        warnings: [],
        started_at,
        finished_at: new Date().toISOString(),
      };
    }
    // If this write fails the message returns to the queue and is retried: rule 1, safe to run twice.
    await writeResult(job, result);
    console.info('[extractor]', job.job_id, result.outcome, `${result.positions.length} positions`);
  }
}
