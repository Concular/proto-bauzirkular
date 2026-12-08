'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useToast } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { useActionMessages } from '@/components/app/use-action-messages';
import { formatAmount, formatDateTime, formatIndicator, formatScore } from '@/lib/format';
import type { Page } from '@/lib/paging';
import { syncCatalogAction } from '@/server/actions/catalog';
import type { CatalogRow, CatalogSyncStatus } from '@/server/queries/catalog';

/**
 * The synced product catalogue: Concore's building products and components as this prototype
 * holds them for searching. The header says how fresh the copy is and starts a sync.
 */
export function CatalogView({ page, sync, search, type }: { page: Page<CatalogRow>; sync: CatalogSyncStatus; search: string; type: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = useActionMessages();
  const [syncing, startSync] = useTransition();

  const runSync = () =>
    startSync(async () => {
      try {
        const result = await syncCatalogAction();
        if (result.ok) showToast({ type: 'success', message: t('catalog.synced', result.data) });
        else showToast({ type: 'error', message: result.code === 'transition_not_allowed' ? t('catalog.syncRunning') : failure(result.code) });
      } catch {
        showToast({ type: 'error', message: failure('unavailable') });
      }
      router.refresh();
    });

  const freshness = syncing
    ? t('catalog.syncing')
    : !sync
      ? t('catalog.neverSynced')
      : sync.status === 'complete'
        ? t('catalog.syncedAt', { date: formatDateTime(sync.finishedAt ?? sync.startedAt, locale) })
        : sync.status === 'running'
          ? t('catalog.syncRunning')
          : t('catalog.syncFailed', { date: formatDateTime(sync.finishedAt ?? sync.startedAt, locale) });

  return (
    <>
      <AppHeader title={t('catalog.title')} primaryAction={{ label: t('catalog.sync'), onClick: syncing ? undefined : runSync }}>
        <span className="typo-body-sm text-fg-subtle">{freshness}</span>
      </AppHeader>
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('catalog.title')}
          page={page}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/catalog/${row.id}`)}
          search={{ value: search, placeholder: t('catalog.searchPlaceholder') }}
          status={{
            value: type,
            label: t('catalog.typeFilter'),
            allLabel: t('catalog.type.all'),
            options: [
              { value: 'PRODUCT', label: t('catalog.type.PRODUCT') },
              { value: 'COMPONENT', label: t('catalog.type.COMPONENT') },
            ],
          }}
          empty={{ icon: IconSearchOff, description: sync ? t('catalog.empty') : t('catalog.emptyNeverSynced') }}
          noMatch={t('catalog.noMatch')}
          columns={[
            { id: 'name', header: t('catalog.name'), value: (row) => row.name, width: 360 },
            { id: 'type', header: t('catalog.typeLabel'), value: (row) => t(`catalog.type.${row.type}`), width: 140 },
            { id: 'din', header: t('catalog.din'), value: (row) => [row.dinNumber, row.dinName].filter(Boolean).join(' '), width: 260 },
            { id: 'unit', header: t('catalog.unit'), value: (row) => (row.referenceUnit ? t(`catalog.units.${row.referenceUnit as 'M'}`) : ''), width: 100 },
            // Formatted here, not by the Table: its number cells are de-DE only.
            { id: 'lifeSpan', header: t('catalog.lifeSpan'), value: (row) => (row.lifeSpan === undefined ? '' : formatAmount(row.lifeSpan, 0, locale)), width: 140 },
            { id: 'gwp', header: t('catalog.gwp'), value: (row) => (row.gwp === undefined ? '' : `${formatIndicator(row.gwp, locale)} ${row.gwpUnit ?? ''}`.trim()), width: 160 },
            { id: 'cpx', header: t('catalog.cpx'), value: (row) => (row.cpx === undefined ? '' : formatScore(row.cpx, 2, locale)), width: 100 },
            { id: 'rp', header: t('catalog.rp'), value: (row) => (row.rp === undefined ? '' : formatScore(row.rp, 1, locale)), width: 110 },
            { id: 'zp', header: t('catalog.zp'), value: (row) => (row.zp === undefined ? '' : formatScore(row.zp, 1, locale)), width: 110 },
            { id: 'contents', header: t('catalog.contents'), value: (row) => (row.type === 'COMPONENT' ? row.parts : row.materials).join(', '), width: 360 },
          ]}
        />
      </main>
    </>
  );
}
