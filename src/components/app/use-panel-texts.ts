'use client';

import { useTranslations } from 'next-intl';
import type { PanelTexts } from '@bamboo/components';

/** Bamboo `Panel` header button names in the UI language (Bamboo's defaults are German only). */
export function usePanelTexts(): PanelTexts {
  const t = useTranslations('panel');
  return {
    more: t('more'),
    collapse: t('collapse'),
    expand: t('expand'),
    maximize: t('maximize'),
    restore: t('restore'),
    close: t('close'),
    move: t('move'),
  };
}
