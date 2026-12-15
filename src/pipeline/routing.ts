/**
 * Which extractor a job goes to. Each extractor reads its own SQS queue (docs/architecture.md):
 * the reference extractor (lambdas/extractor.ts) and the PDF extractor (extractors/pdf, Python).
 * Kept apart from extract/ so the server does not pull in the spreadsheet reader for it.
 */

/** True for a document the PDF extractor reads. Images stay with the reference extractor for now. */
export function isPdfDocument(document: { name: string; media_type: string }): boolean {
  return document.name.toLowerCase().endsWith('.pdf') || document.media_type.toLowerCase() === 'application/pdf';
}

/** The queue for a job: the PDF queue for a PDF when one is configured, otherwise the default. */
export function queueFor(document: { name: string; media_type: string }, queues: { queueUrl: string; pdfQueueUrl?: string }): string {
  return queues.pdfQueueUrl && isPdfDocument(document) ? queues.pdfQueueUrl : queues.queueUrl;
}
