'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { useAccount } from '@/components/app/account-context';
import { UrlTable } from '@/components/app/url-table';
import { AppHeader } from '@/components/app/app-header';
import { formatDate } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import { PASSPORT_KIND_TONE, shortUuid } from '@/lib/passport';
import type { PassportRow } from '@/server/queries/passports';

export function PassportList({ passports, search }: { passports: Page<PassportRow>; search: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const owner = useOwnerLabel();

  return (
    <>
      <AppHeader title={t('passports.title')} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('passports.title')}
          page={passports}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/passports/${row.id}`)}
          search={{ value: search, placeholder: t('passports.searchPlaceholder') }}
          empty={{ icon: IconSearchOff, description: t('passports.empty') }}
          noMatch={t('passports.noMatch')}
          columns={[
            { id: 'name', header: t('passports.name'), value: (row) => row.name, subtitle: (row) => row.description, width: 320 },
            {
              id: 'kind',
              type: 'status',
              header: t('passports.kind'),
              value: (row) => t(`passports.kinds.${row.kind}`),
              status: (row) => chipStatus(PASSPORT_KIND_TONE[row.kind]),
            },
            { id: 'owner', header: t('passports.owner'), value: (row) => owner(row) },
            { id: 'blocks', header: t('passports.blocks'), value: (row) => row.blocks.join(', ') || undefined },
            { id: 'updated', header: t('passports.updated'), value: (row) => formatDate(row.updatedAt, locale) },
          ]}
        />
      </main>
    </>
  );
}

/**
 * Owner label: the organisation's name when it is one of the signed-in user's organisations,
 * else a short uuid; Concular's catalogue for catalogue passports; "unknown" otherwise.
 */
export function useOwnerLabel() {
  const t = useTranslations('passports.owners');
  const account = useAccount();
  const names = new Map(account.mode === 'auth0' ? (account.account?.organisations ?? []).map((o) => [o.id, o.name]) : []);
  return (row: Pick<PassportRow, 'owner' | 'ownerId'>) =>
    row.owner === 'org' && row.ownerId
      ? (names.get(row.ownerId) ?? shortUuid(row.ownerId))
      : row.owner === 'catalog'
        ? t('catalog')
        : t('unknown');
}
