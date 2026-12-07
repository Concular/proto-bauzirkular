# Bamboo UI – notes for AI

Concular's design system reference. No screens are built here. This repo describes components, tokens and usage guidelines. Screens are built in other projects that read this repo as a reference.

## As a reference for screens and forms

When you build a screen elsewhere and have this repo as a reference:

1. **Use only components from `src/components/`** or their counterpart in the target project. Overview: `src/components/index.ts`. Props and variants are in each component's TypeScript type.
2. **Read the guideline before use**: every component has a `<name>.guidelines.yaml` next to it. What matters:
   - `platform` – which screens the component may be used on (see "Platform" below). Use only components whose platform matches the target screen.
   - `rules` – when and how the component is used. `when` = condition, `instead` = what to use instead.
   - `relations` – alternatives and how the component differs from others.
   - `derived` – information from Figma only.
   - Ignore `figma_gaps` and `open_questions` when generating.
3. **If a component is missing** (e.g. Dropdown, Checkbox), don't improvise: put a placeholder with `TODO: <Component> missing from the design system` and mention it in your answer.
4. **Tokens only, no raw values.** No hex colors, no Tailwind default colors, no pixel values in square brackets. Token values per mode: `src/styles/tokens.css`.
5. **Icons only from `src/icons`** (Tabler outline plus custom `IconCustom*`). Rules: `src/icons/icons.guidelines.yaml`. If no icon fits, put `TODO: Icon <name> missing from the design system` – no other icon libraries, no self-drawn SVGs.

## Token → Tailwind class

Figma name `group/name` → class according to this scheme:

| Figma | Class | Example |
|---|---|---|
| `bg/*` | `bg-*` | `bg/surface` → `bg-surface`, `bg/brand-subtle` → `bg-brand-subtle` |
| `overlay/*` | `bg-overlay-*` | `overlay/hover` → `bg-overlay-hover` |
| `fg/*` | `text-fg-*`, `fill-fg-*` | `fg/subtle` → `text-fg-subtle` |
| `line/*` | `border-line-*`, `outline-line-*`, `ring-line-*` | `line/strong` → `border-line-strong` |
| `data/*`, `chart/*` | `text-data-*`, `bg-data-*` etc. | `data/1` → `bg-data-1` |
| Text style `group/name` | `typo-group-name` | `heading/page` → `typo-heading-page`, `body/md` → `typo-body-md` |
| Spacing (density, input method, layout) | Spacing utilities | `gap-gap-stack`, `p-inset`, `h-control-height-md`, `p-layout-margin`, `gap-layout-section-gap` |
| Layout Desktop | Widths | `max-w-content-form-max-width`, `w-shell-sidebar-width` |
| Effect styles | `shadow-*` | `shadow-sm`, `shadow` (= `shadow-base`), `shadow-md` |

Radii and the Tailwind spacing scale (`gap-2`, `p-4` …) match the Figma primitives. For spacing between elements prefer the semantic tokens (`gap-gap-stack`, `gap-gap-group`, `gap-gap-cluster`, `gap-gap-tight`) because they respond to density.

## Tokens in React Native

React Native screens can't use the Tailwind classes. They take the tokens from `src/native/tokens.ts` (same source, same names):

```ts
const theme = createTheme({ theme: 'light', pointer: 'touch', density: 'comfortable', layout: layoutForWidth(width) })
// bg/surface → theme.colors.bg.surface · gap-stack → theme.spacing.gapStack · control-height/md → theme.spacing.controlHeight.md
// body/md → theme.text.bodyMd · rounded-lg → theme.radius.lg · shadow-md → theme.shadow.md (boxShadow, RN 0.76+)
```

Same rules as on the web: tokens only, no raw values. On phones and tablets `pointer` is always `touch`. Text styles use the font family `Inter`; the app has to load weights 400, 500 and 600 under that name.

## Modes

Set via attributes on the `<html>` element:
- `data-theme`: `light` | `dark` | `light-contrast` | `dark-contrast`
- `data-density`: `comfortable` | `compact` (Figma collection "Dichte")
- `data-pointer`: `mouse` | `touch` (Figma collection "Bedienung"; without the attribute it follows `pointer: coarse`)
- Layout (Dynamic) via breakpoints: Schmal (narrow) < 768 px ≤ Mittel (medium) < 1280 px ≤ Breit (wide)

Collection and mode names in `tokens/figma-variables.json` stay as they are in Figma.

## Platform

Every guideline sets `platform`. It is defined by the modes above:

| `platform` | Layout | Pointer | Typical device |
|---|---|---|---|
| `hybrid` | Schmal, Mittel, Breit | `mouse`, `touch` | all |
| `desktop` | Mittel, Breit | `mouse` only | laptop, desktop |
| `mobile` | Schmal, or any layout with `touch` | `touch` | phone, tablet |

- A desktop screen may use `hybrid` and `desktop` components; a mobile screen (phone or tablet) may use `hybrid` and `mobile` components.
- A `desktop` or `mobile` component names its counterpart for the other platform in `relations` (type `alternative`) and in a rule with `instead`. If there is none, put `TODO: <Component> missing from the design system`.
- Rules with `when` (e.g. `Layout is Schmal`) cover exceptions inside a `hybrid` component.

## Headers

Applies to every header and every toolbar row below a header. Each component keeps its own dedicated header (Header / Desktop, Bottom sheet / Header, Resource list / Header …); they share only the heights and build rules. Full rules and the size per component: `src/foundations/header/header.guidelines.yaml`. MUST rules:

