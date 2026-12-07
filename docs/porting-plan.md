# Porting plan: concular-frontend → prototype-starter

Status (2026-11-24): phases 1–5 done on branch `feat/port-concular-frontend`, one commit per phase. Phase 6 is drafted in `docs/bamboo-upstream.md`, not filed yet. Open items are listed at the end.

## Decisions

- **Auth0 is in scope.** Prototypes sign users in with Auth0 and call Concore as that user.
  The organisation API key stays as a fallback mode for unauthenticated demos.
- **Two UI languages: English and German.** Every user-facing string comes from a
  dictionary; numbers and dates follow the UI language (`de-DE` / `en-GB`, as in
  concular-frontend's `lib/ui-locale.ts`).
- **No xeokit** (BIM viewer), and no plotly/three/web-ifc. Not ported.
- **Logic, not UI.** Source components are Tailwind/Headless UI/MUI/Tabler on MobX stores;
  only pure TypeScript comes over. Screens are rebuilt on Bamboo (`build-screen` skill).

## What changes vs. the source

| | concular-frontend | prototype-starter |
|---|---|---|
| Runtime | Vite SPA, React 18, TanStack Router, MobX | Next 16 App Router, React 19, Server Components |
| API | V1 Axios + V2 hey-api, called from the browser | V2 only, server-side, tags in `concore.config.json` |
| Auth | Auth0 SPA SDK, ID token in the browser | `@auth0/nextjs-auth0` server session (`CONCORE_AUTH=auth0`), token added only in `src/server/concore/fetch.ts`; API key still the default |
| i18n | i18next, German fallbacks inline | next-intl, `messages/de.json` + `en.json`, locale from a cookie (no URL prefix) |
| Errors | server sentence shown to users | only a failure code reaches the browser |
| UI | Tailwind + several kits | Bamboo only (`scripts/check-ui.mjs`) |

## Phase 1 — pure logic (done)

| Source | Target | Notes |
|---|---|---|
| `lib/ui-locale.ts` | `src/lib/locale.ts` | `Locale = 'de' \| 'en'`, `DEFAULT_LOCALE`, `intlLocale()`. No i18next. |
| `lib/marketplace/format.ts` | `src/lib/format.ts` | Every formatter takes an optional `locale` (default `de`). Kept `formatValue`/`formatDate`; added `wireNumber`, `formatAmount`, `formatQuantity`, `formatMoney`, `formatMoneyRange`, `formatPercent`, `formatDateTime`, `formatTime`, `range`, `amountRange`, `compareText`, `parseLocaleNumber`, `formatLocaleNumber`, `parseDeNumber`, `formatDeNumber`, `EMPTY_VALUE`. Real minus sign kept. `rangeLabel` dropped (a translated sentence, not a formatter). |
| `lib/marketplace/validators.ts` | `src/lib/validators.ts` | Return codes only; messages are `validation.*` in the dictionaries. |
| `lib/marketplace/url-params.ts` | `src/lib/search-params.ts` | Plus `firstParam()` for Next's `string \| string[]` values. |
| `lib/entity-id.ts`, `lib/marketplace/slug.ts`, `lib/mailto.ts` | `src/lib/ids.ts` | |
| `lib/units.ts`, `lib/pass-units.ts` | `src/lib/units.ts` | `AuditableItemUnit` inlined as a literal union. |
| `lib/audit/column-filters.ts`, `column-sort.ts` | `src/lib/table-filters.ts` | Collation follows the locale. The filter popup is missing from Bamboo (TODO). |
| `lib/api/support/paginate.ts` | `src/server/concore/paginate.ts` | Server-only. |
| `lib/api/errors.ts` (`parseErrorBody`) | `src/server/concore/errors.ts` | `ConcoreError.serverMessage`, for server logs only. |

Used in the example slice: `src/app/page.tsx` reads `searchParams` through
`src/lib/search-params.ts`; `src/server/queries/products.ts` treats `#4711` as an id lookup;
`src/server/actions/demands.ts` accepts German-typed amounts (`1.234,5`).

## Phase 2 — English and German (done)

- `next-intl` without i18n routing: `src/i18n/request.ts` picks the locale from the `NEXT_LOCALE`
  cookie, then `Accept-Language`, then `de`. `messages/en.json` types the keys
  (`src/i18n/global.d.ts`); both files have the same keys.
- Every string in the app is translated, except the `/design-system` reference page.
- Server functions return codes and field-error keys only; `useActionMessages()` translates them.
- Formatting takes the UI locale (`de` → de-DE, `en` → en-GB); `concoreFetch` sends
  `Accept-Language`.
- The language switch is in the navigation's account menu (`setLocaleAction` sets the cookie).

## Phase 3 — Auth0 (done)

- `CONCORE_AUTH=auth0` turns it on; `api_key` stays the default, so existing setups keep working.
- `src/server/auth/config.ts` is the only place that reads the Auth0 env vars,
  `src/server/auth/auth0.ts` creates the client, and `src/server/auth/session.ts` gets the token.
- Concore gets the ID token, as concular-frontend does today. With `AUTH0_AUDIENCE` set it gets
  the access token instead.
- `src/middleware.ts` mounts `/auth/*`, redirects visitors without a session to the login (keeping
  `returnTo`), and refreshes tokens where the session can be saved.
- `User` tag: `getAccount()` lists the user's organisations. The one they pick is stored in an
  httpOnly cookie and sent as `X-Organisation`; `selectOrganisationAction` checks membership.
- A missing session or a 401 becomes the failure code `unauthenticated`.
- Not verified against a real Auth0 tenant. Tested: the redirect to the login and the failure
  modes, with a dummy tenant.

## Phase 4 — Marketplace (done)

- `src/lib/marketplace.ts`: statuses (demand, match, purchase request, allocation, delivery,
  listing, price mode), demand transitions with `canTransition`, tones mapped to Bamboo `Chip`,
  unit labels, VAT helpers.
- Screens:
  - `/demands`: list, and a detail with a status change (`setDemandStatusAction`, guarded by the
    transition table).
  - `/purchase-requests`: list, and a detail with its positions.
  - `/listings`: list, and a detail with its variants.
- `AppShell` (Bamboo `Navigation`) and `AppHeader`.
- `UrlTable`: Bamboo `Table` with search, a status switch and paging, all in the URL.
- `useTableTexts()`: the Table texts in both languages.
- Checked visually against a local mock of the Concore endpoints. Not checked against staging
  (there are no credentials in this checkout).

## Phase 5 — new Concore tags (done)

- Tags `EventSourcing`, `Passport`, `DashboardLCA`, generated from
  `../concore-django/openapi/v2.json` (`OPENAPI_SPEC_SOURCE`). The local spec matched the
  committed one, and no existing SDK name changed.
- **History:** `src/lib/events.ts` (payload flattening, labels, day grouping, from
  `features/EventTimeline`), `getIdentityTimeline()` and `EventTimeline`. Shown on listing and
  passport details. Read-only: comments need Auth0 mode and a comment UI.
- **Passports:** `src/lib/passport.ts` (kind and owner rules, from `lib/passport/`) and the
  `/passports` list and detail.
- **LCA hotspots:** `src/lib/hotspots.ts` (`buildHotspotView`, `readQuality`, from
  `features/Hotspots/hotspotModel.ts`) and `/hotspots?building=…&certification=…&indicator=…`.
  It shows the ranked table with the 80 % cut and the data-quality gaps. The Pareto chart waits
  for ChartCard.

## Phase 6 — upstream to bamboo-ui (drafted)

`docs/bamboo-upstream.md`: four bugs found while porting (Navigation SSR hydration, Table locale,
empty Sort tool, German-only Table texts) and the missing components. Not filed.

## Not ported

xeokit BIM viewer, plotly dashboards, IFC generator, MobX stores, TanStack Router, i18next,
Flagsmith, PostHog, Sentry, Intercom, Retool, Storybook, everything in `v1-allowlist.mjs`.

## Still open

- **Dynamic columns** (`features/DynamicTable/adaptV2Column.ts`, DynamicColumn + Inventory
  tags): not started. It only pays off with an inventory screen and Bamboo `DataGrid` saved
  views, so it should come with the first prototype that needs one.
- **Comments on events and passports:** they need Auth0 mode, and Bamboo has no Textarea or
  SlideOver yet.
- **Tests:** there is still no test runner. The source has `*.test.ts` files for every ported
  module (`format`, `validators`, `url-params`, `column-filters`, `hotspotModel`, `formatPayload`,
  `passport-kind`…). Adding Vitest and copying them over is the next safety net.
- **Verification on staging:** none of the screens has been run against real Concore data or a
  real Auth0 tenant yet.

## Open questions

- Does Concore V2 accept the Auth0 **ID token** for every tag we use, or should prototypes wait
  for a Concore API audience and send access tokens?
- Which Auth0 application should prototypes use: the concular-frontend one (callback URLs per
  prototype host) or a separate "prototypes" application?
- Bamboo DV-NUM-01 says numbers are always de-DE. With an English UI the prototype formats en-GB.
  The design-system owners need to agree to that.
