import 'server-only';
import { cache } from 'react';
import { wireNumber } from '@/lib/format';
import {
  ALLOCATION_STATUS,
  DELIVERY_METHOD,
  type AllocationStatus,
  type DeliveryMethod,
  type PurchaseRequestStatus,
} from '@/lib/marketplace';
import { toPage, type Page } from '@/lib/paging';
import {
  ConcoreError,
  getPurchaseRequest,
  listPurchaseRequestItems,
  listPurchaseRequests,
  unwrap,
  type PurchaseRequestItemSchema,
  type PurchaseRequestSchema,
} from '@/server/concore';

/** Purchase requests: what buyers asked to buy from listings. */

export const PURCHASE_REQUESTS_PAGE_SIZE = 50;

export type PurchaseRequestRow = {
  id: string;
  customer: string;
  company: string | undefined;
  status: PurchaseRequestStatus;
  allocation: AllocationStatus | undefined;
  positions: number;
  totalNet: number | null;
  hasOpenPrices: boolean;
  deliveryMethod: DeliveryMethod | undefined;
  createdAt: string;
};

export type PurchaseRequestPosition = {
  id: string;
  product: string;
  variant: string;
  condition: string | undefined;
  requested: number | null;
  approved: number | null;
  allocated: number | null;
  unit: string | undefined;
  priceNet: number | null;
  totalNet: number | null;
  priceMode: string;
  /** The listing this position came from, for a link. */
  productId: string;
};

export type PurchaseRequestDetail = PurchaseRequestRow & {
  email: string;
  deliveryAddress: string;
  notes: string | undefined;
  handledBy: string | undefined;
  rejectReason: string | undefined;
  cancelReason: string | undefined;
  acceptedTotalNet: number | null;
  adjustmentNet: number | null;
  shopName: string;
  updatedAt: string;
  items: PurchaseRequestPosition[];
};

export async function listPurchaseRequestRows({
  search,
  status,
  page,
}: {
  search?: string;
  status?: PurchaseRequestStatus;
  page: number;
}): Promise<Page<PurchaseRequestRow>> {
  const result = await unwrap(
    'listPurchaseRequests',
    listPurchaseRequests({
      query: {
        q: search || undefined,
        status,
        page,
        page_size: PURCHASE_REQUESTS_PAGE_SIZE,
        ordering: ['-created_at'],
      },
    }),
  );
  return toPage(result.items.map(toRow), result.count, page, PURCHASE_REQUESTS_PAGE_SIZE);
}

/** Cached per request, so `generateMetadata` and the page share one fetch. */
export const getPurchaseRequestDetail = cache(loadPurchaseRequestDetail);

/** The request with its positions, or `null` for a non-numeric id or a 404. */
async function loadPurchaseRequestDetail(id: string): Promise<PurchaseRequestDetail | null> {
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) return null;
  let request: PurchaseRequestSchema;
  let items: PurchaseRequestItemSchema[];
  try {
    [request, items] = await Promise.all([
      unwrap('getPurchaseRequest', getPurchaseRequest({ path: { request_id: requestId } })),
      unwrap('listPurchaseRequestItems', listPurchaseRequestItems({ path: { request_id: requestId } })),
    ]);
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  return {
    ...toRow(request),
    email: request.customer_email,
    deliveryAddress: request.delivery_address,
    notes: request.notes ?? undefined,
    handledBy: request.handled_by ?? undefined,
    rejectReason: request.reject_reason ?? undefined,
    cancelReason: request.cancel_reason ?? undefined,
    acceptedTotalNet: wireNumber(request.accepted_total_value_net),
    adjustmentNet: wireNumber(request.adjustment_value_net),
    shopName: request.shop_name,
    updatedAt: request.updated_at,
    items: items.map(toPosition),
  };
}

function toRow(request: PurchaseRequestSchema): PurchaseRequestRow {
  return {
    id: String(request.id),
    customer: request.customer_name,
    company: request.customer_company ?? request.buyer_organisation_name ?? undefined,
    status: request.status,
    allocation: ALLOCATION_STATUS.is(request.allocation_status) ? request.allocation_status : undefined,
    positions: request.distinct_positions,
    totalNet: wireNumber(request.total_value_net),
    hasOpenPrices: request.has_open_prices,
    deliveryMethod: DELIVERY_METHOD.is(request.delivery_method) ? request.delivery_method : undefined,
    createdAt: request.created_at,
  };
}

function toPosition(item: PurchaseRequestItemSchema): PurchaseRequestPosition {
  return {
    id: String(item.id),
    product: item.product_base_name,
    variant: item.variant_name ?? '',
    condition: item.condition_name ?? undefined,
    requested: wireNumber(item.requested_amount),
    approved: wireNumber(item.approved_amount),
    allocated: wireNumber(item.allocated_amount),
    unit: item.unit_code ?? undefined,
    priceNet: wireNumber(item.accepted_price_net ?? item.price_net_at_request),
    totalNet: wireNumber(item.total_position_accepted_value_net ?? item.total_position_value_net),
    priceMode: item.price_mode ?? 'fixed',
    productId: String(item.product_id),
  };
}
