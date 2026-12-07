import 'server-only';
import { cache } from 'react';
import { parseEntityIdQuery } from '@/lib/ids';
import {
  ConcoreError,
  getPlatformProducts,
  listPlatformProducts,
  unwrap,
  type PlatformExtraContentSchema,
  type PlatformProductSchema,
} from '@/server/concore';

/**
 * PATTERN: a read used by Server Components.
 *
 * Queries call the generated SDK, then map Concore's schema to a small, plain view model.
 * Pages pass that view model to client components as props, so it must be serializable, and
 * keeping it small keeps internal fields out of the browser.
 */

export const PRODUCTS_PAGE_SIZE = 25;

export type ProductSummary = {
  id: string;
  title: string;
  subtitle: string | undefined;
  imageUrl: string | undefined;
};

export type ProductDetail = ProductSummary & {
  manufacturer: string | undefined;
  category: string | undefined;
  itemNumber: string | undefined;
  description: string | undefined;
  properties: { label: string; value: string }[];
  updatedAt: string;
};

export type ProductPage = {
  items: ProductSummary[];
  count: number;
  page: number;
  pageCount: number;
};

export async function listProducts({ search, page }: { search?: string; page: number }): Promise<ProductPage> {
  // A bare id (`4711`, optionally after a `#`) looks a product up by id (exact match); anything else searches titles.
  const productId = search ? parseEntityIdQuery(search) : null;
  const result = await unwrap(
    'listPlatformProducts',
    listPlatformProducts({
      query: {
        product_id: productId ?? undefined,
        title__icontains: productId === null ? search || undefined : undefined,
        page,
        page_size: PRODUCTS_PAGE_SIZE,
      },
    }),
  );
  return {
    items: result.items.map(toSummary),
    count: result.count,
    page,
    pageCount: Math.max(1, Math.ceil(result.count / PRODUCTS_PAGE_SIZE)),
  };
}

/** Cached per request, so `generateMetadata` and the page share one fetch. */
export const getProduct = cache(loadProduct);

/** The product, or `null` when the id is not a number or Concore answers 404. */
async function loadProduct(id: string): Promise<ProductDetail | null> {
  const productId = Number(id);
  if (!Number.isInteger(productId) || productId <= 0) return null;

  let rows;
  try {
    rows = await unwrap('getPlatformProducts', getPlatformProducts({ path: { product_id: productId } }));
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  // The endpoint answers with a list (one row per platform); the first row is the product.
  const product = rows[0];
  if (!product) return null;

  return {
    ...toSummary(product),
    manufacturer: product.manufacturer ?? undefined,
    category: product.category_name ?? undefined,
    itemNumber: product.item_number ?? undefined,
    description: product.extra_content.description ?? undefined,
    properties: (product.extra_content.properties ?? []).map(({ label, value }) => ({ label, value })),
    updatedAt: product.updated_at,
  };
}

function toSummary(product: PlatformProductSchema): ProductSummary {
  const subtitle = [product.manufacturer, product.category_name].filter(Boolean).join(' · ');
  return {
    id: String(product.product_id),
    title: product.title,
    subtitle: subtitle || undefined,
    imageUrl: firstImageUrl(product.extra_content),
  };
}

function firstImageUrl(content: PlatformExtraContentSchema): string | undefined {
  for (const image of content.images ?? []) {
    const url = typeof image === 'string' ? image : image.active === false ? null : image.url;
    if (url) return url;
  }
  return undefined;
}
