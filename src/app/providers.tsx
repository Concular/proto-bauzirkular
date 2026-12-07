import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { AccountProvider, type AccountState } from '@/components/app/account-context';
import { ClientProviders } from './client-providers';

/**
 * Providers for the whole app:
 * - `NextIntlClientProvider` passes the locale and messages from src/i18n/request.ts to client
 *   components (`useTranslations`, `useLocale`);
 * - `AccountProvider` passes the signed-in account (Auth0 mode) to `useAccount()`.
 */
export function Providers({ account, children }: { account: AccountState; children: ReactNode }) {
  return (
    <NextIntlClientProvider>
      <AccountProvider value={account}>
        <ClientProviders>{children}</ClientProviders>
      </AccountProvider>
    </NextIntlClientProvider>
  );
}
