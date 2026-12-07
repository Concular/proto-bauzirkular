# Bamboo UI: issues to raise upstream

Found while porting concular-frontend into prototype-starter (see `docs/porting-plan.md`). Each
section is a ready-to-file issue for [Concular/bamboo-ui](https://github.com/Concular/bamboo-ui).
None is filed yet. Checked against `../bamboo-ui` on 2026-11-24: the vendored copy in
`src/bamboo/` matches it.

> **Vendored from a branch (2026-11-30).** The Bulk action bar in `src/bamboo/` comes from
> [Concular/bamboo-ui#5](https://github.com/Concular/bamboo-ui/pull/5) (`bulk-action-bar-without-menu`):
> `actions` is optional, and without any the bar shows the count as plain text instead of a menu
> button that opens nothing. Until that PR is merged, `npm run bamboo:sync` from `main` removes the
> change and the document and draft screens show the empty menu again. After the merge a plain sync
> is enough.

## Bugs

### 1. Navigation: hydration mismatch under SSR

`Navigation` starts its collapsed state with `useState(initialCollapsed)`, and
`initialCollapsed()` reads `localStorage` and `window.matchMedia`. On the server it returns
`false` (expanded); in a browser below 80rem, or with a stored `true`, it returns `true`. React
then reports "Hydration failed" and re-renders the tree on the client (Next.js App Router).

- **Where:** `src/components/navigation/Navigation.tsx`, `initialCollapsed` / `useCollapsed`.
- **Fix:** start with the server value (`false`), and apply the stored choice or the layout rule
  in an effect after mount.
- **Workaround in prototype-starter:** `useCollapsed()` in `src/components/app/app-shell.tsx`
  controls `collapsed` and `onCollapsedChange` and does exactly that.

### 2. Table: number and date cells are de-DE only

`TableCell` formats number cells with `Intl.NumberFormat('de-DE')` and date cells with
`Intl.DateTimeFormat('de-DE')`. `Table` also uses de-DE for group keys, counts and edit values.
DV-NUM-01 makes German the default, but an app with an English UI cannot get English numbers.

- **Fix:** a `locale` prop on `Table`, defaulting to `'de-DE'`, passed to every formatter.
- **Workaround:** prototype-starter passes numbers and dates as text columns, formatted with
  `src/lib/format.ts`. This loses right alignment of numbers.

### 3. Table: Sort tool shown when no column is sortable

The toolbar always adds the Sort tool. When every column has `sortable: false` (for example on
a server-sorted, server-paged list), its menu opens empty.

- **Fix:** leave the Sort tool out when no column is sortable, like the Filter tool without
  `onFilterClick`.

### 4. Table: texts default to German

`defaultTexts` are German. That is fine as a default, but the typed `TableTexts` has about 40
keys, so every bilingual app re-declares all of them (prototype-starter: `useTableTexts()`).

- **Option:** ship an English set as well, e.g. `tableTextsEn`, that apps can pass.

## Missing components

These are needed by screens in concular-frontend. Prototypes leave a `TODO: <Component> missing
from the design system` where they would go.

| Component | Needed for | concular-frontend today |
|---|---|---|
| Select / Combobox (single, multiple, async) | Unit, category and organisation pickers in forms | `ComboboxSelect`, `AsyncSelect`, `MultiSelect`, `DropdownSelect` (Headless UI) |
| Textarea | Demand details, notes, comments | `TextArea` |
| DatePicker | "Required by", "available from" | `DatePicker` |
| File dropzone / uploader | Listing images, passport media, imports | `FileUploader`, `FilesDropZone`, `ImageUploader` |
| Stepper / Wizard | Demand wizard, imports | `Wizard`, `Stepper` |
| SlideOver / Drawer | Row detail next to a table, comment threads | `SlideOver` |
| Timeline | Event history (`src/components/timeline/event-timeline.tsx` composes text tokens for now) | `features/EventTimeline` |
| Table filter popup | Filter rules in `Table` (already a TODO in `table.guidelines.yaml`) | `lib/audit/column-filters.ts` + a popover |
| ChartCard + `getDataColor()` | Pareto chart of LCA hotspots, dashboards (already a TODO in GUIDELINES.md) | plotly in `features/Hotspots/ParetoPlot.tsx` |
| Logo | Navigation header (prototype-starter shows the product name as text) | an SVG in the app |
| Tags input | Free-text tags on listings | `TagsInput` |
| Rich text editor | Listing and page descriptions | Tiptap |
