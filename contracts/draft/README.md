# Draft schema

A **draft** is a product or an instance that was extracted from a document (or added by hand) and
is not, or not yet, an item in Concore. Schema version: **1.0**.

- [`draft.schema.json`](draft.schema.json): the schema (JSON Schema, draft 2020-12). Source of truth.
- `examples/`: a product, one of its instances, and a committed product. All validate.

A draft has two parts:

| Part | What it is | Who reads it |
|---|---|---|
| `item` | Exactly what Concore's create call takes | Concore, at commit, unchanged |
| everything else | State, review flags, where it came from | The prototype only |

Because `item` is Concore's own shape, a draft that validates and passes the commit checks below
is an item Concore accepts. That is the point of this schema.

## Where it sits

```
document ──► extractor ──► positions ──► drafts ──► Concore items
             (contracts/extract)        (this schema)   (POST /api/v2/ca/items/bulk)
```

An extractor never writes drafts. It returns positions ([`../extract`](../extract/README.md));
the framework turns them into drafts. But the draft shows what a good position looks like: an
extractor that uses the audit's property slugs as attribute keys, and values that fit the property
type, produces drafts that need no mapping and no review.

## `item`: the Concore side

The fields of Concore's `AuditableItemBulkCreateRow` (generated type in
`src/server/concore/generated/types.gen.ts`).

| Field | Rule |
|---|---|
| `id` | Equal to `draft_id`. Sent to Concore so a repeated commit cannot create a second item. |
| `audit_id` | The audit the run was started for. |
| `type` | `PRODUCT` or `INSTANCE`. |
| `parent_id` | `INSTANCE`: the `draft_id` of its product. `PRODUCT`: `null`. |
| `name` | Required, not empty. |
| `description`, `notes` | Optional text. |
| `amount` | A number, 0 or more. |
| `unit` | One of `m`, `m²`, `m³`, `kg`, `Stück`. |
| `properties` | Values keyed by property **slug**. |
| `location_id`, `availability_date` | Optional. |

Property values, by the property's type in Concore:

| Property type | Value | Example |
|---|---|---|
| `text`, `select` | string | `"verbessert"` |
| `multiselect` | array of strings | `["Holz", "Stahl"]` |
| `number` | `{ "value": number, "unit"?: string }` | `{ "value": 1010, "unit": "mm" }` |
| `boolean` | `true`, `false` or `"not_specified"` | `true` |

### Where a property lives

Taken from Concore's own app (`concular-frontend`, `src/lib/audit/property-schema.ts`):

- An audit's property config says where a property shows: `is_product_property` (on the product)
  and `is_amount_property` (on the instance, "Menge" level). A property can show on both. Drafts
  put a property on the product when it shows there, otherwise on the instance.
- The audit also lists an item's own fields as properties. `menge` and `mengeneinheit` are
  answered by the item's `amount` and `unit` and never written to `properties`. A product's
  `name` and `beschreibung` are written to `properties` **as well as** to `name` and
  `description`; drafts do the same.
- Slugs are not uniform (`raum-bereich`, `demontagefaehigkeit_nach_dgnb`). An attribute key
  matches a slug regardless of `-` and `_`.

## The prototype side

| Field | Meaning |
|---|---|
| `state` | `draft`, `committing`, `committed` or `discarded` (below). |
| `needs_review`, `review_reasons` | Why a person should look first. |
| `edited_by_user` | `true` once a person changed `item`. |
| `version` | Counted up on every write, for optimistic locking. |
| `sources` | Document, run, job, position and place (page, sheet, row, own number), plus extractor and confidence. One entry per position; empty for a draft added by hand. |
| `unmapped_attributes` | What the document says that no property took. Never sent to Concore. |
| `commit` | Concore item id and time once committed; failure code of the last attempt. |

### States

```
draft ──► committing ──► committed
  ▲           │
  │           └──► draft           commit failed; commit.error_code is set
  ▼
discarded                          a person set it aside; "restore" returns it to draft
```

`committed` is final here: from then on the item is edited in Concore.

### Review reasons

| Reason | Set when | Blocks commit |
|---|---|---|
| `low_confidence` | A source's confidence is under the framework's threshold | no |
| `handwritten` | A source was read from handwriting | no |
| `property_unmapped` | `unmapped_attributes` is not empty | no |
| `property_conflict` | The positions of a product give different values for one of its properties (`property_conflicts`) | no |
| `unit_unmapped` | The document's unit maps to none of Concore's five | yes |
| `mandatory_missing` | A property that is mandatory for this item type is empty | yes |

## From positions to drafts

