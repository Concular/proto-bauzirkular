import 'server-only';
import { ConcoreConfigError } from './errors';

/**
 * The ONLY place that reads the Concore environment variables. Parsed once per server
 * process. Every variable is referenced by its full name so `grep process.env.CONCORE_`
 * finds all of them (handy for hosting env allowlists).
 */

/**
 * How the prototype authenticates to Concore:
 * - `api_key`: one organisation-bound key for every visitor (`X-API-Key`). No sign-in.
 * - `auth0`: every visitor signs in with Auth0 and Concore is called with THEIR token
 *   (`Authorization: Bearer`). Auth0 settings live in `src/server/auth/config.ts`.
 */
export type ConcoreAuthMode = 'api_key' | 'auth0';

export interface ConcoreConfig {
  /** Concore origin without trailing slash, e.g. `https://concore.staging.concular.com`. */
  baseUrl: string;
  auth: ConcoreAuthMode;
  /** Organisation-bound V2 API key, sent as `X-API-Key`. Only in `api_key` mode. */
  apiKey: string | undefined;
  /**
   * Sent as `X-Organisation`. For API-key callers the key decides the organisation. In `auth0`
   * mode this is only the default until the user picks one of their organisations.
   */
  organisationId: string | undefined;
  /** Optional shop code, sent as `X-Shop` on every request that doesn't set its own. */
  shopCode: string | undefined;
  readTimeoutMs: number;
  writeTimeoutMs: number;
}

export type ConcoreConfigResult = { ok: true; config: ConcoreConfig } | { ok: false; problems: string[] };

const DEFAULT_READ_TIMEOUT_MS = 10_000;
// A write gets longer: a timed-out write may still have landed.
const DEFAULT_WRITE_TIMEOUT_MS = 25_000;

const clean = (value: string | undefined) => (value ?? '').trim();

function parseTimeout(name: string, value: string | undefined, fallback: number, problems: string[]) {
  if (!clean(value)) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    problems.push(`${name} must be a whole number of milliseconds`);
    return fallback;
  }
  return parsed;
}

function parse(): ConcoreConfigResult {
  const problems: string[] = [];
  const baseUrl = clean(process.env.CONCORE_API_BASE_URL).replace(/\/+$/, '');
  const authValue = clean(process.env.CONCORE_AUTH) || 'api_key';
  const apiKey = clean(process.env.CONCORE_API_KEY) || undefined;
  const organisationId = clean(process.env.CONCORE_ORGANISATION_ID) || undefined;
  const shopCode = clean(process.env.CONCORE_SHOP) || undefined;

  // No defaults on purpose: a missing variable must never silently mean "production".
  if (!baseUrl) problems.push('CONCORE_API_BASE_URL is not set');
  else if (!/^https?:\/\//.test(baseUrl)) problems.push('CONCORE_API_BASE_URL must start with http:// or https://');
  else if (/\/api\/v\d/.test(baseUrl)) problems.push('CONCORE_API_BASE_URL must be the origin only, without /api/v2');
  const auth: ConcoreAuthMode = authValue === 'auth0' ? 'auth0' : 'api_key';
  if (authValue !== 'api_key' && authValue !== 'auth0') problems.push('CONCORE_AUTH must be api_key or auth0');
  if (auth === 'api_key') {
    if (!apiKey) problems.push('CONCORE_API_KEY is not set');
    if (!organisationId) problems.push('CONCORE_ORGANISATION_ID is not set');
  }

  const readTimeoutMs = parseTimeout(
    'CONCORE_READ_TIMEOUT_MS',
    process.env.CONCORE_READ_TIMEOUT_MS,
    DEFAULT_READ_TIMEOUT_MS,
    problems,
  );
  const writeTimeoutMs = parseTimeout(
    'CONCORE_WRITE_TIMEOUT_MS',
    process.env.CONCORE_WRITE_TIMEOUT_MS,
    DEFAULT_WRITE_TIMEOUT_MS,
    problems,
  );

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, config: { baseUrl, auth, apiKey, organisationId, shopCode, readTimeoutMs, writeTimeoutMs } };
}

let cached: ConcoreConfigResult | undefined;

/** The parsed config or the list of problems. Never throws. */
export function readConcoreConfig(): ConcoreConfigResult {
  cached ??= parse();
  return cached;
}

/** The validated config. Throws `ConcoreConfigError` naming every missing or invalid variable. */
export function getConcoreConfig(): ConcoreConfig {
  const result = readConcoreConfig();
  if (!result.ok) throw new ConcoreConfigError(result.problems);
  return result.config;
}

/** Problems to show in the UI (variable names only, never values). Empty when configured. */
export function concoreConfigProblems(): string[] {
  const result = readConcoreConfig();
  return result.ok ? [] : result.problems;
}

/** Called once at server start (instrumentation.ts). Logs, never throws, so the app still boots. */
export function reportConcoreConfig(): void {
  const problems = concoreConfigProblems();
  if (problems.length > 0) console.error(new ConcoreConfigError(problems).message);
}
