# prototype-starter — notes for AI assistants

A Next.js App Router prototype on the **Concular API V2 (Concore)**, with **Bamboo UI** as the
only UI kit. Read `README.md` for the architecture; these are the rules.

@AGENTS.md

## Hard rules

1. **Concore only on the server.** All Concore calls live in `src/server/`:
   - reads → `src/server/queries/*.ts` (start with `import 'server-only'`), called from Server Components (`page.tsx`, `layout.tsx`).
   - writes → server functions in `src/server/actions/*.ts` (start with `'use server'`), called from client components. They validate input with zod and return `ActionResult<T>` (`src/lib/action-result.ts`).
   - No `app/api/*` route that forwards to Concore. No `NEXT_PUBLIC_CONCORE_*` / `NEXT_PUBLIC_AUTH0_*` variables. Env vars are read only in `src/server/concore/config.ts` (Concore) and `src/server/auth/config.ts` (Auth0).
   - Auth: `CONCORE_AUTH=api_key` (one org key, no sign-in) or `auth0` (users sign in; `concoreFetch` sends their token and the organisation they picked). `src/middleware.ts` mounts `/auth/*` and redirects visitors without a session. The signed-in user: `getAccount()` (`src/server/queries/account.ts`) on the server, `useAccount()` in client components. Never pass tokens to the browser.
   - Client components may import from `src/server/` only types (`import type`) and server functions.
2. **Use the generated SDK.** `import { someOperation, unwrap } from '@/server/concore'`. Never hand-write `fetch` calls to Concore and never edit `src/server/concore/generated/` or `openapi/`. Missing operation → add its tag to `concore.config.json` and run `npm run api:update` (skill `add-concore-endpoint`).
3. **Map at the boundary.** Queries return small, plain view models (see `src/server/queries/products.ts`), not raw Concore schemas. Server functions return only what the UI needs and only a failure *code* — never Concore's error body.
4. **UI only from Bamboo.** Components from `@bamboo/components`, icons from `@bamboo/icons`. Before using a component, read its `src/bamboo/components/<name>/<name>.guidelines.yaml` (`rules`, `relations`, `platform`). Full rules: `src/bamboo/GUIDELINES.md` — where it says `src/components/…`, `src/styles/…` or `src/icons/…`, the path here is `src/bamboo/components/…` etc.
   - Tokens only: no hex/rgb colors, no Tailwind default colors (Bamboo removes them), no `[arbitrary]` values. Spacing/typography via token classes (`p-layout-margin`, `gap-gap-stack`, `typo-heading-section`, `text-fg-subtle`…).
   - Missing component or icon → leave `TODO: <Component> missing from the design system` and say so; don't build a lookalike or pull in another UI/icon library.
   - **Exception for this prototype:** Bamboo is a reference here, not a hard requirement. Where it lacks something the screen needs, build a small component in `src/components/app/` from Bamboo's tokens and the nearest Bamboo component's look (see `textarea.tsx`), say in its doc comment why, and mark the lines `check:ui` objects to with `// check-ui-ignore` and a reason. Don't fork or edit `src/bamboo/` for it.
   - Never edit `src/bamboo/`: it is replaced by `npm run bamboo:sync`. Fixes go upstream to Concular/bamboo-ui.
