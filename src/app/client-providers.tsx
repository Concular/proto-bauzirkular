'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ToastProvider } from '@bamboo/components';

/** Client-side providers. `useToast()` works anywhere below. */
export function ClientProviders({ children }: { children: ReactNode }) {
  const t = useTranslations('common');
  return <ToastProvider closeLabel={t('close')}>{children}</ToastProvider>;
}
