'use server';

import { cookies } from 'next/headers';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { ORGANISATION_COOKIE } from '@/server/auth/session';
import { getAccount } from '@/server/queries/account';

/**
 * Switches the organisation the signed-in user acts for. Only one of the user's own
 * organisations is accepted; Concore checks membership again on every call anyway.
 */
export async function selectOrganisationAction(organisationId: string): Promise<ActionResult<null>> {
  const parsed = z.uuid().safeParse(organisationId);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const account = await getAccount();
  if (!account) return { ok: false, code: 'unauthenticated' };
  if (!account.organisations.some((organisation) => organisation.id === parsed.data)) {
    return { ok: false, code: 'forbidden' };
  }
  (await cookies()).set(ORGANISATION_COOKIE, parsed.data, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30,
  });
  return { ok: true, data: null };
}
