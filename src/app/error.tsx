'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@bamboo/components';
import { IconDatabaseOff } from '@bamboo/icons';

/**
 * Error boundary for every page. Server errors arrive here without their message in
 * production (Next only passes a digest); the server log has the details.
 * `retry()` re-fetches the page from the server (Next 16).
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex flex-1 items-center justify-center p-layout-margin">
      <EmptyState
        type="error"
        icon={IconDatabaseOff}
        description={t('errorPage.description')}
        primaryAction={{ label: t('common.tryAgain'), onClick: () => retry() }}
        secondaryAction={{ label: t('common.goToStart'), href: '/' }}
      />
    </div>
  );
}
