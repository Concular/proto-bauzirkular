'use client';

import Form from 'next/form';
import { useTranslations } from 'next-intl';
import { Button, InputField, ResourceList } from '@bamboo/components';
import { IconChevronLeft, IconChevronRight, IconSearch, IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { toSearch } from '@/lib/search-params';
import type { ProductPage } from '@/server/queries/products';

/**
 * Client view for the product list. Client because Bamboo props take icons and callbacks,
 * which a Server Component cannot pass. The `import type` above is erased at build time,
 * so no server code reaches the browser.
 */
export function ProductList({ products, search }: { products: ProductPage; search: string }) {
  const t = useTranslations();
  const { items, count, page, pageCount } = products;
  const pageHref = (target: number) => `/${toSearch({ q: search, page: target > 1 ? target : undefined })}`;

  return (
    <>
      <AppHeader title={t('products.title')} primaryAction={{ label: t('nav.postDemand'), href: '/demands/new' }} />
      <main className="flex min-h-0 flex-1 flex-col gap-gap-stack p-layout-margin">
        <Form action="/" className="flex max-w-content-form-max-width items-end gap-gap-group">
          <InputField
            label={t('products.searchLabel')}
            hideLabel
            type="search"
            name="q"
            defaultValue={search}
            placeholder={t('products.searchPlaceholder')}
            iconLeft={IconSearch}
            className="flex-1"
          />
          <Button type="submit" variant="tertiary">
            {t('common.search')}
          </Button>
        </Form>

        <ResourceList
          label={t('products.title')}
          header={t('products.count', { count })}
          headerActions={
            pageCount > 1 && (
              <div className="flex items-center gap-gap-cluster">
                <span className="typo-body-sm text-fg-subtle">{t('common.pageOf', { page, pageCount })}</span>
                <Button
                  size="s"
                  variant="ghost"
                  iconLeft={IconChevronLeft}
                  href={page > 1 ? pageHref(page - 1) : undefined}
                  disabled={page <= 1}
                >
                  {t('common.previous')}
                </Button>
                <Button
                  size="s"
                  variant="ghost"
                  iconRight={IconChevronRight}
                  href={page < pageCount ? pageHref(page + 1) : undefined}
                  disabled={page >= pageCount}
                >
                  {t('common.next')}
                </Button>
              </div>
            )
          }
          showImages
          items={items.map((product) => ({
            id: product.id,
            title: product.title,
            subtitle: product.subtitle,
            image: product.imageUrl ? { src: product.imageUrl, alt: '' } : undefined,
            href: `/products/${product.id}`,
          }))}
          empty={{
            icon: IconSearchOff,
            description: search ? t('products.noMatch', { search }) : t('products.empty'),
            action: search ? { label: t('products.clearSearch'), href: '/' } : undefined,
          }}
          className="flex-1 border border-line-default"
        />
      </main>
    </>
  );
}
