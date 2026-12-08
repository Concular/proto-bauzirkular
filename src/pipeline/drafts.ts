/**
 * Positions (what an extractor returns) become drafts (what Concore will take).
 * The rules are written down in contracts/draft/README.md, "From positions to drafts".
 */
import {
  BLOCKING_REVIEW_REASONS,
  DRAFT_SCHEMA_VERSION,
  type Draft,
  type DraftSource,
  type ExtractResult,
  type Position,
  type PositionAttribute,
  type PropertyConflict,
  type PropertyOrigin,
  type PropertyValue,
  type ReviewReason,
  type UnmappedAttribute,
} from './contracts';
import { mapUnit } from './units';

/** Concore's property types (`PropertyTypeChoices`), plus `date`, which staging uses but the API's list lacks. */
export type AuditPropertyType = 'text' | 'number' | 'boolean' | 'select' | 'multiselect' | 'number_range' | 'date';

/** One property of an audit, as far as drafts need it. */
export interface AuditProperty {
  slug: string;
  label: string;
  type: AuditPropertyType;
  /** Where the value lives: on the product, or on each instance. */
  on: 'product' | 'instance';
  mandatoryProduct: boolean;
  mandatoryInstance: boolean;
  /**
   * Where the property's options come from, when not a plain list (Concore's `option_source`).
   * `building_layout_location` (Raum/Bereich) holds the id of a location, which a room named in
   * a document is not: such an attribute stays unmapped.
   */
  optionSource?: string;
  /**
   * For a select or multiselect: the values Concore accepts (from the definition's options, for
   * the product class the codes of its catalog). Absent when they were not loaded.
   */
  choices?: PropertyChoice[];
  /** Users may add their own choices (`allow_user_options`): a value outside `choices` is kept as text. */
  openChoices?: boolean;
}

/** One choice of a select property: `value` is what an item stores, `label` what people read. */
export interface PropertyChoice {
  value: string;
  label: string;
  /** The choice's group, if any (a product class's parent class). */
  group?: string;
}

/** Option sources whose value is an id that a document's text cannot stand in for. */
const LOOKUP_ONLY_SOURCES = new Set(['building_layout_location']);

export interface AuditPropertySet {
  id: string;
  name: string;
  properties: AuditProperty[];
}

/**
 * Concore's property sets list an item's own fields as properties too (seen on staging: `name`
 * and `mengeneinheit` mandatory on a product, `menge` mandatory on an instance). Such a property
 * is answered by the item's field, not by an entry in `properties`.
 */
const CORE_FIELDS: Record<string, (item: Draft['item']) => boolean> = {
  name: (item) => item.name.trim().length > 0,
  beschreibung: (item) => Boolean(item.description),
  menge: (item) => item.amount !== undefined,
  mengeneinheit: (item) => Boolean(item.unit),
};

/**
 * The audit's properties a document's text can answer with an attribute: not the item's own fields
 * (`name`, `menge` …, answered by the item) and not those that hold the id of a location.
 */
export function answerableProperties(set: AuditPropertySet): AuditProperty[] {
  return set.properties.filter((property) => !(property.slug in CORE_FIELDS) && !LOOKUP_ONLY_SOURCES.has(property.optionSource ?? ''));
}

/** A source confidence below this flags the draft `low_confidence`. Uncalibrated starting value. */
export const REVIEW_CONFIDENCE_THRESHOLD = 0.75;

export interface BuildDraftsInput {
  result: ExtractResult;
  auditId: string;
  documentId: string;
  runId: string;
  propertySet: AuditPropertySet;
  now: string;
  newId: () => string;
}

/** Drafts for one extract result: each product followed by its instances. */
export function buildDrafts(input: BuildDraftsInput): Draft[] {
  const groups = new Map<string, Position[]>();
  for (const position of input.result.positions) {
    if (position.include === false) continue;
    const key = position.type_key ? `key:${position.type_key}` : `single:${position.id}`;
    const group = groups.get(key);
    if (group) group.push(position);
    else groups.set(key, [position]);
  }

  const drafts: Draft[] = [];
  for (const positions of groups.values()) {
    const productId = input.newId();
    const instances = positions.map((position) => instanceDraft(position, productId, input));
    drafts.push(productDraft(positions, instances, productId, input), ...instances);
  }
  return drafts;
}

