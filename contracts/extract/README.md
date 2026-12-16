# Extract contract

The boundary between the **framework** (this prototype) and an **extractor** (the code that reads a
document and says what is in it). Contract version: **1.0**.

The framework hands an extractor one document as an [`ExtractJob`](job.schema.json). The extractor
answers with one [`ExtractResult`](result.schema.json). Everything else on either side is free.

- `job.schema.json`, `result.schema.json`: the contract, as JSON Schema (draft 2020-12). They are
  the source of truth; this page explains them.
- `examples/`: one job and three results (complete, partial, failed) that validate against the schemas.

## Who owns what

| Framework | Extractor |
|---|---|
| Documents, runs, statuses, retries, timeouts | How a document is read: format detection, parsing, OCR, chunking |
| Storing results | Model, provider, prompts, confidence scoring |
| Turning positions into draft products and instances | Deterministic paths (e.g. GAEB) |
| Mapping attributes onto the audit's properties | Its own retries of single calls, and its cost control |
| Review, editing, commit to Concore | |

An extractor never calls Concore, never writes drafts and never sets a status. It reads the
document, writes one result file, and is done.

## Status of a document in a run

Only the framework keeps this status. The extractor's `outcome` is the only thing that ends
`extracting`.

```
queued ──► extracting ──► extracted     outcome: complete
              │
              ├──► partial               outcome: partial
              └──► failed                outcome: failed, an invalid result, or the deadline passed

partial / failed ──► queued              retry (attempt + 1, resume_token handed back)
extracted        ──► queued              extract again (replaces drafts that are not committed)
```

A run has no status of its own; it is derived from its documents.

## The job

| Field | Meaning |
|---|---|
| `job_id` | This document in this run. May be delivered more than once. |
| `attempt` | 1, then counted up on each retry. |
| `document` | The file as uploaded: id, name, media type, size, sha256, and where to read it. |
| `context` | Optional hints: UI language, building, audit, and the audit's `property_set`. |
| `resume_token` | The token of the previous partial result, unchanged, or `null`. |
| `result_location` | Where to write the result file. |
| `deadline` | After this the framework marks the job failed and ignores a late result. |

The extractor gets the **original file**. What it does before extracting (text layer, OCR, a
GAEB parser) is inside the extractor.

`context.property_set` is an offer. An extractor that uses it writes attributes whose `key` is a
property `slug`. An extractor that ignores it writes free keys. The framework maps attributes onto
the audit's properties afterwards in both cases. A property of type `option` may list its
`options`: the values the framework accepts (for the product class, catalog codes). An attribute
of such a property should give one of them; the framework also accepts a choice's label, and keeps
anything else as unmapped (`no_choice`).

## The result

| Field | Meaning |
|---|---|
| `outcome` | `complete`, `partial` or `failed`. |
| `units` | `total` and `failed`, in the extractor's own unit of work. The framework only counts them. |
| `resume_token` | Opaque to the framework. Lets a retry redo only what failed. |
| `positions` | Everything found in the document so far. |
| `failure` | Only with `outcome: failed`: a `code`, `retryable`, and a `message` for logs. |
| `extractor` | Name and version of the implementation. |
| `warnings`, `usage` | Stored and shown in the run's detail view; not interpreted. |

### A position

One thing the document lists: a line of a bill of quantities, a row of a door list.

| Field | Meaning |
|---|---|
| `id` | Stable for this document across retries and re-extractions of the same bytes. |
| `type_key` | Positions with the same key are **instances of one product**. `null`: stands alone. |
| `name`, `description` | Short and long text, as in the document. |
| `quantity`, `unit` | As in the document. The framework maps units to Concore's (`m`, `m²`, `m³`, `kg`, `Stück`). |
| `attributes` | Everything else: `key`, `value` as written, optional `numeric` and `unit`. |
| `include` | `false` for a recognised line that is no physical item (service, lump sum, cancelled). |
| `source` | Page, sheet, row or the document's own position number. |
| `confidence` | 0 to 1. |
| `capture` | `structured`, `text`, `ocr` or `handwritten`. |
| `extensions` | Extractor-specific data. Stored, never interpreted. |

