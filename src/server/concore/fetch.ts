import 'server-only';
import { getLocale } from 'next-intl/server';
import { DEFAULT_LOCALE } from '@/lib/locale';
import { getConcoreBearer, selectedOrganisationId } from '@/server/auth/session';
import { getConcoreConfig } from './config';
import { ConcoreAuthError } from './errors';

/** The request's UI language; the default outside a request (e.g. at build time). */
async function requestLocale(): Promise<string> {
  try {
    return await getLocale();
  } catch {
    return DEFAULT_LOCALE;
  }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The fetch every generated SDK call goes through (wired in `runtime-config.ts`). Adds the
 * auth and organisation headers, a timeout, and one log line per call. The API key or the
 * user's token is only ever added here, on the server.
 */
export async function concoreFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const config = getConcoreConfig(); // throws ConcoreConfigError when env vars are missing
  // The generated client always passes a Request; the signature matches `fetch` for its types.
  const request = input instanceof Request && !init ? input : new Request(input, init);

  const headers = request.headers;
  headers.delete('Authorization');
  headers.delete('X-API-Key');
  let organisationId = config.organisationId;
  if (config.auth === 'auth0') {
    // Signed-in mode: the user's own token; no session means no call.
    const token = await getConcoreBearer();
    if (!token) throw new ConcoreAuthError();
    headers.set('Authorization', `Bearer ${token}`);
    organisationId = (await selectedOrganisationId()) ?? organisationId;
  } else if (config.apiKey) {
    headers.set('X-API-Key', config.apiKey);
  }
  if (organisationId && !headers.has('X-Organisation')) headers.set('X-Organisation', organisationId);
  if (config.shopCode && !headers.has('X-Shop')) headers.set('X-Shop', config.shopCode);
  // Localised fields (labels, vocabularies) come back in the UI language.
  if (!headers.has('Accept-Language')) headers.set('Accept-Language', await requestLocale());

  const isRead = READ_METHODS.has(request.method);
  const timeout = AbortSignal.timeout(isRead ? config.readTimeoutMs : config.writeTimeoutMs);
  const signal = AbortSignal.any([request.signal, timeout]);

  const url = new URL(request.url);
  const target = `${request.method} ${url.pathname}${url.search}`;
  const started = Date.now();
  try {
    // Send the body as bytes rather than handing over the Request with its stream: on Amplify's
    // compute a bulk create got 422 "Field required", which fits a body that never arrived.
    const body = isRead ? undefined : await request.arrayBuffer();
    const response = await fetch(request.url, { method: request.method, headers, body: body && body.byteLength > 0 ? body : undefined, signal });
    console.info(`[concore] ${target} → ${response.status} (${Date.now() - started} ms)`);
    return response;
  } catch (error) {
    console.error(`[concore] ${target} → no response after ${Date.now() - started} ms:`, error);
    throw error;
  }
}
