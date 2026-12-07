import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ProductDetailView } from '@/components/products/product-detail';
import { listProductNotes } from '@/server/queries/product-notes';
import { getProduct } from '@/server/queries/products';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await getProduct((await params).id);
  return { title: product?.title ?? (await getTranslations('products'))('notFoundTitle') };
}

/**
 * PATTERN: a detail read. `notFound()` renders `not-found.tsx` for unknown ids and 404s.
 * The product comes from Concore, its notes from the prototype's own database (src/server/db).
 */
export default async function ProductPage({ params }: Props) {
  const product = await getProduct((await params).id);
  if (!product) notFound();
  const notes = await listProductNotes(product.id);
  return <ProductDetailView product={product} notes={notes} />;
}
