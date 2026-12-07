import 'server-only';
import { cache } from 'react';
import { wireNumber } from '@/lib/format';
import { MATCH_STATUS, type DemandStatus, type MatchStatus } from '@/lib/marketplace';
import { toPage, type Page } from '@/lib/paging';
import { ConcoreError, getDemand, listDemands, unwrap, type DemandSchema } from '@/server/concore';

/** Demands posted on the Marketplace (what buyers are looking for). */

export const DEMANDS_PAGE_SIZE = 50;

export type DemandRow = {
  id: string;
  name: string;
  status: DemandStatus;
  matchStatus: MatchStatus | undefined;
  amountMin: number | null;
  amountMax: number | null;
  unit: string | undefined;
  deliveryLocation: string | undefined;
  requiredBy: string | undefined;
  handledBy: string | undefined;
  createdAt: string;
};

export type DemandDetail = DemandRow & {
  details: string | undefined;
  category: string | undefined;
  targetPriceMin: number | null;
  targetPriceMax: number | null;
  currency: string | undefined;
  partialFulfillmentAllowed: boolean;
  matchCount: number | undefined;
  shopName: string;
  updatedAt: string;
};

export async function listDemandRows({
  search,
  status,
  page,
}: {
  search?: string;
  status?: DemandStatus;
  page: number;
}): Promise<Page<DemandRow>> {
  const result = await unwrap(
    'listDemands',
    listDemands({
      query: { q: search || undefined, status, page, page_size: DEMANDS_PAGE_SIZE, ordering: ['-created_at'] },
    }),
  );
  return toPage(result.items.map(toRow), result.count, page, DEMANDS_PAGE_SIZE);
}

/** Cached per request, so `generateMetadata` and the page share one fetch. */
export const getDemandDetail = cache(loadDemandDetail);

/** The demand, or `null` for a non-numeric id or a 404. */
async function loadDemandDetail(id: string): Promise<DemandDetail | null> {
  const demandId = Number(id);
  if (!Number.isInteger(demandId) || demandId <= 0) return null;
  let demand: DemandSchema;
  try {
    demand = await unwrap('getDemand', getDemand({ path: { demand_id: demandId } }));
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  return {
    ...toRow(demand),
    details: demand.details ?? undefined,
    category: demand.category?.name ?? undefined,
    targetPriceMin: wireNumber(demand.target_price_per_unit_min),
    targetPriceMax: wireNumber(demand.target_price_per_unit_max),
    currency: demand.currency ?? undefined,
    partialFulfillmentAllowed: demand.partial_fulfillment_allowed,
    matchCount: demand.match_count ?? undefined,
    shopName: demand.shop_name,
    updatedAt: demand.updated_at,
  };
}

function toRow(demand: DemandSchema): DemandRow {
  return {
    id: String(demand.id),
    name: demand.name || `#${demand.id}`,
    status: demand.status,
    matchStatus: MATCH_STATUS.is(demand.match_status) ? demand.match_status : undefined,
    amountMin: wireNumber(demand.user_amount_min),
    amountMax: wireNumber(demand.user_amount_max),
    unit: demand.user_amount_unit ?? undefined,
    deliveryLocation: demand.delivery_location ?? undefined,
    requiredBy: demand.required_by ?? undefined,
    handledBy: demand.handled_by ?? undefined,
    createdAt: demand.created_at,
  };
}
