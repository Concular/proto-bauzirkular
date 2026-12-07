import 'server-only';
import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALE_COOKIE, toLocale, type Locale } from '@/lib/locale';

/**
 * next-intl request config (found by the plugin in next.config.ts). The locale is NOT in the
 * URL: it comes from the `NEXT_LOCALE` cookie (set by the language switch), else German. The
 * browser's `Accept-Language` is deliberately ignored: this prototype is German first.
 */
export default getRequestConfig(async () => {
  const locale = await resolveLocale();
  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});

async function resolveLocale(): Promise<Locale> {
  return toLocale((await cookies()).get(LOCALE_COOKIE)?.value) ?? DEFAULT_LOCALE;
}
