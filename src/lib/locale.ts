/**
 * The UI languages this prototype ships. Isomorphic: server and client code both use it.
 *
 * The current locale comes from next-intl: `useLocale()` in client components,
 * `await getLocale()` in Server Components (resolved in `src/i18n/request.ts`). Pass it to
 * the functions in `format.ts`.
 */

export const LOCALES = ['de', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'de';

/** Cookie the language switch sets (next-intl's default name). */
export const LOCALE_COOKIE = 'NEXT_LOCALE';

/** Full tags for `Intl.*` (same mapping as concular-frontend's `lib/ui-locale.ts`). */
const INTL_LOCALE: Record<Locale, string> = { de: 'de-DE', en: 'en-GB' };

/** `de` → `de-DE`, `en` → `en-GB`. */
export function intlLocale(locale: Locale = DEFAULT_LOCALE): string {
  return INTL_LOCALE[locale];
}

/** A supported locale from any language tag (`en-US` → `en`), or `undefined`. */
export function toLocale(value: string | null | undefined): Locale | undefined {
  const language = value?.trim().toLowerCase().split(/[-_]/)[0];
  return (LOCALES as readonly string[]).includes(language ?? '') ? (language as Locale) : undefined;
}
