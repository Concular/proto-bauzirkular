import 'server-only';
import { readConcoreConfig } from '@/server/concore/config';

/**
 * The ONLY place that reads the Auth0 environment variables. Used when `CONCORE_AUTH=auth0`.
 * Server-side only: never prefix them with NEXT_PUBLIC_.
 */
export interface Auth0Settings {
  /** Tenant domain, e.g. `concular-staging.eu.auth0.com`. */
  domain: string;
  clientId: string;
  clientSecret: string;
  /** 32+ random bytes, hex; encrypts the session cookie (`openssl rand -hex 32`). */
  secret: string;
  /** Where this prototype runs, e.g. `http://localhost:3000`. Auth0 must allow `<it>/auth/callback`. */
  appBaseUrl: string;
  /**
   * The Concore API audience in Auth0. Set → Concore gets the ACCESS token. Unset → it gets
   * the ID token, as concular-frontend does today.
   */
  audience: string | undefined;
}

export type Auth0SettingsResult =
  | { enabled: false }
  | { enabled: true; ok: true; settings: Auth0Settings }
  | { enabled: true; ok: false; problems: string[] };

const clean = (value: string | undefined) => (value ?? '').trim();

let cached: Auth0SettingsResult | undefined;

export function readAuth0Settings(): Auth0SettingsResult {
  if (cached) return cached;
  const concore = readConcoreConfig();
  if (!concore.ok || concore.config.auth !== 'auth0') return (cached = { enabled: false });

  const settings = {
    domain: clean(process.env.AUTH0_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    clientId: clean(process.env.AUTH0_CLIENT_ID),
    clientSecret: clean(process.env.AUTH0_CLIENT_SECRET),
    secret: clean(process.env.AUTH0_SECRET),
    appBaseUrl: clean(process.env.APP_BASE_URL).replace(/\/+$/, ''),
    audience: clean(process.env.AUTH0_AUDIENCE) || undefined,
  };
  const problems: string[] = [];
  if (!settings.domain) problems.push('AUTH0_DOMAIN is not set');
  if (!settings.clientId) problems.push('AUTH0_CLIENT_ID is not set');
  if (!settings.clientSecret) problems.push('AUTH0_CLIENT_SECRET is not set');
  if (settings.secret.length < 32) problems.push('AUTH0_SECRET must be at least 32 characters');
  if (!/^https?:\/\//.test(settings.appBaseUrl)) problems.push('APP_BASE_URL must start with http:// or https://');

  cached = problems.length > 0 ? { enabled: true, ok: false, problems } : { enabled: true, ok: true, settings };
  return cached;
}

/** Problems to show in the UI (variable names only). Empty when Auth0 is off or configured. */
export function auth0ConfigProblems(): string[] {
  const result = readAuth0Settings();
  return result.enabled && !result.ok ? result.problems : [];
}
