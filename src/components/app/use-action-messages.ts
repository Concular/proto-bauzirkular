'use client';

import { useTranslations } from 'next-intl';
import type { ActionFailureCode, ActionResult } from '@/lib/action-result';

/**
 * Turns a server function's failure into words in the UI language: the failure code into
 * `actionFailure.<code>`, a field error key into `validation.<key>` (unknown keys fall back
 * to a generic message, so a zod default never shows untranslated).
 */
export function useActionMessages() {
  const t = useTranslations();
  type Key = Parameters<typeof t>[0];

  const failure = (code: ActionFailureCode) => t(`actionFailure.${code}`);

  const fieldError = <T,>(state: ActionResult<T> | null, field: string): string | undefined => {
    const key = state && !state.ok ? state.fieldErrors?.[field]?.[0] : undefined;
    if (!key) return undefined;
    const full = `validation.${key}` as Key;
    return t.has(full) ? t(full) : t('validation.invalidValue');
  };

  return { failure, fieldError };
}
