'use client';

import { useTranslations } from 'next-intl';
import { HeaderDesktop, type HeaderDesktopProps } from '@bamboo/components';

/**
 * The page header inside the app shell: Bamboo `HeaderDesktop` with the navigation open (the
 * `AppShell` navigation is always there, so the header shows only the title and the page's
 * own actions) and a translated context-menu label. Language and account live in the
 * navigation's account menu, not here.
 */
export function AppHeader(props: HeaderDesktopProps) {
  const t = useTranslations('header');
  return <HeaderDesktop navigationOpen contextMenuLabel={t('moreActions')} {...props} />;
}
