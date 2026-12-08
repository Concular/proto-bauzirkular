import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ProductScoresView } from '@/components/catalog/product-scores';
import { firstParam } from '@/lib/search-params';
import { getProductScores } from '@/server/queries/catalog-product';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ productId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('catalog'))('title') };
}

/** One product of Concore's catalogue: CPX, DGNB ZI, BBSR ZI and the GWP of one reference unit. */
export default async function CatalogProductPage({ params, searchParams }: Props) {
  const [{ productId }, query] = await Promise.all([params, searchParams]);
  const scores = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(productId)
    ? await getProductScores(productId, { certification: firstParam(query.certification), conformity: firstParam(query.conformity) })
    : null;
  if (!scores) notFound();
  return <ProductScoresView scores={scores} />;
}