function sourceOf(position: Position, input: BuildDraftsInput): DraftSource {
  return {
    document_id: input.documentId,
    run_id: input.runId,
    job_id: input.result.job_id,
    position_id: position.id,
    ...position.source,
    extractor: input.result.extractor,
    confidence: position.confidence,
    capture: position.capture,
  };
}

function instanceDraft(position: Position, productId: string, input: BuildDraftsInput): Draft {
  const id = input.newId();
  const { matched, unmapped } = readAttributes(position.attributes ?? [], input.propertySet);
  const properties: Record<string, PropertyValue> = {};
  const origins: Record<string, PropertyOrigin> = {};
  for (const { property, value, key } of matched) {
    if (property.on !== 'instance') continue;
    properties[property.slug] = value;
    origins[property.slug] = { key, position_id: position.id };
  }
  const unit = mapUnit(position.unit);
  if (!unit && position.unit) unmapped.push({ key: 'unit', value: position.unit, reason: 'unit' });
  const draft: Draft = {
    schema_version: DRAFT_SCHEMA_VERSION,
    draft_id: id,
    state: 'draft',
    needs_review: false,
    review_reasons: [],
    edited_by_user: false,
    version: 1,
    sources: [sourceOf(position, input)],
    unmapped_attributes: unmapped,
    property_origins: origins,
    commit: {},
    item: {
      id,
      audit_id: input.auditId,
      type: 'INSTANCE',
      parent_id: productId,
      name: position.source.ref ? `${position.name} ${position.source.ref}` : position.name,
      ...(position.quantity != null ? { amount: position.quantity } : {}),
      unit: unit ?? 'Stück',
      properties,
    },
    created_at: input.now,
    updated_at: input.now,
  };
  return withReview(draft, input.propertySet, unit === null);
}

function productDraft(positions: Position[], instances: Draft[], productId: string, input: BuildDraftsInput): Draft {
  const first = positions[0];
  const { properties, origins, conflicts } = productProperties(positions, input.propertySet);
  const unit = instances[0].item.unit;
  const sameUnit = instances.every((instance) => instance.item.unit === unit && instance.item.amount !== undefined);
  const amount = sameUnit ? instances.reduce((sum, instance) => sum + (instance.item.amount ?? 0), 0) : undefined;
  const unitUnmapped = instances.some((instance) => instance.review_reasons.includes('unit_unmapped'));
  const draft: Draft = {
    schema_version: DRAFT_SCHEMA_VERSION,
    draft_id: productId,
    state: 'draft',
    needs_review: false,
    review_reasons: [],
    edited_by_user: false,
    version: 1,
    sources: positions.map((position) => sourceOf(position, input)),
    unmapped_attributes: [],
    property_origins: origins,
    ...(conflicts.length > 0 ? { property_conflicts: conflicts } : {}),
    commit: {},
    item: syncCoreProperties(
      {
        id: productId,
        audit_id: input.auditId,
        type: 'PRODUCT',
        parent_id: null,
        name: first.name,
        ...(first.description ? { description: first.description } : {}),
        ...(amount !== undefined ? { amount } : {}),
        unit,
        properties,
      },
      input.propertySet,
    ),
    created_at: input.now,
    updated_at: input.now,
  };
  return withReview(draft, input.propertySet, unitUnmapped);
}

/**
 * Read a position's attributes against the audit's properties. An attribute whose key is a
 * property slug and whose value fits the property's type is `matched`, whatever level the property
 * is on; every other attribute is `unmapped`, with the reason.
 *
 * A key that is no slug still finds its property through the label: `dicke` is the audit's
 * `tiefe` where that is labelled "Tiefe/Dicke". Only where exactly one property carries the name,
 * and only while no attribute of the position names that property by its slug.
 */
