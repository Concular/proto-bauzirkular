---
name: build-screen
description: Build a new screen of this prototype from Bamboo UI components, following Bamboo's usage guidelines, with data from Concore via server-side queries and server functions. Use when the user asks for a new page, view, form or flow.
---

# Build a screen

1. **Clarify the platform**: desktop (Layout Mittel/Breit, mouse) or mobile (Schmal or touch). Bamboo components declare `platform` in their guideline; use only `hybrid` plus the matching platform.
2. **Pick components** from `src/bamboo/components/index.ts`. For each, read `src/bamboo/components/<name>/<name>.guidelines.yaml` — `rules` (`when` → `instead`) and `relations` decide which component fits. Also read `src/bamboo/GUIDELINES.md` (headers, charts, tokens) once per session. Missing component/icon → `TODO: <X> missing from the design system`, and tell the user.
3. **Data**: list what the screen reads and writes. Use or add queries/server functions (skill `add-concore-endpoint`).
4. **Files**:
   - `src/app/<route>/page.tsx` — Server Component: read `params`/`searchParams` (they are Promises), call queries, `notFound()` when needed, pass plain props to the view. Add `generateMetadata` or `metadata` with a title.
   - `src/components/<feature>/<view>.tsx` — `'use client'` view composing Bamboo. Import server types with `import type` only.
   - Loading/empty/error: `loading.tsx` / `error.tsx` exist at the root; add route-level ones when the screen needs its own. Use `EmptyState` for empty lists.
5. **Layout**: the body is a full-height column. A page is `<HeaderDesktop …/>` (desktop) then `<main className="flex min-h-0 flex-1 flex-col … p-layout-margin">`. Lists (`ResourceList`, `Table`) scroll inside: give them `flex-1`. Forms: `max-w-content-form-max-width`; prose: `max-w-content-prose-max-width`.
6. **Styling**: token classes only (`bg-surface`, `text-fg-subtle`, `border-line-default`, `gap-gap-stack`, `typo-body-md`…). No hex, no Tailwind default colors, no `[arbitrary]` values. Numbers and dates via `src/lib/format.ts`.
7. Run `npm run check`, then open the page in the browser and check empty, loading and error states.
