import 'server-only';
import { cookies } from 'next/headers';
import { getAuth0, sendsAccessToken } from './auth0';

/** Cookie holding the organisation the signed-in user acts for (`X-Organisation`). */
export const ORGANISATION_COOKIE = 'concore_org';

/**
 * The bearer token to send to Concore for the signed-in user, or `null` without a session.
 * Refreshes an expired token first (`getAccessToken` uses the refresh token). Never send this
 * to the browser.
 */
export async function getConcoreBearer(): Promise<string | null> {
  const auth0 = getAuth0();
  if (!auth0) return null;
  const session = await auth0.getSession();
  if (!session) return null;
  try {
    const { token } = await auth0.getAccessToken();
    if (sendsAccessToken()) return token;
  } catch (error) {
    // No refresh token or the refresh failed: fall back to what the session holds; Concore
    // answers 401 if it has expired, which the UI turns into "sign in again".
    console.warn('[auth] token refresh failed:', error instanceof Error ? error.message : error);
  }
  const fresh = (await auth0.getSession()) ?? session;
  return sendsAccessToken() ? fresh.tokenSet.accessToken : (fresh.tokenSet.idToken ?? null);
}

/** The organisation the user picked (cookie), or `undefined`. Validated against their list on read. */
export async function selectedOrganisationId(): Promise<string | undefined> {
  try {
    return (await cookies()).get(ORGANISATION_COOKIE)?.value || undefined;
  } catch {
    return undefined; // outside a request
  }
}
