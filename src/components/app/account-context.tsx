'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { Account } from '@/server/queries/account';

/** `{ mode: 'api_key' }`, or the signed-in account (null while Concore could not say who). */
export type AccountState = { mode: 'api_key' } | { mode: 'auth0'; account: Account | null };

const AccountContext = createContext<AccountState>({ mode: 'api_key' });

/** Filled by the root layout; read with `useAccount()` (e.g. by `AppHeader`). */
export function AccountProvider({ value, children }: { value: AccountState; children: ReactNode }) {
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountState {
  return useContext(AccountContext);
}
