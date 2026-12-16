# PDF extractor (assay pdfextract)

An extractor for PDF documents: the BauZirkular project's `pdfextract` (Python) behind the extract
contract ([`contracts/extract`](../../contracts/extract/README.md)). One queue message is one
`ExtractJob`; the function writes one `ExtractResult` file. Like the reference extractor it never
touches the table, drafts or Concore.

What it does with a PDF, all inside the extractor:

1. **Triage** per page: does the page have a usable text layer, or must the model read its image?
2. **Text pages** go to the model as text plus the tables pdfplumber finds. A table that is mostly
   empty cells is dropped, because it repeats the text as a raster with no added structure
   (measured: −59 % characters, same quality).
3. **Image pages** (scans, drawings) go to the model as images.
4. Pages are sent in packages of four, each with the previous page as context. After that come
   checks: a position count against what the page shows, and a follow-up request when positions
   are missing.

## How PDFs get here

The app sends a document to this extractor's own queue when it is a PDF (`.pdf` or
`application/pdf`, [`src/pipeline/routing.ts`](../../src/pipeline/routing.ts)) **and**
`PIPELINE_PDF_QUEUE_URL` is set. Otherwise every document goes to the reference extractor, as
before. That makes it safe to merge the code before the infrastructure is deployed. Images stay
with the reference extractor.

## What is in this folder

| Path | What |
|---|---|
| `src/assay/pdfextract/` | assay's `pdfextract`, **copied unchanged**. Do not edit it here (see Sync). |
| `src/assay/core/config.py` | Stand-in for the one assay module pdfextract imports: settings from the environment. |
| `SOURCE.txt` | The commit the copy comes from. |
| `sync_pdfextract.py` | Copies pdfextract from a BauZirkular checkout. |
| `extractor/handler.py` | The Lambda: job in, download, run pdfextract, result file out. Also runs locally. |
| `extractor/result.py` | pdfextract's artefact → `ExtractResult` (the mapping below). |
| `tests/` | Mapping, refusals, deadline guard; every result checked against `result.schema.json`. |
| `Dockerfile`, `requirements.txt` | The container image (Python 3.12, arm64). |

## Sync

The extraction logic belongs to the BauZirkular repository (`gitlab.lrz.de/bauzirkular/bauzirkular`,
`src/assay/pdfextract`). Change it there, then copy it here and commit the result:

```powershell
python extractors/pdf/sync_pdfextract.py <path to a BauZirkular checkout>
```

## Mapping to the contract

| pdfextract | ExtractResult position |
|---|---|
| `shorttext`, `longtext` | `name`, `description` |
| `qty`, `qu` | `quantity`, `unit` |
| `refno`, `page` | `source.ref`, `source.page` |
| `capturemode` | `capture` |
| `attributes`, `confidence`, `note` | `attributes`, `confidence`, `note` |
| `heading`, `subheading`, `itemtype`, `matflow`, rankings, related refnos | `extensions` (stored, not interpreted) |

`include` is `false` for positions that are no material: `itemtype` alternative, contingent or
surcharge, or `matflow` disposal or neutral (labour, set-up, planning), the same rule as the manual
extractor's prompt. On the three test LVs that is about half of all positions. They stay in the
result file (S3, 180 days) with all their fields, but today the framework builds no draft from them,
and it does not copy `extensions` onto drafts. Showing them, or filtering by item type or material
flow, is a change on the framework side; it needs no new extraction while the result files exist.

`outcome` is `failed` when every model request failed, `partial` when some did, otherwise
`complete`. `units` counts model requests. `resume_token` is always `null`: a retry starts over.

## Measured

Gemini 3.5 flash-lite, three tender documents (112 positions checked by hand). Every position
found but one; quantity 100 %, unit 98.2 %, item type 89.4 %, material flow 93.8 %. Cost
**$0.44 for all three** (86 pages). The comparison with the manual extractor's prompt (whole
PDF in one request) is in the BauZirkular repository.

## Run the tests

```powershell
cd extractors/pdf
pip install -r requirements-dev.txt
python -m pytest tests -q
```

No model call, no AWS.

## Run it locally on one PDF

This **costs a model run** (a few cents per document).

```powershell
cd extractors/pdf
$env:GEMINI_API_KEY = "<key>"
python -m extractor.handler <file.pdf> result.json
```

## Deploy (needs AWS access and Docker)

A merge to `main` deploys the app only. The function, its queue and the app's permission to send
to it are infrastructure, deployed by hand:

1. The Gemini key in SSM, if it is not there yet (the reference extractor reads the same one):
   ```powershell
   aws ssm put-parameter --name "/prototypes/<name>/gemini-api-key" --type SecureString --value "<key>" --region eu-central-1
   ```
   The prefix is `names.parameterPrefix` in `infra/lib/settings.ts`.
2. Both stacks (Docker must run, CDK builds the image):
   ```powershell
   npm --prefix infra run deploy -- --all
   ```
   The pipeline stack adds the PDF queue, its dead-letter queue and the function. The hosting
   stack lets the app send to the queue and sets `PIPELINE_PDF_QUEUE_URL` (output
   `PipelinePdfQueueUrl`) for the next build.
3. Start a new build of the app (or push), so that it reads the variable.

To use Claude instead of Gemini: put the key in `<prefix>/anthropic-api-key` and set
`EXTRACT_MODEL_PROVIDER` to `claude` in `infra/lib/pipeline-stack.ts`.

## Limits and open points

- **15 minutes per document** (the job deadline and the Lambda maximum). Packages run one after
  another, so a long document can run out of time; it then ends as a crash in the dead-letter
  queue, not as a result. How many pages fit is not measured yet.
- **One delivery** (`maxReceiveCount` 1): every error the function can catch becomes a `failed`
  result. A second delivery would only follow a crash, and would pay for the model twice.
- No `resume_token`: a retry of a `partial` result extracts the whole document again.
