'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Breadcrumb, Card, KeyValue } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import { formatDate } from '@/lib/format';
import type { ProductNote } from '@/server/queries/product-notes';
import type { ProductDetail } from '@/server/queries/products';
import { ProductNotes } from './product-notes';

export function ProductDetailView({ product, notes }: { product: ProductDetail; notes: ProductNote[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const facts = [
    { label: t('products.manufacturer'), value: product.manufacturer },
    { label: t('products.category'), value: product.category },
    { label: t('products.itemNumber'), value: product.itemNumber },
    { label: t('common.updated'), value: formatDate(product.updatedAt, locale) },
  ];

  return (
    <>
      <AppHeader title={product.title} primaryAction={{ label: t('nav.postDemand'), href: '/demands/new' }} />
      {/* relative: the scroll box contains absolute children (sr-only labels), else they stretch the window and it scrolls too. */}
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('nav.products'), href: '/' }, { label: product.title }]} />

        <div className="flex shrink-0 flex-wrap items-start gap-layout-gutter">
          {product.imageUrl && (
            // Plain <img>: product images come from many hosts, so next/image would need each one allowlisted.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={product.imageUrl}
              alt={product.title}
              className="w-full max-w-content-form-max-width rounded-lg border border-line-default bg-surface object-contain"
            />
          )}
          <Card appearance="outlined" title={t('common.details')} className="min-w-0 flex-1">
            <dl className="flex flex-col gap-gap-stack">
              {facts.map((fact) => (
                <KeyValue key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </dl>
          </Card>
        </div>

        {product.description && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('products.description')}</h2>
            <p className="typo-body-md whitespace-pre-line text-fg-default">{product.description}</p>
          </section>
        )}

        {product.properties.length > 0 && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('products.properties')}</h2>
            <dl className="flex flex-col gap-gap-cluster">
              {product.properties.map((property) => (
                <KeyValue
                  key={`${property.label}-${property.value}`}
                  label={property.label}
                  value={property.value}
                  orientation="horizontal"
                  size="sm"
                />
              ))}
            </dl>
          </section>
        )}

        <ProductNotes productId={product.id} notes={notes} />
      </main>
    </>
  );
}
