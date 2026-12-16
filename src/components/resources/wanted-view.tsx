'use client';

import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { SidePanelLayout } from '@/components/pipeline/side-panel-layout';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { amountRange, formatDate, formatMoney, formatQuantity } from '@/lib/format';
import { chipStatus, type Tone } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import { WANTED_STATUS, type WantedStatus } from '@/pipeline/wanted';
import type { WantedDetail, WantedRow } from '@/server/queries/resources';
import { useLoadSamples } from './use-load-samples';
import { NEW_RECORD, useResourceList } from './use-resource-list';
import { WantedPanel } from './wanted-panel';

const STATUS_TONE: Record<WantedStatus, Tone> = { open: 'success', reserved: 'warning', closed: 'neutral' };

/**
 * Wanted records ("Gesuche"): what someone is trying to buy, how much, in which dimensions and
 * where. Sample data that drafts are matched against; the header loads it. A row opens its edit
 * form in the Panel (`?open=<id>`); selected rows can be deleted.
 */
export function WantedView({
  page,
  search,
  status,
  open,
  creating,
}: {
  page: Page<WantedRow>;
  search: string;
  status: string;
  /** The record in the Panel, loaded by the page for `?open=`. */
  open: WantedDetail | null;
  /** `?open=new`: the Panel holds the empty form of a new record. */
  creating: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { unit } = usePipelineMessages();
  const samples = useLoadSamples();
  const list = useResourceList<WantedRow>({ kind: 'wanted', search, status, page: page.page, openId: creating ? NEW_RECORD : open?.id, nameOf: (row) => row.title });

  const amount = (row: WantedRow) => {
    const wanted = formatQuantity(row.amount, unit(row.unit), locale);
    return row.minAmount === undefined ? wanted : t('wanted.amountFrom', { amount: wanted, min: formatQuantity(row.minAmount, unit(row.unit), locale) });
  };

  return (
    <>
      <AppHeader title={t('wanted.title')} primaryAction={{ label: t('wanted.add'), onClick: list.create }} secondaryAction={samples.action}>
        <span className="typo-body-sm text-fg-subtle">{samples.hint}</span>
      </AppHeader>
      <SidePanelLayout
        maximized={list.maximized}
        panel={
          (open || creating) && (
            <WantedPanel
              // Another record, or the same one saved: start the form from it again.
              key={open ? JSON.stringify(open) : NEW_RECORD}
              record={open}
              maximized={list.maximized}
              onMaximizedChange={list.setMaximized}
              onClose={list.close}
              onDelete={() => open && list.askDelete({ id: open.id, name: open.title })}
              onCreated={list.created}
            />
          )
        }
      >
        <UrlTable
          label={t('wanted.title')}
          page={page}
          getRowId={(row) => row.id}
          onRowClick={list.open}
          rowActions={list.rowActions}
          bulkActions={list.bulkActions}
          params={{ open: creating ? NEW_RECORD : open?.id }}
          search={{ value: search, placeholder: t('wanted.searchPlaceholder') }}
          status={{ value: status, options: WANTED_STATUS.map((value) => ({ value, label: t(`wanted.statuses.${value}`) })) }}
          empty={{ icon: IconSearchOff, description: t('wanted.empty') }}
          noMatch={t('wanted.noMatch')}
          columns={[
            { id: 'title', header: t('wanted.name'), value: (row) => row.title, subtitle: (row) => row.description || undefined, width: 360 },
            { id: 'status', type: 'status', header: t('wanted.status'), value: (row) => t(`wanted.statuses.${row.status}`), status: (row) => chipStatus(STATUS_TONE[row.status]), width: 140 },
            { id: 'classes', header: t('resources.classes'), value: (row) => row.classes.map((entry) => [entry.code, entry.label].filter(Boolean).join(' ')).join(', '), width: 260 },
            // Formatted here, not by the Table: its number cells are de-DE only.
            { id: 'amount', header: t('wanted.amount'), value: amount, width: 200 },
            {
              id: 'dimensions',
              header: t('wanted.dimensions'),
              value: (row) => row.dimensions.map((entry) => `${t(`wanted.dimension.${entry.dimension}`)} ${amountRange(entry.min, entry.max, 0, locale) ?? ''}`).join(' · '),
              width: 220,
            },
            { id: 'requirements', header: t('wanted.requirements'), value: (row) => [row.materials.join(', '), row.conditions.join(', ')].filter(Boolean).join(' · '), width: 320 },
            {
              id: 'place',
              header: t('wanted.place'),
              value: (row) =>
                row.radiusKm === undefined
                  ? t('wanted.placeValue', { postalCode: row.postalCode ?? '', city: row.city })
                  : t('wanted.placeRadius', { postalCode: row.postalCode ?? '', city: row.city, km: row.radiusKm }),
              width: 280,
            },
            { id: 'neededBy', header: t('wanted.neededBy'), value: (row) => (row.neededBy ? formatDate(row.neededBy, locale) : ''), width: 140 },
            { id: 'maxPrice', header: t('wanted.maxPrice'), value: (row) => (row.maxPrice === undefined ? '' : formatMoney(row.maxPrice, {}, locale)), width: 200 },
            { id: 'requester', header: t('wanted.requester'), value: (row) => row.requester, width: 280 },
          ]}
        />
      </SidePanelLayout>
      {list.confirmDelete}
    </>
  );
}