How the framework uses it: positions that share a `type_key` become one draft **product** with one
draft **instance** per position; a position without a `type_key` becomes a product with a single
instance. Low `confidence` and `capture: handwritten` flag a draft for review. The thresholds are
the framework's.

## Rules for an extractor

1. **Safe to run twice.** The same `job_id` can arrive more than once. A second run may redo the
   work or return the same result, but must not fail because of the first.
2. **A result replaces the previous one.** A result after a retry contains all positions of the
   document, not only the new ones. Keep `id`s stable so the framework can match them.
3. **Valid or failed.** A result that does not validate against `result.schema.json` counts as a
   failed job with code `internal`.
4. **`partial` keeps what worked.** If some units fail, return the positions of the others with
   `outcome: partial`, not `failed`.
5. **Meet the deadline.** A result written after `deadline` is ignored.
6. **Nothing invented.** A position exists because the document lists it; values are as written.
   When unsure, lower `confidence` or leave the field `null`.
7. **Refuse an unknown major version** with failure code `unsupported_contract`.

## Rules for the framework

1. It never looks inside `resume_token`, `extensions` or `usage`.
2. It hands the document over unchanged, with the sha256 of exactly those bytes.
3. It retries only on a `partial` result, a `retryable` failure, or a user's request.
4. Extracting again never touches drafts that are already committed to Concore.

## Versions

`contract_version` is `MAJOR.MINOR`.

- **Minor** (1.0 → 1.1): new optional fields or new enum values in the job. An extractor ignores
  job fields it does not know. Results are strict (`additionalProperties: false`), so a new result
  field needs a new minor version of the schema before an extractor may send it; until then use
  `extensions`.
- **Major** (1.x → 2.0): anything that breaks a valid 1.x job or result.

Change the schemas, the examples and this page in the same commit.

## Transport

Not part of the contract. As built (`infra/lib/pipeline-stack.ts`):

- A job arrives as the body of an SQS message.
- The extractor is its own Lambda function, triggered by that queue.
- It reads the document from `document.location` and writes the result as one JSON file to
  `result_location`.
- The framework picks the result up from there and validates it.

There are two queues. PDFs go to the PDF extractor's own queue
([`extractors/pdf`](../../extractors/pdf/README.md), Python) when `PIPELINE_PDF_QUEUE_URL` is set.
Everything else, and PDFs when that variable is not set, goes to the reference extractor
(`lambdas/extractor.ts`). `src/pipeline/routing.ts` decides.

Because both sides only exchange JSON that the schemas describe, the transport can change without
touching an extractor's logic.

## The manual extractor

A person can be the extractor. "Copy for own AI" on the documents list opens a run whose jobs wait
(status `extracting`, deadline 7 days, nothing queued) and copies one prompt: the task, one download
link per document, the audit's properties, this contract's `result.schema.json` and an example.
The person pastes it into their own AI environment and brings the answer back with "Import AI
answer". The import finds every JSON object with a `job_id` in the pasted text (prose and code
fences around it are fine), fills in `extractor` (`manual`) and `contract_version` when they are
missing, and runs each through the same ingest as a result file. Code: `src/pipeline/manual.ts`.
The instructions are adapted from the assay pipeline's extraction prompt (BauZirkular repo,
`pdfextract/extract_llm.py`) and mapped onto this contract: what the framework does not interpret
(headings, item type, material flow, cost-group and material rankings) travels in `extensions`,
and lines that are no component in the building (services, formwork, demolition, as-needed and
alternative positions) come back with `include: false`. They are a copy, not an import: change
them in `src/pipeline/manual.ts`. The download links are presigned and expire; copying again
gives fresh ones.

## Checking a file against the contract

Any JSON Schema validator for draft 2020-12 works. In Python:

```bash
pip install jsonschema
```

```bash
python -m jsonschema -i contracts/extract/examples/result.partial.json contracts/extract/result.schema.json
```
