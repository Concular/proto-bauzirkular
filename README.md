# prototype-starter

Template for prototype frontends on the **Concular API V2 (Concore)**: Next.js 15.5 (App Router; pinned for AWS Amplify),
React 19, server functions as the only path to the API, a typed SDK generated from the live
OpenAPI spec, and **Bamboo UI** — Concular's design system — for every component and token.

## Quickstart

```bash
# 1. GitHub → "Use this template" → clone your new repo
npm install
npm run init     # project name, Concore environment, API key, organisation, API tags
npm run dev      # http://localhost:3000
```

Two ways to authenticate (`CONCORE_AUTH`):

- **`api_key`** (default): an **organisation-bound V2 API key** and the organisation id. No sign-in.
- **`auth0`**: visitors sign in with Auth0 and Concore is called with **their** token, as the
  organisation they pick in the header menu. Needs an Auth0 application (see Environment).

Use **staging** while prototyping. Without settings the app still starts and shows which are missing.

The UI ships in **English and German** (`messages/en.json`, `messages/de.json`); the language
switch is in the header menu.

The example pages (products list and detail, a demand form) use the `Marketplace` API. They
show every pattern once; replace them with your own screens.

## How it fits together

```
Browser ──▶ Client component (Bamboo UI) ──▶ server function ('use server') ──┐
                                                                              ├─▶ generated SDK ─▶ concoreFetch ─▶ Concore
Browser ──▶ page.tsx (Server Component) ──▶ query (server-only) ──────────────┘    (typed)       (API key or user token, timeouts)
```

- **Reads**: `page.tsx` calls a function in `src/server/queries/`, which calls the SDK and maps
  the result to a small view model. The page passes it to a client view that renders Bamboo.
- **Writes**: a client component calls a server function in `src/server/actions/`. It validates
  the input with zod, calls the SDK and returns `ActionResult<T>`: data, or a fixed failure code.
- **No key or token reaches the browser.** The API key is read only in
  `src/server/concore/config.ts`, Auth0 settings only in `src/server/auth/config.ts`; the key or
  the user's token is added only in `src/server/concore/fetch.ts`. Everything under `src/server/` is
  `server-only`; `npm run check` fails if a client component imports it.
- **No API proxy routes.** There is no `/api/*` route forwarding to Concore.

```
src/
├─ app/                     routes: page.tsx fetches, loading/error/not-found states
├─ components/              client views composing Bamboo components
├─ bamboo/                  Bamboo UI, vendored (read-only, replaced by bamboo:sync)
├─ lib/                     isomorphic helpers: ActionResult, number/date formatting
└─ server/
   ├─ concore/              config, fetch (auth/timeouts/logging), errors, unwrap
   │  └─ generated/         hey-api SDK (never edited by hand)
   ├─ queries/              reads for Server Components
   └─ actions/              'use server' writes
```

## The Concore SDK

`concore.config.json` lists the API **tags** the prototype uses. `npm run api:update`:

1. fetches `${CONCORE_API_BASE_URL}/api/v2/openapi.json` (public, no key needed),
2. keeps only operations with those tags plus the schemas they reference, gives them short
   names (`listPlatformProducts`, `submitDemand`…) and writes `openapi/concore.json`,