5. **Page = server fetch + client view.** Bamboo props take icons and callbacks, which Server Components can't pass. So `page.tsx` fetches and passes plain data to a `'use client'` view in `src/components/<feature>/` that composes Bamboo. Keep URL state (`?q=`, `?page=`) in `searchParams`.
6. **Formatting** of numbers and dates goes through `src/lib/format.ts`, passing the UI locale (`useLocale()` / `await getLocale()`): `de` → de-DE (Bamboo DV-NUM-01), `en` → en-GB.
7. **Two languages, no literals.** Every user-facing string lives in `messages/de.json` and `messages/en.json` (same keys; `en.json` types the keys) and is read with next-intl: `useTranslations()` in client components, `await getTranslations()` in Server Components and `generateMetadata`. The locale is a cookie, not part of the URL (`src/i18n/request.ts`). Server functions never return sentences: a failure is an `ActionFailureCode` (`actionFailure.<code>`), field errors are keys under `validation.*`; translate both with `useActionMessages()` (`src/components/app/use-action-messages.ts`).
8. **App shell and page header.** Every page renders inside `AppShell` (`src/components/app/app-shell.tsx`): Bamboo `Navigation` with the pages, and the account menu (language, organisation, sign out). A new page gets a Navigation item there. Pages start with `AppHeader` (Bamboo `HeaderDesktop`, navigation open) for the title and page actions.
9. **Lists.** A server-paged list is `UrlTable` (`src/components/app/url-table.tsx`): Bamboo `Table` with `?q=`, `?status=`, `?page=` in the URL; the page reads them with `src/lib/search-params.ts` and returns a `Page<T>` (`src/lib/paging.ts`). Table texts come from `useTableTexts()`. Bamboo's number/date cells format de-DE only, so pass numbers and dates as text columns formatted with `src/lib/format.ts`.
10. **Own data in SQLite.** Data Concore doesn't hold goes into the prototype's SQLite database via Drizzle in `src/server/db/` (`schema.ts`, `getDb()` in `client.ts`, `currentScope()` in `scope.ts`). Same boundary as Concore: reads in `src/server/queries/`, writes in server functions, every query filtered by `currentScope().scope`, view models out, failures as `storage_unavailable`. Reference Concore records by id, never copy them. After changing `schema.ts` run `npm run db:generate` and keep the migration in `drizzle/`. `DATABASE_PATH` is read only in `src/server/db/config.ts`. Deploying: `docs/deploy-linux-litestream.md`.
    - **One deliberate copy of Concore data:** the synced product catalogue (`src/pipeline/catalog.ts`, partition `<scope>#PRODUCTS`), so that extractors and matching can search products without calling Concore. Each entry carries its overall scores as of the last sync (`scores`: GWP of 1 reference unit, Concular CPX, BBSR RP/ZP, DGNB ZI per aspect); `searchCatalog` filters and sorts on them. It is a slim, read-only copy that `syncCatalogStepAction` (`src/server/actions/catalog.ts`) replaces, one page of products per call, driven by the catalogue page; never edit it, never treat it as the truth, and add no second copy of anything else.
    - **Sample data to match against:** take-back systems and wanted records ("Gesuche") in partition `<scope>#RESOURCES` (`src/pipeline/takeback.ts`, `wanted.ts`, records in `sample-data.ts`). Invented, not Concore's: `loadSampleResourcesAction` (`src/server/actions/resources.ts`) replaces the samples, edits and deletions included; records added by hand (`createTakebackAction` / `createWantedAction`, ids `own-…`) stay. Their shape is loose on purpose: a typed core for search and matching, `attributes` for the rest. Both name product classes by the catalog code audit drafts carry in `produktklasse` (`AB.03.04`; a parent code covers the classes below it).
    - **The document pipeline does not use SQLite.** Its runs, jobs and drafts live in DynamoDB (`src/pipeline/store.ts`, reached through `getPipeline()` in `src/server/pipeline/config.ts`, the only reader of `PIPELINE_*`). Same boundary: reads in `src/server/queries/`, writes in server functions, every key built from `currentScope().scope`, failures as `storage_unavailable`.
11. **Marketplace vocabularies** (statuses, transitions, tones, units) live in `src/lib/marketplace.ts`; labels in `messages/*.json` under `marketplace.*`; show a status with Bamboo `Chip` and `chipStatus(tone)`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3000 |
| `npm run check` | lint + typecheck + server-boundary check + UI (token/icon) check — run before you say you're done |
| `npm run build` | Production build |
| `npm run api:update` | Fetch the Concore spec (tags in `concore.config.json`) and regenerate the SDK |
| `npm run bamboo:sync` | Re-vendor Bamboo UI from `../bamboo-ui` or `BAMBOO_UI_REF=<ref>` |
| `npm run db:generate` | Write a Drizzle migration to `drizzle/` after a schema change |
| `npm run test:pipeline` | Tests of the pipeline core (no AWS, no Concore) |
| `npm run db:studio` | Browse the local SQLite database |
| `npm --prefix infra run diff` / `deploy` / `destroy` | AWS Amplify hosting (CDK, dev account) — follow `docs/deploy-aws-amplify.md` / skill `deploy-amplify` |

## Where things are