- **HD-H-01** Fixed height from `header-height/sm` (40), `/md` (48) or `/lg` (64) → `h-header-height-*`; toolbar rows `toolbar-height/md` (56) → `h-toolbar-height-md`. No hug, no min-height, no `h-16`.
- **HD-H-02** No vertical padding; content centered vertically, `px-inset`.
- **HD-H-03** Controls max.: sm → `control-height/xs`, md → `control-height/md`, lg → `control-height/lg`, toolbar → `control-height/md`.
- **HD-B-01** Bottom border only, `border-b border-line-default`, inside the height (Figma: stroke Inside, not included in layout). No Divider below a header, no vertical borders on headers.
- **HD-C-01/02** One row, title truncates; a subtitle only in `lg`.
- **HD-C-03/04** Search, filters, chips, bulk actions → toolbar row below the header, one row, scrolls horizontally. Exception: Table / Header / Action bar keeps its content height.
- **HD-L-01/02** Headers side by side use the same size and start at the same y; columns sit flush, separated by `border-r border-line-default`.

## Charts

Applies to every chart, KPI tile and sparkline. Full rules (SHOULD, chart choice, export details): `src/foundations/dataviz/dataviz.guidelines.yaml`. MUST rules:

- **DV-COL-01** Series colors only `data/1`–`data/6`, in this order. No primitives, no hex values.
- **DV-COL-02** Max. 6 series; combine the rest into "Sonstige" in `data/neutral`.
- **DV-COL-03** One series = `data/1`. Highlight = `data/1`, the rest `data/neutral`.
- **DV-COL-04** Status only with `bg/success`, `bg/warning`, `bg/danger`, never mixed with series colors.
- **DV-A11Y-01** Data ≥ 3:1, text ≥ 4.5:1 against the background. Charts sit on `bg/surface`, not `bg/canvas`.
- **DV-A11Y-02** Color is never the only cue: direct label, legend with values, line style or markers.
- **DV-A11Y-03** Every chart has a table view of the same data and works by keyboard (focus = hover).
- **DV-A11Y-04** Adjacent areas (stack, donut, treemap) separated by a 1–2 px line in `bg/surface`.
- **DV-NUM-01** All numbers through one format function: de-DE, decimal comma, thousands dot, real minus (−), space before the unit, Tsd./Mio.
- **DV-NUM-02** The unit is in the axis title or subtitle, never only in the tooltip.
- **DV-SCL-01** Bars and areas start at 0; a non-zero baseline only for lines and points.
- **DV-SCL-02** No interpolation across gaps; negative values below a visible zero line.
- **DV-SCL-03** Charts compared side by side use the same scale.
- **DV-ANA-01** Every chart sits in a ChartCard: title, subtitle (unit, period), chart, optional legend, footer (source, data as of), actions (table, download).
- **DV-STA-01** States Loading (skeleton at final size), Empty, Error and partial data; when reloading, old data stays.
- **DV-STA-02** 0 and "no data" look different (0 = value, no data = "—" or a gap).
- **DV-TOK-01** Colors, strokes, spacing and type only from tokens (`data/*`, `chart/*`, text styles).
- **DV-EXP-01–07** Downloads SVG, PNG (2×) and CSV: transparent background, Light token values, CSV in UTF-8 with BOM, semicolons, decimal comma, unit in the column header.

ChartCard, a central `formatValue()` and `getDataColor()` are missing from the design system: put `TODO: ChartCard missing from the design system` (etc.) instead of building them on the side.

## Maintaining this repo

- `yarn storybook` – Storybook on port 6006
- `yarn tokens` – generates `src/styles/tokens.css` (web) and `src/native/tokens.ts` (React Native) from `tokens/figma-variables.json` (never edit either by hand)
- `yarn icons` – generates `src/icons/custom.ts` from the SVGs in `src/icons/svg/` (never edit by hand). New Tabler icon → add it to the export list in `src/icons/index.ts`.
- New component: folder `src/components/<name>/` with `<Name>.tsx`, `<Name>.stories.tsx` (guideline passed via `parameters: { guidelines }` with a `?raw` import) and `<name>.guidelines.yaml`; export it from `src/components/index.ts`.
- Subcomponents (Figma `<Name> / <Part>`, e.g. `Breadcrumb / Item`): used only inside this one component → internal part in the same folder, not exported, no own guideline or story entry; its rules go into the parent's guideline as `part:<name>`. Used on its own or in other components too (e.g. Button, Divider) → own component with its own guideline.
- Workflow for a component: first the guideline (skill `figma-component-guidelines`, saved as `src/components/<name>/<name>.guidelines.yaml`), then code and stories (skill `storybook-component`). Both skills are in `.claude/skills/`; use the repo version of `figma-component-guidelines`, not an org or claude.ai copy. When the guideline skill finishes, offer to continue with `storybook-component`.
- Figma spec: after every create or change of a `*.guidelines.yaml` (by any skill or by hand), run the skill `figma-spec-sync` (in `.claude/skills/`; `figma-component-guidelines` already does this as its last step). It creates or updates the embedded spec next to the component in Figma. A hook reminds you after each edit; run it once per YAML when the edits are done, not after every single edit.
- Language: everything in English (code, comments, stories, guidelines, docs).
- Stack: React 19, TypeScript, Vite, Tailwind CSS 4, Headless UI 2, Tabler Icons 3 (outline), clsx, Storybook 10. No CVA, no Radix.
- Code style: only inline Tailwind utilities, variants as `Record<Variant, string>` maps, `clsx` to compose.
