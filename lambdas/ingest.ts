/**
 * Ingest Lambda: runs when an extractor has written a result file. The framework's side of
 * contracts/extract: validate the result, record the outcome on the job, build the drafts.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { S3Event } from 'aws-lambda';
import { ingestResult, parseResultKey } from '../src/pipeline/ingest';
import { PipelineStore } from '../src/pipeline/store';

const s3 = new S3Client({});
const store = new PipelineStore(
  DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }),
  process.env.PIPELINE_TABLE ?? '',
);

export async function handler(event: S3Event): Promise<void> {
  for (const record of event.Records) {
    // Keys arrive URL-encoded, with "+" for a space.
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    const address = parseResultKey(key);
    if (!address) {
      console.warn('[ingest] not a result file; skipped', key);
      continue;
    }
    const object = await s3.send(new GetObjectCommand({ Bucket: record.s3.bucket.name, Key: key }));
    const body = (await object.Body?.transformToString('utf-8')) ?? '';
    const outcome = await ingestResult({ store, address, key, body, now: new Date().toISOString(), newId: randomUUID });
    console.info('[ingest]', key, JSON.stringify(outcome));
  }
}
