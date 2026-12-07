import type messages from '../../messages/en.json';
import type { Locale } from '@/lib/locale';

/** Typed keys for `useTranslations` / `getTranslations`; `en.json` is the reference dictionary. */
declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
