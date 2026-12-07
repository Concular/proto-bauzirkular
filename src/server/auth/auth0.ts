import 'server-only';
import { Auth0Client } from '@auth0/nextjs-auth0/server';
import { readAuth0Settings } from './config';

let client: Auth0Client | null | undefined;

/**
 * The Auth0 client, or `null` when the prototype runs with an API key (or Auth0 is not
 * configured; `ConfigNotice` names the missing variables). Created once per server process.
 *
 * Routes it mounts (through `src/middleware.ts`): `/auth/login`, `/auth/logout`, `/auth/callback`.
 */
export function getAuth0(): Auth0Client | null {
  if (client !== undefined) return client;
  const result = readAuth0Settings();
  if (!result.enabled || !result.ok) return (client = null);
  const { settings } = result;
  client = new Auth0Client({
    domain: settings.domain,
    clientId: settings.clientId,
    clientSecret: settings.clientSecret,
    secret: settings.secret,
    appBaseUrl: settings.appBaseUrl,
    authorizationParameters: {
      // offline_access: a refresh token, so Concore calls keep working past the first hour.
      scope: 'openid profile email offline_access',
      ...(settings.audience ? { audience: settings.audience } : {}),
    },
  });
  return client;
}

/** Whether Concore expects the access token (an audience is configured) instead of the ID token. */
export function sendsAccessToken(): boolean {
  const result = readAuth0Settings();
  return result.enabled && result.ok && result.settings.audience !== undefined;
}