function readAttributes(attributes: PositionAttribute[], propertySet: AuditPropertySet) {
  const bySlug = new Map(propertySet.properties.map((property) => [slugKey(property.slug), property]));
  const byLabel = new Map<string, AuditProperty[]>();
  for (const property of propertySet.properties) {
    for (const part of property.label.split('/')) {
      const key = slugKey(foldText(part));
      if (key) byLabel.set(key, [...(byLabel.get(key) ?? []), property]);
    }
  }
  const named = new Set(attributes.flatMap((attribute) => bySlug.get(slugKey(attribute.key))?.slug ?? []));
  const matched: { property: AuditProperty; value: PropertyValue; key: string }[] = [];
  const unmapped: UnmappedAttribute[] = [];
  for (const attribute of attributes) {
    let property = bySlug.get(slugKey(attribute.key));
    if (!property) {
      const labelled = byLabel.get(slugKey(foldText(attribute.key))) ?? [];
      if (labelled.length === 1 && !named.has(labelled[0]!.slug)) {
        property = labelled[0];
        // The first attribute to reach a property this way keeps it.
        named.add(labelled[0]!.slug);
      }
    }
    if (!property) {
      unmapped.push({ ...attribute, reason: 'no_property' });
      continue;
    }
    if (LOOKUP_ONLY_SOURCES.has(property.optionSource ?? '')) {
      unmapped.push({ ...attribute, reason: 'location' });
      continue;
    }
    const read = toPropertyValue(attribute, property.type);
    if (read === null) {
      unmapped.push({ ...attribute, reason: 'value_invalid' });
      continue;
    }
    const value = toChoice(read, property);
    if (value === null) unmapped.push({ ...attribute, reason: 'no_choice' });
    else matched.push({ property, value, key: attribute.key });
  }
  return { matched, unmapped };
}

/**
 * A product's properties from ALL its positions, not only the first: a door list may name the
 * manufacturer on one door only. Where positions disagree, the value most of them carry is taken
 * (the earlier one on a tie) and the disagreement is kept as a conflict for the reviewer.
 * Unmapped attributes stay on the instances, so they are not listed twice.
 */
function productProperties(positions: Position[], propertySet: AuditPropertySet) {
  const bySlug = new Map<string, Map<string, { value: PropertyValue; key: string; positionIds: string[] }>>();
  for (const position of positions) {
    for (const { property, value, key } of readAttributes(position.attributes ?? [], propertySet).matched) {
      if (property.on !== 'product') continue;
      const values = bySlug.get(property.slug) ?? new Map();
      const id = JSON.stringify(value);
      const seen = values.get(id);
      if (seen) {
        if (!seen.positionIds.includes(position.id)) seen.positionIds.push(position.id);
      } else values.set(id, { value, key, positionIds: [position.id] });
      bySlug.set(property.slug, values);
    }
  }
  const properties: Record<string, PropertyValue> = {};
  const origins: Record<string, PropertyOrigin> = {};
  const conflicts: PropertyConflict[] = [];
  for (const [slug, values] of bySlug) {
    // Map keeps insertion order and sort is stable, so a tie keeps the value seen first.
    const ranked = [...values.values()].sort((a, b) => b.positionIds.length - a.positionIds.length);
    const [chosen] = ranked;
    properties[slug] = chosen.value;
    origins[slug] = { key: chosen.key, position_id: chosen.positionIds[0] };
    if (ranked.length > 1) conflicts.push({ slug, values: ranked.map(({ value, positionIds }) => ({ value, position_ids: positionIds })) });
  }
  return { properties, origins, conflicts };
}

/**
 * Concore's slugs are not uniform (`raum-bereich`, `demontagefaehigkeit_nach_dgnb`), so an
 * attribute key matches a slug regardless of "-" and "_".
 */
const slugKey = (slug: string) => slug.toLowerCase().replace(/[-_]/g, '');

/**
 * Concore's own app keeps a product's name and description in the properties bag as well, when
 * the audit lists them as properties (its `syncCoreProductFieldsToPropertiesBag`). Do the same,
 * so an item created here looks like one created there. Call it again after an edit.
 */
export function syncCoreProperties(item: Draft['item'], propertySet: AuditPropertySet): Draft['item'] {
  if (item.type !== 'PRODUCT') return item;
  const properties = { ...item.properties };
  for (const property of propertySet.properties) {
    if (property.slug === 'name') properties[property.slug] = item.name;
    if (property.slug === 'beschreibung') properties[property.slug] = item.description ?? '';
  }
  return { ...item, properties };
}

/** Compare choices without case, surrounding space or doubled spaces. */
function choiceKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * A name as people spell it either way: lower case, umlauts written out (`Strähle` and `Straehle`
 * are the same), other accents dropped, punctuation as spaces.
 */
function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The one choice a text names when it is not spelled like any label: the same name with umlauts
 * written out or other punctuation, or, for manufacturers, a company named shorter or longer than
 * its entry ("Strähle Raum-Systeme GmbH" for the entry "Straehle"). `undefined` when no choice or
 * more than one fits: "Knauf" names seventeen entries and none of them.
 */
