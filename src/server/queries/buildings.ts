import 'server-only';
import { cache } from 'react';
import type { AuditProperty, AuditPropertySet, AuditPropertyType, PropertyChoice } from '@/pipeline/drafts';
import { auditsListAudits, buildingCrudList, getAuditFull, listPropertyDefinitionOptions, unwrap } from '@/server/concore';

/** Buildings and their audits come from Concore; the prototype only references them by id. */

export type BuildingOption = { id: string; name: string };
export type AuditOption = { id: string; name: string; propertySetName: string | undefined };

/** These lists page with limit/offset. A prototype organisation has few buildings: one page. */
const LIST_LIMIT = 200;

/** The organisation's buildings, by name. Cached per request (the shell and the page share it). */
export const listBuildings = cache(async (): Promise<BuildingOption[]> => {
  const result = await unwrap('buildingCrudList', buildingCrudList({ query: { limit: LIST_LIMIT, offset: 0, ordering: 'name' } }));
  return result.items.map((building) => ({ id: building.id, name: building.name?.trim() || building.id }));
});

export const listAudits = cache(async (buildingId: string): Promise<AuditOption[]> => {
  const result = await unwrap('auditsListAudits', auditsListAudits({ query: { building_id: buildingId, limit: LIST_LIMIT, offset: 0, ordering: 'name' } }));
  return result.items.map((audit) => ({ id: audit.id, name: audit.name, propertySetName: audit.merkmalset?.name }));
});

const PROPERTY_TYPES: readonly AuditPropertyType[] = ['text', 'number', 'boolean', 'select', 'multiselect', 'number_range', 'date'];

/** Options come in pages of this size; the endpoint returns a bare list, so a short page is the last. */
const OPTIONS_PAGE = 500;
/**
 * Above this many choices a property keeps free text: the list would bloat the run, the queue
 * message and the prompt. The product class catalog stays well below it.
 */
const MAX_CHOICES = 2000;
/** Sources whose value is an id a document cannot name (see `AuditProperty.optionSource`). */
const NO_CHOICES_FOR = new Set(['building_layout_location']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A select property's choices for this audit, or undefined when there are too many or none. */
async function loadChoices(definitionId: string, auditId: string): Promise<PropertyChoice[] | undefined> {
  const choices: PropertyChoice[] = [];
  for (let offset = 0; offset < MAX_CHOICES; offset += OPTIONS_PAGE) {
    const page = await unwrap(
      'listPropertyDefinitionOptions',
      listPropertyDefinitionOptions({ path: { definition_id: definitionId }, query: { audit_id: auditId, limit: OPTIONS_PAGE, offset } }),
    );
    for (const option of page) {
      if (option.review_status === 'rejected') continue;
      const group = typeof option.extra?.parent_label === 'string' ? option.extra.parent_label : undefined;
      choices.push({ value: option.value, label: option.label || option.value, ...(group ? { group } : {}) });
    }
    if (page.length < OPTIONS_PAGE) return choices.length > 0 ? choices : undefined;
  }
  return undefined;
}

/**
 * The audit's name and its property set: which properties a draft may carry, on the product or
 * on the instance, which are mandatory, and the choices of select properties (the product class's
 * catalog codes among them). A run stores this as it was when the run started.
 */
export async function getAuditPropertySet(auditId: string): Promise<{ name: string; propertySet: AuditPropertySet }> {
  const audit = await unwrap('getAuditFull', getAuditFull({ path: { audit_id: auditId } }));
  const definitions = audit.property_definitions ?? {};
  const configured = Object.values(audit.property_configs ?? {})
    .filter((config) => !config.deleted_at)
    .sort((a, b) => a.order - b.order)
    .flatMap((config) => {
      const definition = definitions[config.definition_id];
      if (!definition || definition.deleted_at) return [];
      const type = PROPERTY_TYPES.find((candidate) => candidate === definition.property_type);
      if (!type) return [];
      return [
        {
          slug: definition.slug,
          label: definition.name,
          type,
          on: config.is_product_property ? ('product' as const) : ('instance' as const),
          mandatoryProduct: config.is_mandatory_product,
          mandatoryInstance: config.is_mandatory_instance,
          ...(definition.option_source && definition.option_source !== 'static' ? { optionSource: definition.option_source } : {}),
          ...(definition.allow_user_options ? { openChoices: true } : {}),
          definitionId: definition.id,
        },
      ];
    });
  const properties: AuditProperty[] = await Promise.all(
    configured.map(async ({ definitionId, ...property }) => {
      if ((property.type !== 'select' && property.type !== 'multiselect') || NO_CHOICES_FOR.has(property.optionSource ?? '')) return property;
      const choices = await loadChoices(definitionId, auditId);
      if (!choices) return property;
      // Free text only where a choice's value is its text: where values are ids (a catalog source, or
      // UUIDs such as manufacturers and materials), a typed name would land in Concore as a dangling id.
      const { openChoices, ...rest } = property;
      const textValued = !property.optionSource && !choices.some((choice) => UUID.test(choice.value));
      return { ...rest, choices, ...(openChoices && textValued ? { openChoices } : {}) };
    }),
  );
  return {
    name: audit.name,
    propertySet: { id: audit.merkmalset?.id ?? auditId, name: audit.merkmalset?.name ?? audit.name, properties },
  };
}
