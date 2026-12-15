# Architecture: document pipeline

**Status: proposed, for review.** Nothing in this document is deployed. The two contracts under
[`contracts/`](../contracts) exist; the rest is the plan this review is meant to approve or change.

## What the prototype does

Users upload documents for a building (door lists, bills of quantities, fire protection concepts).
The prototype extracts what the documents list, shows the result as **drafts** a person can check
and edit, and commits the accepted drafts to Concore as audit items: **products** and their
**instances**.

```
document ──► extract ──► positions ──► drafts ──► review and edit ──► Concore items
```

An analysis **run** is "extract these documents for audit X". The audit is fixed when the run
starts, because its property set defines which properties a draft can carry.

## The stack

```mermaid
flowchart TB
  browser[Browser]
  concore[Concore staging API]
  model[Model API<br/>Claude or Gemini]

  subgraph aws[AWS dev account, eu-central-1]
    app[Amplify Hosting<br/>Next.js app]
    queue[SQS queue<br/>extract jobs]
    extractor[Extractor Lambda<br/>one run per document]
    pdfqueue[SQS queue<br/>PDF jobs]
    pdfextractor[PDF extractor Lambda<br/>assay pdfextract, Python]
    ingest[Ingest Lambda<br/>result to drafts]
    table[(DynamoDB<br/>runs, jobs, drafts)]
    bucket[(S3 bucket<br/>extract results)]
    secrets[SSM and Secrets Manager<br/>keys, site password]
  end

  browser --> app
  app -->|buildings, files, audits, commit| concore
  app -->|start run| queue
  app <--> table
  app -->|PDFs| pdfqueue
  queue --> extractor
  pdfqueue --> pdfextractor
  extractor -->|download link| concore
  extractor --> model
  extractor -->|result file| bucket
  pdfextractor -->|download link| concore
  pdfextractor --> model
  pdfextractor -->|result file| bucket
  bucket --> ingest
  ingest --> table
```

| Component | Role | Exists today |
|---|---|---|
| Amplify Hosting | Runs the Next.js app: screens, server functions, all Concore calls | In `infra/`, not deployed for this prototype |
| SQS queue (+ dead-letter queue) | One message per document of a run | No |
| Extractor Lambda | Reads one document, writes one result file. Replaceable: see the extract contract | No |
| PDF queue + PDF extractor Lambda | PDFs only, when `PIPELINE_PDF_QUEUE_URL` is set: assay's pdfextract as a container image (`extractors/pdf`) | In `infra/`, not deployed |
| Ingest Lambda | Validates a result, records the outcome, turns positions into drafts | No |
| DynamoDB table | The prototype's own data: documents we know, runs, jobs, drafts | No |
| S3 bucket | Extract result files, one per attempt | No |
| SSM / Secrets Manager | Concore key, model keys, site password | Pattern exists in `infra/` |
| Concore | Buildings, building files (the documents), audits, property sets, committed items | Yes (staging) |

Two Lambdas, not one, so that the extractor can be replaced without touching the framework: it
only ever reads a job and writes a result file.

## Who owns what

| Framework (this prototype) | Extractor (replaceable, e.g. by the assay team) |
|---|---|
| Screens, runs, statuses, retries, timeouts | How a document is read: format detection, parsing, OCR, chunking |
| Storing results, turning positions into drafts | Model, provider, prompts, confidence scoring |
| Mapping attributes onto the audit's properties | Deterministic paths (e.g. GAEB) |
| Review, editing, commit to Concore | Its own retries of single calls, and its cost control |

The boundary is written down as two contracts:

- [`contracts/extract`](../contracts/extract/README.md): the job the framework hands over and the
  result an extractor returns (JSON Schema), plus the status of a document in a run.
- [`contracts/draft`](../contracts/draft/README.md): the draft. Its `item` part is exactly what
  Concore's create call takes, so a valid draft is an item Concore accepts.

## Data

