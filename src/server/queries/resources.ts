import 'server-only';
import { cache } from 'react';
import type { ConcoreUnit } from '@/pipeline/contracts';
import type { Dimension, ProductClassRef } from '@/pipeline/matching';
import { type TakebackConditions, type TakebackSystem, searchTakeback } from '@/pipeline/takeback';
import { type WantedRecord, type WantedStatus, searchWanted } from '@/pipeline/wanted';
import { type Page, toPage } from '@/lib/paging';
import { getPipeline, resourcesPartition } from '@/server/pipeline/config';

/**
 * Reads of what drafts are matched against: the organisation's take-back systems and wanted
 * records ("Gesuche") in the pipeline's DynamoDB table. Sample data that
 * `loadSampleResourcesAction` writes and people then edit; Concore is not called here.
 */

export const RESOURCES_PAGE_SIZE = 50;

/** Every take-back system, read once per request. */
export const loadTakebackSystems = cache(async (): Promise<TakebackSystem[]> => {
  const { store } = getPipeline();
  const { pk } = await resourcesPartition();
  return store.listTakebackSystems(pk);
});

/** Every wanted record, read once per request. */
export const loadWantedRecords = cache(async (): Promise<WantedRecord[]> => {
  const { store } = getPipeline();
  const { pk } = await resourcesPartition();
  return store.listWantedRecords(pk);
});

export type TakebackRow = {
  id: string;
  name: string;
  manufacturer: string;
  description: string;
  classes: ProductClassRef[];
  locations: { name: string; postalCode: string | undefined; city: string; pickupRadiusKm: number | undefined }[];
  ownProductsOnly: boolean;
  materials: string[];
  conditions: string[];
  minAmount: { value: number; unit: ConcoreUnit } | undefined;
  maxAgeYears: number | undefined;
  cost: TakebackConditions['cost'];
  requirements: string[];
};

export type WantedRow = {
  id: string;
  title: string;
  description: string;
  classes: ProductClassRef[];
  amount: number;
  minAmount: number | undefined;
  unit: ConcoreUnit;
  dimensions: { dimension: Dimension; min: number | undefined; max: number | undefined }[];
  materials: string[];
  conditions: string[];
  postalCode: string | undefined;
  city: string;
  radiusKm: number | undefined;
  neededBy: string | undefined;
  maxPrice: number | undefined;
  requester: string;
  status: WantedStatus;
  createdAt: string;
};

function toTakebackRow(system: TakebackSystem): TakebackRow {
  return {
    id: system.id,
    name: system.name,
    manufacturer: system.manufacturer,
    description: system.description ?? '',
    classes: system.product_classes,
    locations: system.locations.map((location) => ({ name: location.name, postalCode: location.postal_code, city: location.city, pickupRadiusKm: location.pickup_radius_km })),
    ownProductsOnly: system.accepts.own_products_only ?? false,
    materials: system.accepts.materials ?? [],
    conditions: system.accepts.conditions ?? [],
    minAmount: system.accepts.min_amount,
    maxAgeYears: system.accepts.max_age_years,
    cost: system.accepts.cost,
    requirements: system.accepts.requirements ?? [],
  };
}

function toWantedRow(record: WantedRecord): WantedRow {
  return {
    id: record.id,
    title: record.title,
    description: record.description ?? '',
    classes: record.product_classes,
    amount: record.amount.value,
    minAmount: record.amount.min,
    unit: record.amount.unit,
    dimensions: Object.entries(record.dimensions ?? {}).map(([dimension, range]) => ({ dimension: dimension as Dimension, min: range.min, max: range.max })),
    materials: record.materials ?? [],
    conditions: record.conditions ?? [],
    postalCode: record.location.postal_code,
    city: record.location.city,
    radiusKm: record.location.radius_km,
    neededBy: record.needed_by,
    maxPrice: record.max_price,
    requester: [record.requester.organisation, record.requester.name].filter(Boolean).join(', '),
    status: record.status,
    createdAt: record.created_at,
  };
}

/** The page asked for, or the last one when the list has become shorter (records were deleted). */
function pageOf<T>(rows: T[], page: number): Page<T> {
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / RESOURCES_PAGE_SIZE)));
  const start = (current - 1) * RESOURCES_PAGE_SIZE;
  return toPage(rows.slice(start, start + RESOURCES_PAGE_SIZE), rows.length, current, RESOURCES_PAGE_SIZE);
}

/** One record as its edit form needs it: the prototype's own record, without its search text. */
export type TakebackDetail = Omit<TakebackSystem, 'search'>;
export type WantedDetail = Omit<WantedRecord, 'search'>;

/** The take-back system the list has open (`?open=`), or `null` when it is gone. */
export async function getTakebackDetail(id: string): Promise<TakebackDetail | null> {
  const system = (await loadTakebackSystems()).find((entry) => entry.id === id);
  if (!system) return null;
  const { search: _search, ...detail } = system;
  return detail;
}

/** The wanted record the list has open (`?open=`), or `null` when it is gone. */
export async function getWantedDetail(id: string): Promise<WantedDetail | null> {
  const record = (await loadWantedRecords()).find((entry) => entry.id === id);
  if (!record) return null;
  const { search: _search, ...detail } = record;
  return detail;
}

/** Take-back systems by name; `search` narrows by text (name, manufacturer, class, place, conditions). */
export async function searchTakebackRows({ search, page }: { search?: string; page: number }): Promise<Page<TakebackRow>> {
  return pageOf(searchTakeback(await loadTakebackSystems(), { text: search }).map((hit) => toTakebackRow(hit.system)), page);
}

/** Wanted records, newest first; `search` narrows by text, `status` by status. */
export async function searchWantedRows({ search, status, page }: { search?: string; status?: WantedStatus; page: number }): Promise<Page<WantedRow>> {
  return pageOf(searchWanted(await loadWantedRecords(), { text: search, status }).map((hit) => toWantedRow(hit.record)), page);
}
