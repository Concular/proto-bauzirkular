'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Tabs } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import type { BuildingDashboard } from '@/server/queries/dashboard';
import { DashboardOverview } from './dashboard-overview';
import { ScoringSettingsView } from './scoring-settings';

export type DashboardTab = 'overview' | 'scoring';

/**
 * A building's start page: its base numbers, and the scoring method with settings to try and
 * save. The tab is in the URL (`?view=scoring`), so each has its own link.
 */
export function DashboardView({ building, data, tab }: { building: { id: string; name: string }; data: BuildingDashboard; tab: DashboardTab }) {
  const t = useTranslations('dashboard');
  const router = useRouter();
  const pathname = usePathname();

  return (
    <>
      <AppHeader title={`${t('title')} · ${building.name}`} />
      {/* relative: the scroll box contains absolute children (sr-only labels), else they stretch the window and it scrolls too. */}
      <main className="relative flex min-h-0 flex-1 flex-col gap-gap-stack overflow-y-auto p-layout-margin">
        <Tabs<DashboardTab>
          label={t('tabs.label')}
          value={tab}
          onChange={(value) => router.replace(value === 'overview' ? pathname : `${pathname}?view=${value}`, { scroll: false })}
          items={[
            { value: 'overview', label: t('tabs.overview') },
            { value: 'scoring', label: t('tabs.scoring') },
          ]}
        />
        {tab === 'overview' ? <DashboardOverview buildingId={building.id} data={data} /> : <ScoringSettingsView data={data} />}
      </main>
    </>
  );
}
