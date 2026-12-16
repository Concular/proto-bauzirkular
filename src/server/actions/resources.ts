'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { CONCORE_UNITS } from '@/pipeline/contracts';
import { compact, DIMENSIONS, PRODUCT_CLASS_CODE } from '@/pipeline/matching';
import { SAMPLE_TAKEBACK, SAMPLE_WANTED } from '@/pipeline/sample-data';
import { editTakebackSystem, searchTakeback, takebackSystem } from '@/pipeline/takeback';
import { editWantedRecord, searchWanted, WANTED_STATUS, wantedRecord } from '@/pipeline/wanted';
import { actionFailure } from '@/server/action-failure';
import { getPipeline, isAwsError, resourcesPartition } from '@/server/pipeline/config';

/**
 * Writes for the organisation's take-back systems and wanted records ("Gesuche") in the
 * pipeline's DynamoDB table: load the sample data, add one by hand, edit one, delete some.
 */

/** Ids of records added by hand start with this; loading the sample data keeps them. */
const OWN_PREFIX = 'own-';
const ownId = (kind: 'tb' | 'w') => `${OWN_PREFIX}${kind}-${randomUUID().slice(0, 8)}`;

function failure(action: string, error: unknown): ActionResult<never> {
  if (isAwsError(error)) {
    console.error(`[action ${action}]`, error);
    return { ok: false, code: 'storage_unavailable' };
  }
  return actionFailure(action, error);
}

function revalidate() {
  revalidatePath('/takeback');
  revalidatePath('/wanted');
}

/**
 * Fill the organisation's take-back systems and wanted records with the sample data
 * (`src/pipeline/sample-data.ts`). Replaces the samples: deleted ones come back, edited ones go
 * back to the sample's values. Records added by hand stay as they are.
 */
export async function loadSampleResourcesAction(): Promise<ActionResult<{ takeback: number; wanted: number }>> {
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const [takeback, wanted] = await Promise.all([store.listTakebackSystems(pk), store.listWantedRecords(pk)]);
    const own = <T extends { id: string }>(records: T[]) => records.filter((record) => record.id.startsWith(OWN_PREFIX));
    await store.replaceResources(pk, [...SAMPLE_TAKEBACK, ...own(takeback)], [...SAMPLE_WANTED, ...own(wanted)]);
    revalidate();
    return { ok: true, data: { takeback: SAMPLE_TAKEBACK.length, wanted: SAMPLE_WANTED.length } };
  } catch (error) {
    return failure('loadSampleResources', error);
  }
}

// ---------------------------------------------------------------- edit

const Id = z.string().trim().min(1).max(128).regex(/^[\w-]+$/);
const Name = z.string().trim().min(1).max(200);
const Text = z.string().trim().min(1).max(2000);
const Names = z.array(Name).min(1).max(50);
const Amount = z.number().nonnegative().max(1e9);
const Unit = z.enum(CONCORE_UNITS);
const Classes = z.array(z.object({ code: z.string().trim().max(40).regex(PRODUCT_CLASS_CODE), label: Name.optional() })).min(1).max(50);
const Place = {
  street: Name.optional(),
  postal_code: z.string().trim().min(1).max(20).optional(),
  city: Name,
  country: z.string().regex(/^[A-Z]{2}$/),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
};

/** A take-back system as its form sends it: the whole editable part, absent where a field is empty. */
const TakebackInput = z.object({
  id: Id,
  name: Name,
  manufacturer: Name,
  description: Text.optional(),
  url: z.url({ protocol: /^https?$/ }).max(500).optional(),
  product_classes: Classes,
  locations: z.array(z.object({ name: Name, ...Place, pickup_radius_km: Amount.optional() })).max(50),
  accepts: z.object({
    own_products_only: z.boolean().optional(),
    materials: Names.optional(),
    conditions: Names.optional(),
    min_amount: z.object({ value: Amount, unit: Unit }).optional(),
    max_age_years: z.number().int().nonnegative().max(500).optional(),
    cost: z.enum(['free', 'fee', 'refund']).optional(),
    price: z.object({ eur: Amount, unit: Unit }).optional(),
    requirements: z.array(Text).min(1).max(50).optional(),
  }),
});

const Range = z
  .object({ min: Amount.optional(), max: Amount.optional() })
  .refine((range) => range.min === undefined || range.max === undefined || range.min <= range.max);

/** A wanted record as its form sends it: the whole editable part, absent where a field is empty. */
const WantedInput = z.object({
  id: Id,
  title: Name,
  description: Text.optional(),
  product_classes: Classes,
  amount: z.object({ value: Amount.positive(), unit: Unit, min: Amount.optional() }),
  dimensions: z.partialRecord(z.enum(DIMENSIONS), Range).optional(),
  materials: Names.optional(),
  manufacturers: Names.optional(),
  conditions: Names.optional(),
  min_year: z.number().int().min(1800).max(2200).optional(),
  location: z.object({ ...Place, radius_km: Amount.optional() }),
  needed_by: z.iso.date().optional(),
  max_price: Amount.optional(),
  requester: z.object({ name: Name, organisation: Name.optional() }),
  status: z.enum(WANTED_STATUS),
});

