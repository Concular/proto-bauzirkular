# Example: document-analyzer-2000

A prototype built from this starter in about two days (24–25 November 2026) together with Claude
Code. It was taken from an empty repository to a live staging URL. This page records what was
built, the decisions taken and why, every problem met on the way, and what the starter could
change so the next prototype has fewer of them.

- **Repository:** [Concular/document-analyzer-2000](https://github.com/Concular/document-analyzer-2000)
- **Live (staging):** behind basic auth on a custom domain; the password is in Secrets Manager,
  see [Deploying](#deploying)
- **Talks to:** Concore **staging**, Claude (Anthropic API), DynamoDB in the dev account

## Contents

1. [The brief](#the-brief)
2. [What was built](#what-was-built)
3. [Decisions](#decisions)
4. [Deploying](#deploying)
5. [Problems and how they were solved](#problems-and-how-they-were-solved)
6. [What was verified, and what was not](#what-was-verified-and-what-was-not)
7. [Lessons for the starter](#lessons-for-the-starter)
8. [Open items](#open-items)

---

## The brief

> Create a new prototype from the starter: a new GitHub repo called `document-analyzer-2000`. The
> main flow lets users upload documents, see them, and trigger a job that analyses them. The UI
> must be very user-friendly, because the users are non-technical. Guide me through all the steps
> to deploy it to the staging environment.

Two questions were settled early:

- **What does "analyse" mean?** A summary written by Claude: the kind of document, a short
  overview and the key points. The Anthropic API key came from the team.
- **Where do the summaries live?** In DynamoDB (see [Decisions](#decisions)).

## What was built

### The flow

1. **My documents** (`/`): a list with name, status, size and upload date, a search box, a status
   filter and paging (`UrlTable`). When the list is empty, it shows an empty state with one large
   "Upload document" button.
2. **Upload** (a modal): pick a PDF, PNG, JPEG or WebP file of up to 10 MB. The modal explains in
   plain words what is allowed. Errors appear next to the field (`fileRequired`, `fileType`,
   `fileTooLarge`). After a successful upload the app opens the new document right away.
3. **Document** (`/documents/[id]`):
   - The left side shows the file itself: a PDF in the browser's viewer, an image as an image.
   - The right side shows the summary.
   - The page has one main action, "Analyse document" (later "Analyse again").
   - While Claude reads the document, the page says so in plain words with a spinner. When it
     finishes, the page shows the type, the overview, the key points and a note that the summary
     was written by AI.
   - Deleting asks for confirmation first.

The statuses are `uploaded → analyzing → done | failed`, shown with Bamboo `Chip`. An analysis still
`analyzing` after 5 minutes counts as failed, so a crashed request never leaves a spinner forever.

### Where things live

```
Browser ──► Next.js server (Amplify compute)
              ├─ Concore Upload API ── stores the file (S3 behind a presigned POST)
              ├─ Claude (claude-opus-5-5) ── reads the file, returns a JSON summary
              └─ Document store ── status + summary per document
                   ├─ local:   SQLite via Drizzle (the starter's database)
                   └─ Amplify: DynamoDB table prototype-<name>-documents
```

| Piece | Files |
|---|---|
| Vocabulary (statuses, accepted types, size limit, analysis shape) | `src/lib/documents.ts` |
| Env vars for Claude and DynamoDB (only reader) | `src/server/documents/config.ts` |
| Store: one interface, SQLite and DynamoDB implementations | `src/server/documents/store.ts` |
| Claude call, output validated with zod | `src/server/documents/analyze.ts` |
| Reads (list with in-memory paging, detail with a presigned file URL) | `src/server/queries/documents.ts` |
| Writes: upload, analyse, delete | `src/server/actions/documents.ts` |
| Screens | `src/app/page.tsx`, `src/app/documents/[id]/page.tsx`, `src/components/documents/*` |
| Hosting: DynamoDB table, compute role, Claude key from SSM, custom domain | `infra/lib/*` |

The example Marketplace slice (products, demands, listings, purchase requests, passports, hotspots)
was removed, together with its queries, actions, lib files and message namespaces. The SDK tags
became `Upload`, `User` and `Passport`.

### The Claude call

- `client.beta.messages.create` with model `claude-opus-5-5`.
- `betas: ['server-side-fallback-2026-07-01']` and `fallbacks: 'default'`, so an overloaded model
  falls back on the server instead of failing.
- `output_config: { effort: 'low', format: { type: 'json_schema', schema } }`: low effort is enough
  for a summary, and the JSON schema makes the answer parseable. The result is still validated
  with zod.
- The file is sent as a base64 `document` block (PDF) or `image` block.
- The summary is written in the UI language (`de`/`en`).
- A `refusal` or `max_tokens` stop reason becomes `analysis_failed`. A missing key becomes
  `analysis_unavailable`. The browser only ever sees those codes.
- A typical analysis took about 4 seconds.

## Decisions

| Decision | Chosen | Alternatives | Why |
|---|---|---|---|
| Where the file lives | Concore Upload API (`uploadFiles` → presigned S3 POST, `getDataForDownload`, `deleteUserFile`) | Our own S3 bucket | Concore already stores files per organisation and accepts API keys. No extra bucket, policy or CORS setup. |
| Who sends the file to S3 | The Next.js server, from the server function | The browser, straight to the presigned URL | It keeps rule 1 (Concore only on the server) and needs no S3 CORS. The trade-off: the file goes through the server, so the body limit was raised to 12 MB (`serverActions.bodySizeLimit`, `middlewareClientMaxBodySize`). |
| Where summaries and status live | DynamoDB on Amplify, SQLite locally, behind one `documentStore` interface | SQLite with Litestream; Concore | Amplify's server instances are short-lived, so a local SQLite file would vanish. DynamoDB is serverless, cheap on demand, and removed with the stack. Concore has no place for this data. |
| How the analysis runs | Synchronously inside the server function, with an "analysing" status first | A queue plus a worker, or polling | Claude answers in seconds. A queue would be a lot of infrastructure for a prototype. The 5-minute timeout covers crashed requests. |
| How AWS access is granted at runtime | An Amplify **compute role** with `grantReadWriteData` on the one table | Access keys in env vars | No long-lived keys, and least privilege. |
| How the Claude key reaches the server | An SSM SecureString `/prototypes/<name>/anthropic-api-key`, read by the build spec into `.env.production` | An Amplify env var in plain text | The same pattern as the Concore key. The key never appears in CDK, CloudFormation or the console. |
| Model and effort | `claude-opus-5-5`, effort `low`, server-side fallback | A smaller model | Best quality for mixed, messy documents. Low effort keeps latency and cost down. |
| Upload UI | Bamboo `Modal` plus a `Button` that opens a hidden native file input | A drop zone | Bamboo has no file input or drop zone. A `TODO: File upload / drop zone missing from the design system` was left in the code. |
| Progress UI | Bamboo `Spinner` with a sentence | A progress bar | Bamboo has no loader or progress bar (TODO left). |
| Friendly URL | `amplify.CfnDomain` for `document-analyzer.dev.example.com` | Only the amplifyapp.com URL | `dev.example.com` is a Route 53 zone in the dev account, so Amplify creates the DNS record and the `*.dev.example.com` certificate itself. The change was optional `domain`/`subdomain` context keys in `infra/`. |
| Base of the new repo | The `spike/amplify-next15` branch (Next 15.5 + `infra/`) | `main` (Next 16 at the time) | Amplify supports Next.js 12–15 only. That branch is now merged into `main` (#3). |

## Deploying

These are the steps that actually ran. They follow `docs/deploy-aws-amplify.md` and the
`deploy-amplify` skill.

1. **Repo.** `prototype-starter` is not a GitHub template repository, so `gh repo create
   --template` failed. Instead the Amplify branch was cloned with `--single-branch`, renamed to
   `main` and pushed to the new empty repo `Concular/document-analyzer-2000`.
2. **Local setup.** Ran `npm install` and `npm run init` (name, staging, tags `Upload,User,Passport`),
   then wrote `.env.local` with the Concore key, the organisation and `ANTHROPIC_API_KEY`.
3. **Build and test locally** against Concore staging: upload, preview, analyse and delete all
   worked.
4. **AWS secrets** in the dev account (eu-central-1), each piped in without echoing:
   - SSM SecureString `/prototypes/document-analyzer-2000/concore-api-key`
   - SSM SecureString `/prototypes/document-analyzer-2000/anthropic-api-key` (new step 4.2b in the
     guide)
   - The GitHub token in Secrets Manager, for Amplify to pull the repo
5. **Infra.** Edited `infra/cdk.context.json`, ran `npm --prefix infra run diff`, then deployed
   with `npx cdk deploy --require-approval never` from `infra/`. Never `cdk bootstrap`: the dev
   account is already bootstrapped.
6. **First build** started from the console or CLI. It failed (missing packages, see below); after
   the fix it succeeded.
7. **Custom domain.** Added the `domain`/`subdomain` context, showed the diff (only
   `AWS::Amplify::Domain` added) and deployed. Amplify verified the subdomain within minutes.

Read the basic-auth password without printing it anywhere shared:

```powershell
aws secretsmanager get-secret-value --secret-id <BasicAuth secret from the stack outputs> --query SecretString --output text --region eu-central-1
```

## Problems and how they were solved

Grouped by where they hit. Each one has the symptom, the cause, the fix, and the lesson.

### Setting up

| Symptom | Cause | Fix | Lesson |
|---|---|---|---|
| `gh repo create --template` → "not a template repository" | The starter repo is not marked as a template | Clone, rename the branch, push to a new repo | Mark `prototype-starter` as a template, or document the clone route in the README. |
| `git` → "dubious ownership" | The folder's owner differs from the current Windows user | `git config --global --add safe.directory <path>` | Windows only; worth one line in the README. |
| `git fetch` only saw one branch | The `--single-branch` clone limits the fetch refspec | `git config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'` | Mention it next to the clone route. |
| `drizzle-kit generate` hung on a rename prompt | Replacing the example table with `documents` looks like a rename, and there is no TTY under an agent | Nothing was deployed yet, so the old migration was deleted and `drizzle-kit generate --name init` re-run | When you replace the example schema, start migrations from scratch before the first deploy. |
| The preview tool started the *old* folder's dev server | `.claude/launch.json` was read from the session's first folder | Ran `npx next dev --port 3200` directly and opened the URL | Tooling quirk; start a new session in the new repo. |
| After a restart the old server still answered | The old `node` process kept port 3200 | Stopped that PID, then restarted | — |

### Concore

| Symptom | Cause | Fix | Lesson |
|---|---|---|---|
| 401 on every call, including `/api/v2/user/me` | The first API key was invalid or revoked | A new key; `/me` then returned 200 | **Probe `/me` first** whenever Concore says 401. A tiny probe that prints only status codes saved a lot of guessing. |
| Validation errors gave no field name | `unwrap` logged a shortened error body | Log the parsed body in full on the server (`35aa16d`) | The browser still gets only a code; the server log should get the whole thing. |
| **On Amplify only**: upload → Concore 422 `body.payload` missing (it worked locally) | `concoreFetch` called `fetch(request, { signal })`. On Amplify's runtime the SDK `Request`'s streamed body was dropped. | Read the body into memory and call `fetch(request.url, { method, headers, body, redirect, signal })` (`8e4da8d`) | **The starter has the same line** (`src/server/concore/fetch.ts`). Every POST/PUT with a body can break on Amplify. Port this fix upstream. |
| Bamboo `Button` has no `target` prop | — | `window.open(url, '_blank', 'noopener')` for "Open file" | Small gap in Bamboo. |

### Building and deploying

| Symptom | Cause | Fix | Lesson |
|---|---|---|---|
| Amplify build 1: `Module not found: @anthropic-ai/sdk`, `@aws-sdk/*` (the local build was fine) | `npm run init` reads `package.json` when it starts and writes it back at the end. Packages installed while it was running vanished from `package.json`; they stayed in `node_modules`, so local builds still passed. | Reinstall, commit `package.json` and the lock file (`85f9bf2`) | Fix `init` to re-read `package.json` before writing. Locally, `npm ci` before the first push catches this. |
| `npm --prefix infra run deploy -- --require-approval never` failed under PowerShell | npm's argument forwarding in PowerShell | `cd infra; npx cdk deploy --require-approval never` | Document the PowerShell form in the guide. |
| Secrets stored with `Read-Host` held the **command text**, not the token (twice) | The desktop app's Run button and the clipboard interfered with the interactive prompt | `(Get-Clipboard).Trim()` piped into the AWS CLI, then a check that prints only booleans (length, prefix) | Never trust a secret you can't see: validate its *format* without printing it. The guide should offer the clipboard variant on Windows. |
| `CfnResource#addDependency` deprecation warning | CDK API change | `domain.node.addDependency(appBranch)` | — |
| The custom URL did not resolve on the dev machine | The local DNS cache remembered the name as non-existent | It resolved on 8.8.8.8, and `curl --resolve` proved it worked; `ipconfig /flushdns` fixes the cache | Wait or flush before you conclude a new domain is broken. |

### UI

| Symptom | Cause | Fix |
|---|---|---|
| The spinner filled the whole panel | `Spinner` has no default size in a flex row | `className="size-icon-size-lg shrink-0 text-fg-brand"` |
| No upload, drop zone or progress component | Missing from Bamboo | Native hidden input + `Button`, `Spinner` + sentence; `TODO`s left for upstream |

## What was verified, and what was not

**Verified locally, against Concore staging:**

- Upload: Concore 200, then the S3 POST.
- PDF preview through the presigned URL.
- Claude analysis in about 4.2 s, in German and English.
- Delete: Concore 200, record removed.
- All test data was cleaned up afterwards.

**Verified on Amplify:**

- Without the password the app answers 401. With it, pages answer 200 with the German title and no
  "not configured" notice.
- The server can read and write DynamoDB. This was shown with a temporary item that appeared in the
  live list and was then deleted.
- The custom domain is `AVAILABLE`, the certificate is the managed `*.dev.example.com`, and the
  old amplifyapp.com URL still works.
- A person trying an upload on the live site found the Concore 422 (see above). The fix is in
  `8e4da8d`.

**Not verified by the agent:** a full live upload plus analysis in a browser, including after
`8e4da8d`. The agent does not type passwords into websites, so this was left to a person.

## Lessons for the starter

Concrete changes, roughly by value:

1. **Port the `concoreFetch` body fix** (`8e4da8d` in document-analyzer-2000). Without it, any Concore
   write with a body can fail on Amplify while working locally.
2. **Make `npm run init` re-read `package.json` before it writes**, or write only the `name` field.
   Today it can silently drop dependencies.
3. **Mark the repo as a GitHub template**, and document the clone route in the README for people
   without template access.
4. **Offer an optional "app data" table in `infra/`**: a DynamoDB table plus a compute role behind a
   context flag. SQLite is right for a single container, but on Amplify every prototype with its own
   data needs something serverless. The `documentStore` interface here (SQLite locally, DynamoDB when
   `DOCUMENTS_TABLE` is set) is a pattern worth generalising.
5. **Make the custom domain a standard option** (`domain` / `subdomain` context keys, `CfnDomain`).
   It is about 15 lines of code and gives every prototype a shareable `*.dev.example.com` URL.
6. **Make "extra SSM secrets" generic in the build spec**, for example a list of
   `{ parameter, envVar }` in the settings, instead of editing `build-spec.ts` for each new key.
7. **Ship a `/me` probe script** (`npm run concore:whoami`) that prints only status codes, the
   first thing to run on any 401.
8. **Windows notes in the Amplify guide:** use the clipboard instead of `Read-Host` to pipe secrets,
   use `npx cdk deploy` from `infra/` instead of `npm --prefix … -- <args>`, and run
   `ipconfig /flushdns` for a new domain.
9. **Bamboo gaps to raise upstream:** file input or drop zone, progress or loader, and `target` on
   `Button`.

## Open items

- **Revoke the GitHub token** used during the setup, if it was a personal one, and replace it with a
  token or GitHub App made for Amplify.
- **Use a dedicated Concore key.** The prototype currently uses a personal staff key. Create an
  organisation key for the prototype, update the SSM parameter and start a new build.
- Analyses run synchronously. For files that take Claude longer, or for many users, move them to a
  queue (SQS + Lambda) and poll the status.
- The list is paged in memory from one DynamoDB `Query` per organisation. That is fine for hundreds
  of documents, not for many thousands.