3. generates the typed SDK into `src/server/concore/generated/` with
   [`@hey-api/openapi-ts`](https://heyapi.dev).

Both outputs are committed, so builds work offline and API changes show up as diffs. The
**API drift** workflow (`.github/workflows/api-drift.yml`, weekly and on demand) regenerates
from the live spec and fails when it differs from what is committed; set the repository
variable `CONCORE_API_BASE_URL` to check against another host than staging. Use the SDK:

```ts
import { listDemands, unwrap } from '@/server/concore';

const demands = await unwrap('listDemands', listDemands({ query: { page: 1 } }));
```

`unwrap` returns the data or throws `ConcoreError` (with status and error body, for the server
log) or `ConcoreConfigError` (settings missing). An unknown tag makes `api:fetch` print all
available tags.

## Prototype database (SQLite)

Data Concore does not have (notes, drafts, settings, anything the prototype invents) goes into
the prototype's own SQLite file, through [Drizzle](https://orm.drizzle.team) in `src/server/db/`:

- `schema.ts` tables, `client.ts` the connection (`getDb()`), `scope.ts` the organisation a row
  belongs to, `config.ts` the only reader of `DATABASE_PATH` (default `./data/app.db`, gitignored).
- Same rules as Concore: reads in `src/server/queries/`, writes in server functions, every query
  filtered by `currentScope()`, view models out, a failure code (`storage_unavailable`) back.
- Reference Concore records by id; never copy Concore data into SQLite.
- Change a table → `npm run db:generate` → commit the new migration in `drizzle/`. The server
  applies pending migrations when it starts.

The example: notes on the product detail page (`src/server/queries/product-notes.ts`,
`src/server/actions/product-notes.ts`, `src/components/products/product-notes.tsx`).

On a server the file is backed up continuously to S3 by Litestream: see
[docs/deploy-linux-litestream.md](docs/deploy-linux-litestream.md).

## Bamboo UI

Bamboo lives at [Concular/bamboo-ui](https://github.com/Concular/bamboo-ui) without a package,
so it is copied into `src/bamboo/`: components, icons, generated tokens, each component's
`*.guidelines.yaml`, and its AI rules as `src/bamboo/GUIDELINES.md`. `src/bamboo/README.md`
records the Bamboo commit.

```bash
npm run bamboo:sync                     # from ../bamboo-ui (a checkout next to this repo)
BAMBOO_UI_REF=main npm run bamboo:sync  # or clone a branch/tag/SHA from GitHub
```

```tsx
import { Button, ResourceList } from '@bamboo/components';
import { IconPlus } from '@bamboo/icons';
```

Open **`/design-system`** in the running app to see the main components in every theme and
density, e.g. after a sync.

Rules (also enforced by `npm run check`): only Bamboo components and icons, only token classes
(Bamboo removes Tailwind's default colors), no `[arbitrary]` values. Modes are attributes on
`<html>` in `src/app/layout.tsx`: `data-theme` (`light`, `dark`, `*-contrast`) and
`data-density` (`comfortable`, `compact`). Don't edit `src/bamboo/`: fix Bamboo, then sync.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `CONCORE_API_BASE_URL` | yes | Concore origin, e.g. `https://concore.staging.concular.com` (no `/api/v2`) |
| `CONCORE_AUTH` | no | `api_key` (default) or `auth0` |
| `CONCORE_API_KEY` | api_key | Organisation-bound V2 API key, sent as `X-API-Key` |
| `CONCORE_ORGANISATION_ID` | api_key | Sent as `X-Organisation`. For API-key callers the key itself decides the organisation. With Auth0: the default organisation until the user picks one. |
| `CONCORE_SHOP` | no | Shop code, sent as `X-Shop` (some Marketplace endpoints need one once a shop exists) |
| `CONCORE_READ_TIMEOUT_MS` / `CONCORE_WRITE_TIMEOUT_MS` | no | Default 10 000 / 25 000 |

| `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` | auth0 | The Auth0 application. Allow `<APP_BASE_URL>/auth/callback` as callback and `<APP_BASE_URL>` as logout URL. |
| `AUTH0_SECRET` | auth0 | Encrypts the session cookie (`openssl rand -hex 32`) |
| `APP_BASE_URL` | auth0 | Where the prototype runs, e.g. `http://localhost:3000` |
| `AUTH0_AUDIENCE` | no | Concore's API audience in Auth0. Set: Concore gets the access token. Unset: the ID token (as concular-frontend). |

All are server-only. Never add `NEXT_PUBLIC_CONCORE_*` or `NEXT_PUBLIC_AUTH0_*` variables (lint fails).

## Scripts

| Script | |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run check` | lint, typecheck, server-boundary check, Bamboo UI check (CI runs this + build) |
| `npm run api:update` | `api:fetch` (spec → `openapi/concore.json`) + `api:generate` (SDK) |
| `npm run bamboo:sync` | Re-vendor Bamboo UI |
| `npm run db:generate` | Write a migration to `drizzle/` after changing `src/server/db/schema.ts` |
| `npm run db:studio` | Browse the local SQLite database (Drizzle Studio) |
| `npm run init` | First-run setup |

## Working with Claude Code

`CLAUDE.md` holds the rules; `.claude/skills/` has two recipes: **add-concore-endpoint** (wire an
API operation as a query or server function) and **build-screen** (a screen from Bamboo
components and their guidelines). `.claude/settings.json` blocks edits to vendored and generated
code and reading `.env.local`.

## Deploying

Set the environment variables above for the deployment, nothing at build time is needed: pages
read the config per request.

**Recommended: one container on a Linux server.** The `Dockerfile` builds the standalone server
with Litestream, which backs up the SQLite database to S3 (Hetzner Object Storage or AWS S3).
`compose.yaml` runs it; [docs/deploy-linux-litestream.md](docs/deploy-linux-litestream.md) covers
the bucket, the server, Litestream without Docker, restores and troubleshooting.

Serverless hosts work for prototypes that **don't use the database**: their file system is
temporary, so the SQLite file would be lost.

- **Vercel**: import the repo, add the variables, deploy. Preview deploys per branch are a good
  way to share prototypes.
- **AWS Amplify** (Concular dev account): `infra/` is a CDK app that sets it up — build on every
  push, PR previews, Concore key from SSM, password in front. Step by step, including teardown:
  [docs/deploy-aws-amplify.md](docs/deploy-aws-amplify.md) (or ask Claude: skill `deploy-amplify`).

## Examples

[examples/](examples/README.md) has write-ups of real prototypes built from this starter: what was
built, the decisions, the problems met and what to watch for. Start with
[document-analyzer-2000](examples/document-analyzer-2000/README.md) (Concore uploads, Claude
summaries, DynamoDB, Amplify with a `dev.example.com` URL).
