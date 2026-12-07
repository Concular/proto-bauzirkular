'use server';

import { cookies } from 'next/headers';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { LOCALE_COOKIE, LOCALES } from '@/lib/locale';

/** Sets the UI language. Next re-renders the current route because a cookie changed. */
export async function setLocaleAction(locale: string): Promise<ActionResult<null>> {
  const parsed = z.enum(LOCALES).safeParse(locale);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  (await cookies()).set(LOCALE_COOKIE, parsed.data, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  });
  return { ok: true, data: null };
}
