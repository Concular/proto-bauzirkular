'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Table } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatDateTime } from '@/lib/format';
import { chipStatus, type Tone } from '@/lib/marketplace';
import type { CatalogDraftRow } from '@/server/queries/catalog-drafts';

export const catalogDraftTone = (state: CatalogDraftRow['state']): Tone =>
  state === 'committed' ? 'success' : state === 'committing' ? 'warning' : state === 'discarded' ? 'neutral' : 'primary';

/** The organisation's catalogue drafts, newest first; a row opens the draft. */
export function CatalogDraftList({ drafts }: { drafts: CatalogDraftRow[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const texts = useTableTexts();

  return (
    <>
      <AppHeader title={t('catalogDrafts.title')} primaryAction={{ label: t('catalogDrafts.new'), href: '/catalog-drafts/new' }} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <Table
          label={t('catalogDrafts.title')}
          className="min-h-0 flex-1"
          data={drafts}
          getRowId={(row) => row.id}
          rowLabel={(row) => row.name ?? t('catalogDrafts.unnamed')}
          onRowClick={(row) => router.push(`/catalog-drafts/${row.id}`)}
          empty={{ icon: IconSearchOff, description: t('catalogDrafts.empty'), action: { label: t('catalogDrafts.new'), href: '/catalog-drafts/new' } }}
          texts={texts}
          columns={[
            { id: 'name', header: t('catalog.name'), value: (row) => row.name ?? t('catalogDrafts.unnamed'), width: 360 },
            { id: 'kind', header: t('catalog.typeLabel'), value: (row) => t(`catalog.type.${row.kind}`), width: 140 },
            { id: 'state', type: 'status', header: t('common.status'), value: (row) => t(`pipeline.draftState.${row.state}`), status: (row) => chipStatus(catalogDraftTone(row.state)) },
            { id: 'unit', header: t('catalog.unit'), value: (row) => (row.referenceUnit ? t(`catalog.units.${row.referenceUnit as 'M'}`) : ''), width: 100 },
            { id: 'source', header: t('catalogDrafts.source'), value: (row) => (row.source ? t(`catalogDrafts.sources.${row.source}`) : ''), width: 160 },
            // Formatted here, not by the Table: its date cells are de-DE only.
            { id: 'updated', header: t('catalogDrafts.updated'), value: (row) => formatDateTime(row.updatedAt, locale), sortable: false, width: 200 },
          ]}
        />
      </main>
    </>
  );
}