- `src/app/` routes. The example slice — products list/detail, demand form, and the Marketplace screens (demands with a status change, purchase requests, listings) — shows every pattern; replace it with the prototype's own screens.
- `src/app/design-system/` renders the main Bamboo components in every theme and density — a quick visual reference and a smoke test after `bamboo:sync`.
- `src/components/` prototype-specific compositions of Bamboo components.
- `src/server/concore/` SDK wiring: `config.ts` (env), `fetch.ts` (auth headers, timeouts, logging), `runtime-config.ts`, `errors.ts`, `failure.ts` (`failureCodeFor`), `paginate.ts` (`collectAllPaged`), `index.ts` (`unwrap`, re-exports).
- `src/server/auth/` Auth0 (config, client, session/token). `src/middleware.ts` runs it before each request.
- `src/server/db/` the prototype's SQLite database (Drizzle); migrations in `drizzle/`. `Dockerfile`, `docker/`, `compose.yaml`: one container with Litestream backup to S3.
- `src/lib/` isomorphic helpers: `format.ts`, `locale.ts`, `validators.ts`, `search-params.ts`, `paging.ts`, `ids.ts`, `units.ts`, `table-filters.ts`, `marketplace.ts`.
- `messages/` dictionaries; `src/i18n/request.ts` picks the locale.
- `infra/` CDK app for Amplify Hosting (own package.json; excluded from the app's lint/typecheck). Guide: `docs/deploy-aws-amplify.md`.
- `src/app/catalog/` the synced product catalogue (`/catalog`): search over the copy, and the button that syncs it. Reads in `src/server/queries/catalog.ts`. `/catalog/<productId>` shows one product's scores live from Concore (`src/server/queries/catalog-product.ts`): GWP per reference unit and module, Concular CPX, DGNB ZI, BBSR ZI.
- `src/app/catalog-drafts/` catalogue drafts (`/catalog-drafts`): the list, a new draft from pasted JSON, and one draft with its check against Concore and its commit. Views in `src/components/catalog-drafts/`.
- `src/app/takeback/`, `src/app/wanted/` the sample take-back systems and wanted records (`/takeback`, `/wanted`): search, edit one in the Panel (`?open=<id>`) or add one (`?open=new`), delete the selected ones (Bulk action bar), and the button that loads the samples. Reads in `src/server/queries/resources.ts`, writes in `src/server/actions/resources.ts`, views in `src/components/resources/`. `/wanted` is not `/demands` (Concore's marketplace demands).
- `src/pipeline/matching.ts`, `draft-matching.ts`, `scoring.ts` what an agent or a screen uses to match and score, in two steps. Matching ("Zuordnung"): `searchTakeback` / `searchWanted` (text, class, material, `near`), `matchTakeback` / `matchWanted` (an `Offer` against the records, each match with its reasons), and `matchOffer` (the draft's own product class `produktklasse`, the reference product by class, else by name, else chosen by hand, and the takers by class). Scoring only values what matching found: `scoreOffer` (vetoes, routes in EUR, environment potential of the reference). `src/server/queries/draft-scores.ts` matches and scores product drafts on every read; the drafts list, the panel ("Zuordnung" above "Bewertung") and the building dashboard show the result.
- `docs/architecture.md` the document pipeline this prototype builds: stack, ownership, data, decisions, costs, open points.
- `docs/porting-plan.md` what came over from concular-frontend and what is still open.
- `src/server/queries/`, `src/server/actions/` reads and writes.
- `src/pipeline/` the document pipeline's core, shared by the Next.js server and the Lambda functions: contract types and validators, positions-to-drafts mapping, the DynamoDB store, result ingest, and the reference extractor (`extract/`). It imports nothing from Next.js or `src/server/` and reads no environment variables. Test it with `npm run test:pipeline`.
- `lambdas/` the two functions of the pipeline stack: `extractor.ts` (a queue message in, a result file out) and `ingest.ts` (a result file in, job status and drafts out). `infra/lib/pipeline-stack.ts` deploys them with the table, the queue and the bucket.
- `extractors/pdf/` the PDF extractor: assay's pdfextract (Python, copied by `sync_pdfextract.py`, never edited here) behind the extract contract, as a Lambda container on its own queue. The app sends PDFs there only when `PIPELINE_PDF_QUEUE_URL` is set (`src/pipeline/routing.ts`). Tests: `python -m pytest extractors/pdf/tests`.
- `contracts/` boundaries between the framework and pipeline stages that other teams implement. `contracts/extract/` is the extract stage: `job.schema.json` and `result.schema.json` are the source of truth, `README.md` the rules. `contracts/draft/` is the draft item: `draft.schema.json`, whose `item` part mirrors Concore's create-item type. `contracts/catalog-draft/` is a product or component for Concore's product catalogue that is not committed yet: `catalog-draft.schema.json`, stored per organisation (`<scope>#CATALOG`), with its mapping to Concore's create body in `src/pipeline/catalog-drafts.ts` and its reads and writes in `src/server/queries/catalog-drafts.ts` and `src/server/actions/catalog-drafts.ts`. Change schemas, examples and README in the same commit, and bump the version as each README's "Versions" section says.
- SDK function names come from Concore's route functions, shortened (`listPlatformProducts`, `submitDemand`); search `src/server/concore/generated/sdk.gen.ts` for the URL you need.