function looseChoice(text: string, property: AuditProperty): PropertyChoice | undefined {
  const key = foldText(text);
  if (!key) return undefined;
  const folded = (property.choices ?? []).map((choice) => ({ choice, key: foldText(choice.label) })).filter((entry) => entry.key);
  const same = folded.filter((entry) => entry.key === key);
  if (same.length > 0) return same.length === 1 ? same[0]!.choice : undefined;
  if (property.optionSource !== 'manufacturer') return undefined;
  const longer = folded.filter((entry) => entry.key.startsWith(`${key} `));
  if (longer.length > 0) return longer.length === 1 ? longer[0]!.choice : undefined;
  // The entry that is the start of the text; the longest, so that "Knauf Gips" wins over "Knauf".
  const shorter = folded.filter((entry) => key.startsWith(`${entry.key} `)).sort((a, b) => b.key.length - a.key.length);
  return shorter.length === 1 || (shorter.length > 1 && shorter[0]!.key.length > shorter[1]!.key.length) ? shorter[0]!.choice : undefined;
}

/**
 * A select value as Concore stores it: the choice whose value or label the text names. Without
 * loaded choices the text is kept; with them, a text that names none is refused (`null`) unless
 * users may add choices.
 */
function toChoice(value: PropertyValue, property: AuditProperty): PropertyValue | null {
  const choices = property.choices;
  if (!choices || (property.type !== 'select' && property.type !== 'multiselect')) return value;
  const pick = (text: string): string | null => {
    const key = choiceKey(text);
    // A label counts only when it is unique: "Sonstige" under several product classes names none of them.
    const byLabel = choices.filter((choice) => choiceKey(choice.label) === key);
    const found = choices.find((choice) => choiceKey(choice.value) === key) ?? (byLabel.length === 1 ? byLabel[0] : undefined);
    if (found) return found.value;
    if (byLabel.length > 1) return null;
    const loose = looseChoice(text, property);
    if (loose) return loose.value;
    return property.openChoices ? text : null;
  };
  if (typeof value === 'string') return pick(value);
  if (Array.isArray(value)) {
    const picked = value.map(pick);
    return picked.every((choice): choice is string => choice !== null) ? picked : null;
  }
  return value;
}

function toPropertyValue(attribute: PositionAttribute, type: AuditPropertyType): PropertyValue | null {
  const text = attribute.value.trim();
  switch (type) {
    case 'text':
    case 'select':
    // Seen on staging: a date property (`einbaujahr`) holds text such as "1980".
    case 'date':
      return text || null;
    case 'multiselect': {
      // Only ";" separates choices: names contain commas ("Interface, Inc.").
      const values = text.split(';').map((value) => value.trim()).filter(Boolean);
      if (values.length === 0) return null;
      // Seen on staging: a multiselect with one choice holds a plain string, not a list.
      return values.length === 1 ? values[0] : values;
    }
    case 'number': {
      const value = attribute.numeric ?? Number(text.replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(value)) return null;
      return attribute.unit ? { value, unit: attribute.unit } : { value };
    }
    case 'boolean': {
      if (/^(ja|yes|true|1|x)$/i.test(text)) return true;
      if (/^(nein|no|false|0)$/i.test(text)) return false;
      return null;
    }
    // The value shape of a number range is not verified against Concore yet (draft README).
    case 'number_range':
      return null;
  }
}

/**
 * Set `review_reasons` and `needs_review` from the draft's content. Call it again after a person
 * edited the draft: `unitUnmapped` is then false, because the edit form only offers Concore's units.
 */
export function withReview(draft: Draft, propertySet: AuditPropertySet, unitUnmapped: boolean): Draft {
  const reasons = new Set<ReviewReason>();
  if (unitUnmapped) reasons.add('unit_unmapped');
  if (draft.sources.some((source) => source.confidence < REVIEW_CONFIDENCE_THRESHOLD)) reasons.add('low_confidence');
  if (draft.sources.some((source) => source.capture === 'handwritten')) reasons.add('handwritten');
  if (draft.unmapped_attributes.length > 0) reasons.add('property_unmapped');
  if ((draft.property_conflicts ?? []).length > 0) reasons.add('property_conflict');
  if (missingMandatory(draft, propertySet).length > 0) reasons.add('mandatory_missing');
  const review_reasons = [...reasons];
  return { ...draft, review_reasons, needs_review: review_reasons.length > 0 };
}