Concore keeps buildings, files, audits and committed items. The prototype references them by id
and never copies them. Its own data is one DynamoDB table, on-demand billing, no secondary index
to start with. Everything of one building of one organisation shares a partition.

| Record | Sort key |
|---|---|
| Document | `DOC#<documentId>` |
| Run | `RUN#<runId>` (the id starts with its timestamp) |
| Extract job | `JOB#<runId>#<documentId>` |
| Product draft | `DRAFT#<auditId>#<documentId>#P#<productId>` |
| Instance draft | `DRAFT#<auditId>#<documentId>#I#<productId>#<instanceId>` |

- The drafts screen lists products (one query) and loads a product's instances when it is opened.
- Every draft records its sources: document, run, position, and the place in the document. A
  committed draft is kept, so each Concore item this prototype created can be traced to its document.
- Statuses change through conditional writes, so a job cannot be advanced twice and a draft cannot
  be committed twice.
- Extracting a document again replaces its untouched drafts and leaves edited, committed and
  discarded ones alone.

Sizing assumption: one document can produce around 500 products and 2,500 instances.

## Decisions taken

| Decision | Chosen | Why |
|---|---|---|
| Hosting | Amplify, no container | The starter's supported path; nothing to operate |
| Own data | DynamoDB | SQLite does not persist on Amplify |
| Extraction | Asynchronous, SQS + Lambda from the start | A run over several documents does not fit in one request |
| Audit | Chosen when a run starts | The audit's property set is the target of the extraction |
| Products and instances | Produced in one pass, both hand-editable | Extractor groups positions with a `type_key`; the framework builds both drafts |
| Commit | Product by product, as a background job | 500 products are 500 Concore calls |
| Extractor boundary | JSON contract over a queue and a result file | The assay code is Python; the prototype is TypeScript |
| Local development | Uses the dev account's table, queue and bucket | One storage implementation instead of two |
| Model keys | Slots for Claude and Gemini, empty at first | The model choice belongs to the extractor |

## Costs

Assumed usage: 200 documents a month of about 20 pages, a handful of users, about 30 deploys.

| Component | Estimate per month |
|---|---|
| Amplify Hosting (build minutes, serving) | $1.50–2 |
| Secrets Manager (two secrets) | $0.80 |
| SQS, Lambda, DynamoDB, S3, logs | under $0.50 together |
| **AWS total** | **about $3** |
| **Model, Claude Opus 5.5** ($0.38 per 20-page document) | **about $76** |

The model is the only cost that grows with use. Sonnet 5.5 would be about half, Haiku 5.5 about
$2 a month for the same volume. A document with 2,500 positions costs roughly $6 on Opus 5.5,
not $0.38, which is the argument for a cheaper tier or a deterministic parser for large, regular
lists. Gemini is not priced yet.

How far to trust this: model prices are from Anthropic's price list of November 2026; AWS prices
are list prices from memory and not checked against the calculator; tokens per page is an assumption.

## Open points

Not verified against Concore:

1. ~~That Concore keeps a client-supplied item `id`.~~ Checked on staging: Concore keeps the id
   we send, so a draft and its Concore item share one id, and an instance created with the
   product's id as `parent_id` is linked to it. Commit sends the product first and its instances
   in a second call; a product with its instances in one single call is still untested.
2. ~~Uploading a file and attaching it to a building with an API key, and how long a download link
   stays valid.~~ Checked on staging: a CSV uploads with category `document`, attaches to the
   building, and its download link is valid for one hour (a job's deadline is 15 minutes).
3. The value shape of a `number_range` property, and whether a product's amount is the sum of
   its instances.

Not decided or not built:

4. Model access for the first real extractor: Claude, or Gemini through an API key or Vertex AI.
5. Upload limits. Files pass through the Next.js server; plans and photo documentation can be large.
6. A settings page. Postponed because it depends on the assay implementation.
7. Sign-in. The prototype uses one organisation API key, so there are no users and no "started by".

## Out of scope for the first version

OCR, GAEB parsing, merging the same product across documents, an index for filtering drafts by
state, and writing the document origin into Concore's own records.