| Extract result | Draft |
|---|---|
| Positions sharing a `type_key` | One `PRODUCT` draft, plus one `INSTANCE` draft per position |
| A position with `type_key: null` | One `PRODUCT` draft with one `INSTANCE` |
| `name`, `description` | `item.name`, `item.description` |
| `quantity` | The instance's `amount`; the product's `amount` is the sum of its instances |
| `unit` as written (`St`, `m2`, `lfm`) | Mapped to one of the five units, else `unit_unmapped` |
| Attribute whose `key` is a property slug (case, `-` and `_` ignored), or, where no slug fits, the one property whose label carries the key as a name (`dicke` for "Tiefe/Dicke"; not while another attribute of the position names that property by its slug), and whose value fits the property's type | `item.properties[slug]`; for a select property the choice's value (for the product class its catalog code), found by value or label (a label also with umlauts written out or other punctuation, `Strähle` for `Straehle`; a manufacturer also by the start of its name, when exactly one entry fits), on the product or the instance as the property's definition says; `property_origins[slug]` records the key and the position |
| A product property given by several positions | Read from **all** positions of the product. The value most of them give is taken (the earlier on a tie); if they disagree, `property_conflicts` lists every value with its positions |
| Any other attribute | `unmapped_attributes` of the instance, with a `reason`: `no_property`, `value_invalid`, `no_choice` (a select property: the value names none of its choices by value or label; a property whose users may add choices keeps the text), `location` (a location of the building plan, which document text cannot name), `unit` |
| `source`, `confidence`, `capture` | One entry in `sources` |
| `include: false` | No draft |

Extracting a document again replaces its drafts that are still `draft` and not `edited_by_user`,
matching positions by `position_id`. Edited, committed and discarded drafts stay as they are.

## Checked before a commit

A commit is refused, and nothing is sent, unless:

1. the draft validates against this schema and its `state` is `draft`;
2. `review_reasons` holds neither `unit_unmapped` nor `mandatory_missing`;
3. every key of `item.properties` is a slug of the audit's property set, and every `select` /
   `multiselect` value is one of that property's options;
4. for an `INSTANCE`: its product is already `committed`, or is committed in the same call.

Commit goes product by product: one call creates a product and its instances, then stores the
Concore ids on the drafts.

## Not verified against Concore yet

- A product and its instances with `parent_id` in one single bulk call. (Checked on staging:
  Concore keeps a client-supplied `id`, and instances created in a second call with the product's
  id as `parent_id` are linked. Commit works that way.)
- Select and multiselect values. What Concore stores differs by where a property's options come
  from (seen on an item edited in Concore's app, staging, 30 Nov 2026):

  | Options from | Example property | Stored value |
  |---|---|---|
  | a fixed list | `gebrauchszustand` | the option's text, e.g. `"Mäßig gebraucht"` (value and label are the same) |
  | materials | `material` | the option's **label**, `"Beton allgemein"` (its value is an id) |
  | manufacturers | `hersteller` (multiselect) | the label as a plain string, `"ACO Hochbau"` |
  | product classes | `produktklasse` | the option's **code**, `"TW.02"` |
  | DIN 276 categories | `kategorie_din276_ebene3` | the option's **id** |

  Concore's app resolves a stored value by option value first and by label second. Drafts carry
  the document's text and nothing checks it against the options yet, so a product class or a
  DIN 276 category from a document needs a lookup before it can be committed correctly.
- `raum-bereich` (Raum/Bereich). Its value is the id of a location of the building's layout,
  mirrored onto the item's `location_id`. A room named in a document cannot be mapped without
  looking that location up, so it stays in `unmapped_attributes`.
- Property type `date` (`einbaujahr`) is not in the API's list of types. On staging it holds
  text such as `"1980"`; drafts pass the document's text through. Which formats Concore accepts
  is not checked.
- The value shape of a `number_range` property. Until it is known, such a property stays in
  `unmapped_attributes`.
- Whether a product's `amount` is meant to be the sum of its instances.

Resolve these before the commit code is written, and update this page.

## Versions

Current: **1.1**. 1.1 added `unmapped_attributes[].reason`, `property_origins`,
`property_conflicts` and the review reason `property_conflict`; drafts of 1.0 stay valid and show no
reasons or origins until their document is extracted again.

`schema_version` is `MAJOR.MINOR`: a new optional field or enum value is a minor version, anything
that breaks a valid draft is a major one. If Concore's create type changes (`npm run api:update`
shows it in `types.gen.ts`), `item` changes with it. Change schema, examples and this page in the
same commit.