/** Slugs of the mandatory properties of the draft's level that have no value, in the audit's order. */
export function missingMandatory(draft: Draft, propertySet: AuditPropertySet): string[] {
  const isProduct = draft.item.type === 'PRODUCT';
  return propertySet.properties
    .filter(
      (property) =>
        (isProduct ? property.mandatoryProduct : property.mandatoryInstance) &&
        property.on === (isProduct ? 'product' : 'instance') &&
        draft.item.properties[property.slug] === undefined &&
        !(CORE_FIELDS[property.slug]?.(draft.item) ?? false),
    )
    .map((property) => property.slug);
}

/** May this draft be committed as it is? */
export function commitBlockers(draft: Draft): ReviewReason[] {
  return draft.review_reasons.filter((reason) => BLOCKING_REVIEW_REASONS.includes(reason));
}

// ---------------------------------------------------------------- edits by a person

/** What a person set for one property: `null` clears it. */
export type PropertyInput = PropertyValue | null;

/**
 * The properties a person can edit on a draft of this type: those a document can answer
 * (`answerableProperties`) on the draft's level, in the audit's order. Locations are left out:
 * they need a location of the building plan, which this form cannot pick yet.
 */
export function editableProperties(set: AuditPropertySet, type: Draft['item']['type']): AuditProperty[] {
  const on = type === 'PRODUCT' ? 'product' : 'instance';
  return answerableProperties(set).filter((property) => property.on === on);
}

/** A value as the property stores it, `null` for "empty", `undefined` when it does not fit. */
function editedValue(property: AuditProperty, input: PropertyInput): PropertyValue | null | undefined {
  if (input === null) return null;
  const allowed = (value: string) => !property.choices || property.openChoices || property.choices.some((choice) => choice.value === value);
  switch (property.type) {
    case 'text':
    case 'date':
      return typeof input === 'string' ? input.trim() || null : undefined;
    case 'select':
      if (typeof input !== 'string') return undefined;
      if (input.trim() === '') return null;
      return allowed(input.trim()) ? input.trim() : undefined;
    case 'multiselect': {
      const values = typeof input === 'string' ? [input] : Array.isArray(input) ? input : undefined;
      if (!values) return undefined;
      const cleaned = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
      if (cleaned.length === 0) return null;
      return cleaned.every(allowed) ? cleaned : undefined;
    }
    case 'number':
    case 'number_range':
      if (typeof input !== 'object' || Array.isArray(input) || !Number.isFinite(input.value)) return undefined;
      return input.unit ? { value: input.value, unit: input.unit } : { value: input.value };
    case 'boolean':
      return input === true || input === false || input === 'not_specified' ? input : undefined;
  }
}

/**
 * Apply a person's property values to a draft. Only properties of `editableProperties` are taken;
 * a value that differs from the stored one replaces it, loses its origin (it no longer comes from
 * the document) and settles a conflict on that property. Refused: unknown slugs and values that
 * do not fit the property's type or choices.
 */
export function applyPropertyEdits(
  draft: Draft,
  edits: Record<string, PropertyInput>,
  propertySet: AuditPropertySet,
): { ok: true; draft: Draft } | { ok: false; invalid: string[] } {
  const editable = new Map(editableProperties(propertySet, draft.item.type).map((property) => [property.slug, property]));
  const properties = { ...draft.item.properties };
  const origins = { ...(draft.property_origins ?? {}) };
  let conflicts = draft.property_conflicts ?? [];
  const invalid: string[] = [];
  for (const [slug, input] of Object.entries(edits)) {
    const property = editable.get(slug);
    const value = property ? editedValue(property, input) : undefined;
    if (value === undefined) {
      invalid.push(slug);
      continue;
    }
    if (JSON.stringify(value) === JSON.stringify(properties[slug] ?? null)) continue;
    if (value === null) delete properties[slug];
    else properties[slug] = value;
    delete origins[slug];
    conflicts = conflicts.filter((conflict) => conflict.slug !== slug);
  }
  if (invalid.length > 0) return { ok: false, invalid };
  const next: Draft = { ...draft, item: { ...draft.item, properties }, property_origins: origins, property_conflicts: conflicts };
  if (conflicts.length === 0) delete next.property_conflicts;
  return { ok: true, draft: next };
}