export type TakebackInput = z.input<typeof TakebackInput>;
export type WantedInput = z.input<typeof WantedInput>;

// ---------------------------------------------------------------- add

/** Add a take-back system a person typed in. It gets a new id, which the Panel opens next. */
export async function createTakebackAction(input: Omit<TakebackInput, 'id'>): Promise<ActionResult<{ id: string }>> {
  const parsed = TakebackInput.omit({ id: true }).safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const id = ownId('tb');
    await store.putTakebackSystem(pk, takebackSystem(compact({ ...parsed.data, id })));
    revalidate();
    return { ok: true, data: { id } };
  } catch (error) {
    return failure('createTakeback', error);
  }
}

/** Add a wanted record a person typed in; like `createTakebackAction`. */
export async function createWantedAction(input: Omit<WantedInput, 'id'>): Promise<ActionResult<{ id: string }>> {
  const parsed = WantedInput.omit({ id: true }).safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const id = ownId('w');
    await store.putWantedRecord(pk, wantedRecord(compact({ ...parsed.data, id, created_at: new Date().toISOString() })));
    revalidate();
    return { ok: true, data: { id } };
  } catch (error) {
    return failure('createWanted', error);
  }
}

/**
 * Save a person's changes to one take-back system. The form sends the whole editable part, so
 * what it leaves out is removed; the id and the free attributes stay. The last save wins.
 */
export async function updateTakebackAction(input: TakebackInput): Promise<ActionResult<{ id: string }>> {
  const parsed = TakebackInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { id, ...edit } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const stored = await store.getTakebackSystem(pk, id);
    if (!stored) return { ok: false, code: 'not_found' };
    await store.putTakebackSystem(pk, editTakebackSystem(stored, edit));
    revalidate();
    return { ok: true, data: { id } };
  } catch (error) {
    return failure('updateTakeback', error);
  }
}

/** Save a person's changes to one wanted record; like `updateTakebackAction`. */
export async function updateWantedAction(input: WantedInput): Promise<ActionResult<{ id: string }>> {
  const parsed = WantedInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { id, ...edit } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const stored = await store.getWantedRecord(pk, id);
    if (!stored) return { ok: false, code: 'not_found' };
    await store.putWantedRecord(pk, editWantedRecord(stored, edit));
    revalidate();
    return { ok: true, data: { id } };
  } catch (error) {
    return failure('updateWanted', error);
  }
}

// ---------------------------------------------------------------- delete

/**
 * The rows to delete, as the list's selection says it: some ids, or every record the list's
 * search (and status) finds, on every page, except some.
 */
const Selection = z.union([
  z.object({ ids: z.array(Id).min(1).max(1000) }),
  z.object({ all: z.literal(true), except: z.array(Id).max(1000), search: z.string().trim().max(200).optional(), status: z.enum(WANTED_STATUS).optional() }),
]);

export type ResourceSelection = z.input<typeof Selection>;

async function deleteSelected(kind: 'takeback' | 'wanted', input: ResourceSelection): Promise<ActionResult<{ deleted: number }>> {
  const parsed = Selection.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const selection = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    // "All" is resolved against the same search the list ran, so what goes is what the person saw counted.
    const text = 'all' in selection ? selection.search || undefined : undefined;
    const found =
      kind === 'takeback'
        ? searchTakeback(await store.listTakebackSystems(pk), { text }).map((hit) => hit.system.id)
        : searchWanted(await store.listWantedRecords(pk), { text, status: 'all' in selection ? selection.status : undefined }).map((hit) => hit.record.id);
    const wanted = new Set('all' in selection ? selection.except : selection.ids);
    const ids = found.filter((id) => ('all' in selection ? !wanted.has(id) : wanted.has(id)));
    await store.deleteResources(pk, kind, ids);
    revalidate();
    return { ok: true, data: { deleted: ids.length } };
  } catch (error) {
    return failure(kind === 'takeback' ? 'deleteTakeback' : 'deleteWanted', error);
  }
}

/** Delete take-back systems. Drafts are scored without them from then on; the sample data brings its own back. */
export async function deleteTakebackAction(input: ResourceSelection): Promise<ActionResult<{ deleted: number }>> {
  return deleteSelected('takeback', input);
}

/** Delete wanted records; like `deleteTakebackAction`. */
export async function deleteWantedAction(input: ResourceSelection): Promise<ActionResult<{ deleted: number }>> {
  return deleteSelected('wanted', input);
}
