import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { AccountState } from '@/components/app/account-context';
import { AppShell } from '@/components/app/app-shell';
import { ConfigNotice } from '@/components/config-notice';
import { getAuth0 } from '@/server/auth/auth0';
import { getAccount } from '@/server/queries/account';
import { listBuildings, type BuildingOption } from '@/server/queries/buildings';
import { Providers } from './providers';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return {
    title: { default: t('title'), template: `%s · ${t('title')}` },
    description: t('description'),
  };
}

/**
 * Bamboo modes are attributes on <html>:
 *   data-theme    light | dark | light-contrast | dark-contrast
 *   data-density  comfortable | compact
 *   data-pointer  mouse | touch (optional; follows `pointer: coarse` when absent)
 * The body is a full-height column so lists (ResourceList, Table) can scroll inside it.
 * `lang` follows the UI language (src/i18n/request.ts).
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const account: AccountState = getAuth0() ? { mode: 'auth0', account: await getAccount() } : { mode: 'api_key' };
  return (
    <html lang={locale} data-theme="light" data-density="compact">
      <body className="flex h-dvh flex-col">
        <Providers account={account}>
          <ConfigNotice />
          <AppShell buildings={await shellBuildings()}>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}

/**
 * The buildings for the shell's switcher. A layout has no error boundary of its own, so when
 * Concore cannot be reached the shell renders without buildings and the page reports the error.
 */
async function shellBuildings(): Promise<BuildingOption[]> {
  try {
    return await listBuildings();
  } catch {
    return [];
  }
}
