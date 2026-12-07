'use client';

import { useTranslations } from 'next-intl';
import { EmptyState } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';

export default function NotFound() {
  const t = useTranslations();
  return (
    <div className="flex flex-1 items-center justify-center p-layout-margin">
      <EmptyState
        icon={IconSearchOff}
        description={t('notFound.description')}
        primaryAction={{ label: t('common.goToStart'), href: '/' }}
      />
    </div>
  );
}
