# Catalogue draft schema

A **catalogue draft** is a building product or a component (a build-up of layers) that is
described here and is not, or not yet, in Concore's product catalogue. Schema version: **1.1**.

- [`catalog-draft.schema.json`](catalog-draft.schema.json): the schema (JSON Schema, draft 2020-12). Source of truth.
- [`examples/product.json`](examples/product.json), [`examples/component.json`](examples/component.json): drafts an extractor wrote. Both validate.

Not the same thing as [`../draft`](../draft/README.md): that draft becomes an audit item of one
building. A catalogue draft belongs to the organisation and becomes a product through
`POST /api/v2/building_product/`, or a component through `POST /api/v2/building_product/components`. Concore's own `product_draft` API is not used: it is a
prototype interface for the MCP server.

Code: `src/pipeline/catalog-drafts.ts` (types, mapping, checks), `src/pipeline/store.ts` (DynamoDB),
`src/server/queries/catalog-drafts.ts` and `src/server/actions/catalog-drafts.ts` (reads and writes),
`src/app/catalog-drafts/` (list, new draft from JSON, one draft with check and commit).

## Where it is stored

The pipeline's DynamoDB table, one partition per organisation:

| Key | Value |
|---|---|
| `pk` | `<scope>#CATALOG` (`scope` is `org:<organisation id>`, from `currentScope()`) |
| `sk` | `PDRAFT#<draft_id>` |

`draft_id` starts with its creation time (`20261208T101500Z-1a2b3c4d`), so one query lists an
organisation's drafts newest first. The list reads only name, classification, state and commit
data; EPD groups, properties and notes are read when one draft is opened.

## `product`: Concore's create body, reshaped

`product` holds what Concore's `ProductCreateIN` holds. It is not stored in that shape, because
that shape is awkward to keep in a document store and to edit:

| Concore's create body | Stored | Why |
|---|---|---|
| `environmental.groups[]` with `position` and `ref` | `groups[]`, in order | A list keeps its order. Nothing to keep dense or unique; refs (`g0`, `g0.r1`) are made when the draft is sent |
| `rows[]` with `position` and `ref` | `rows[]`, in order | Same |
| `properties.epd[<row ref>]` | `rows[].properties` | A row and its properties move and disappear together |
| `properties.product` | `properties` | One level less |
| `contaminations[].contaminant_row_ref` | `contaminant_row_index` (a row of the same group) | No refs to point at |
| `environmental.graphic_group` (a ref) | `graphic_group_index` | Same |
| `circularity.cpx` | `cpx` | A draft may leave any of the four open |
| `media.file_ids` | `file_ids` | One level less |
| `null`, `""`, `{}`, `[]` | absent | Optional means absent. An empty row `{}` is allowed: a row that still needs its EPD |

Numbers are finite; `NaN` and `Infinity` are dropped on the way in.

`toCatalogProduct()` accepts Concore's create body, a Concore product-draft payload
(`environmental.epd_groups`) and the stored shape, and returns the stored shape.
`toCreateBody()` goes the other way. An author, whether a person, an extractor or an agent, can
therefore write whichever shape it already knows.

### Components

`kind` is `PRODUCT` or `COMPONENT` (absent means `PRODUCT`). A component has `layers`, in order,
and no `cpx`, `groups` or `graphic_group_index` of its own:

| Layer field | Meaning |
|---|---|
| `product_id` | A product that is in Concore's catalogue already. Or: |
| `product` | A product described here, in the same shape as a draft's `product` (with its `name`). The commit creates it first. |
| `unit_conversion` | Layer reference units per component reference unit (0.2 m³ of concrete per m² of wall). The only layer number that reaches the LCA. |
| `thickness` | In mm. Drawn, never calculated with. |
| `life_span`, `comment` | Optional. |

`toCatalogProduct()` reads layers as Concore's product drafts carry them (`order`, the name on the
layer) and as the component create carries them (`component_parts.items` with `position`).

Never part of a draft: `organisation_id`. The product belongs to the organisation the request
acts as.

