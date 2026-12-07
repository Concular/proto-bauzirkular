import 'server-only';
import { cache } from 'react';
import { wireNumber } from '@/lib/format';
import type { ListingState } from '@/lib/marketplace';
import { toPage, type Page } from '@/lib/paging';
import {
  ConcoreError,
  getListing,
  listListings,
  unwrap,
  type ListingDetailSchema,
  type ListingSchema,
} from '@/server/concore';

/** Listings: material the organisation offers for sale, with its variants. */

export const LISTINGS_PAGE_SIZE = 50;

export type ListingRow = {
  /** The listing's identity uuid (detail URLs use it). */
  id: string;
  productId: string;
  title: string;
  subtitle: string | undefined;
  imageUrl: string | undefined;
  state: ListingState;
  available: number | null;
  free: number | null;
  unit: string | undefined;
  priceGross: number | null;
  unsellable: boolean;
  /** Codes of what is missing before the listing can go live (`missing[]`). */
  missing: string[];
};

export type ListingVariant = {
  id: string;
  name: string;
  condition: string | undefined;
  priceMode: string;
  priceNet: number | null;
  priceGross: number | null;
  /** VAT as a rate: `0.19` = 19 %. */
  vatRate: number | null;
  available: number | null;
  free: number | null;
  locations: string[];
};

export type ListingDetail = ListingRow & {
  description: string | undefined;
  manufacturer: string | undefined;
  category: string | undefined;
  itemNumber: string | undefined;
  seller: string | undefined;
  availableFrom: string | undefined;
  publishedPlatforms: string[];
  images: string[];
  properties: { label: string; value: string }[];
  variants: ListingVariant[];
};

export async function listListingRows({
  search,
  state,
  page,
}: {
  search?: string;
  state?: ListingState;
  page: number;
}): Promise<Page<ListingRow>> {
  const result = await unwrap(
    'listListings',
    listListings({ query: { q: search || undefined, state, page, page_size: LISTINGS_PAGE_SIZE } }),
  );
  return toPage(result.items.map(toRow), result.count, page, LISTINGS_PAGE_SIZE);
}

/** Cached per request, so `generateMetadata` and the page share one fetch. */
export const getListingDetail = cache(loadListingDetail);

/** The listing, or `null` for an id that is not a uuid or a 404. */
async function loadListingDetail(id: string): Promise<ListingDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  let listing: ListingDetailSchema;
  try {
    listing = await unwrap('getListing', getListing({ path: { identity_uuid: id } }));
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  return {
    ...toRow(listing),
    description: listing.description ?? undefined,
    manufacturer: listing.manufacturer ?? undefined,
    category: listing.category_name ?? undefined,
    itemNumber: listing.item_number ?? undefined,
    seller: listing.seller_organisation_name ?? listing.business_unit_name ?? undefined,
    availableFrom: listing.available_from ?? undefined,
    publishedPlatforms: listing.published_platforms ?? [],
    images: listing.images ?? [],
    properties: (listing.properties ?? []).map(({ label, value }) => ({ label, value })),
    variants: (listing.variants ?? []).map((variant) => ({
      id: String(variant.id),
      name: variant.name ?? '',
      condition: variant.condition_name ?? undefined,
      priceMode: variant.price_mode ?? 'fixed',
      priceNet: wireNumber(variant.price_net),
      priceGross: wireNumber(variant.price_gross),
      vatRate: wireNumber(variant.vat_percentage),
      available: wireNumber(variant.amount_available),
      free: wireNumber(variant.free),
      locations: variant.locations ?? [],
    })),
  };
}

function toRow(listing: ListingSchema | ListingDetailSchema): ListingRow {
  const subtitle = [listing.manufacturer, listing.category_name].filter(Boolean).join(' · ');
  return {
    id: listing.identity_uuid,
    productId: String(listing.product_id),
    title: listing.title || `#${listing.product_id}`,
    subtitle: subtitle || undefined,
    imageUrl: listing.images?.[0],
    state: listing.state,
    available: wireNumber(listing.amount_available),
    free: wireNumber(listing.free),
    unit: listing.unit_code ?? undefined,
    priceGross: wireNumber(listing.price_gross),
    unsellable: listing.unsellable ?? false,
    missing: (listing.missing ?? []).map(String),
  };
}