A draft is at most 300 KB (DynamoDB's limit for an item is 400 KB).

## The prototype side

| Field | Meaning |
|---|---|
| `state` | `draft`, `committing`, `committed` or `discarded` (below). |
| `version` | Counted up on every write, for optimistic locking. |
| `confidence` | The author's confidence in the whole draft, 0 to 1. |
| `notes` | Why the author chose what it chose, or what a reviewer wants changed. `target` is a path into `product` (`groups.0.rows.1.factor`). |
| `sources` | Who wrote the draft (`manual`, `extract`, `agent`) and from which building, document, run and position. |
| `edited_by_user` | `true` once a person changed `product`. |
| `commit` | Concore product id and time once committed; the lock time; the CPX dimensions the commit filled; failure code and issues of the last attempt. |

### States

```
draft ──► committing ──► committed
  ▲           │
  │           └──► draft           Concore refused; commit.error_code and commit.issues are set
  ▼
discarded                          a person set it aside; "restore" returns it to draft
```

`committed` is final here: from then on the product is edited in Concore. A committed draft is
kept and cannot be deleted, so the product can be traced back to its document.

## Checked before a commit

An incomplete draft is stored as it is. A commit is refused, and nothing is sent, unless
`catalogBlockers()` returns nothing:

| Field | Rule |
|---|---|
| `name` | Present. |
| `classification.din_category_id` | Present, an id. Concore's editor only offers level-3 DIN 276 categories. |
| `classification.reference_unit` | `M`, `M2`, `M3`, `KG` or `PCS`. |
| `classification.life_span` | A whole number above 0. |
| `groups` | At least one group, every group with at least one row. |
| each row | `epd_id` and `material_id` present and ids; `factor` above 0. |
| a contamination | Names a row of its group (not itself) or carries a label, not both. |
| `graphic_group_index` | An existing group. |

For a component: `name` and `classification.reference_unit` are present (DIN category and life
span may stay open; Concore derives them from the layers); there is at least one layer; every
layer has a `unit_conversion` above 0 and either a `product_id` or a `product`, not both; and
every described `product` passes the product rules above.

These are the rules of Concore's create call plus those of its product editor (`concular-frontend`,
`features/ProductEditor/store/saveValidation.ts`), except CPX: the editor demands all four CPX
options, a draft does not. The commit fills each open dimension with its least favourable option
and records the dimensions in `commit.cpx_defaulted`, as Concore's own product drafts do.

Whether an id exists and may be used by the organisation only Concore can say.
`checkCatalogDraftAction` asks it with a dry run (`?dry_run=true`) and returns Concore's error
codes with paths into the stored `product`.

## Committing a component

Concore has no call that creates a component together with new products. The commit creates each
described layer as a product, one by one, then the component from the ids. After each layer the
draft is written: the layer now names the new product (`product_id`) and
`commit.layer_product_ids` lists it. If a later step fails, the draft returns to `draft` with
those layers already in Concore, and the next commit uses them instead of creating them again.
Those products stay in Concore's catalogue even if the draft is then discarded.

## Verified, and not yet

- Checked on staging (8 Dec 2026, through the screens under `/catalog-drafts`): storing and
  changing a draft, the dry run, the commit of a product, and the commit of a component with one
  layer from the catalogue and one described layer. The project's API key may write products.
- A refusal by Concore. Every check and commit so far was accepted, so the mapping of Concore's
  error codes and paths onto the draft has only run in thought.
  `toDraftPath()` assumes `environmental.groups[0].rows[1].epd_id`.
- A commit whose answer is lost. Concore's create takes no id from the caller, so a timeout cannot
  be told from a failure: the draft stays `committing` and may be committed again after two
  minutes, which can create the product twice. Check the catalogue first.
- A layer's `contaminations`. Not covered by this schema.
- Organisation custom properties. Concore's editor writes them in a second call
  (`/api/v2/catalog/values`); a commit here does not.

## Versions

Current: **1.1**. 1.1 added `kind`, `product.layers` and `commit.layer_product_ids`; drafts of 1.0
stay valid and are products. `schema_version` is `MAJOR.MINOR`: a new optional field or enum value is a minor
version, anything that breaks a valid draft is a major one. If Concore's `ProductCreateIN` changes
(`npm run api:update` shows it in `types.gen.ts`), `product` and `toCreateBody()` change with it.
Change schema, example and this page in the same commit.
