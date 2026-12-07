import 'server-only';
import type { CreateClientConfig } from './generated/client.gen';
import { readConcoreConfig } from './config';
import { concoreFetch } from './fetch';

/**
 * Initial config of the generated SDK client (hey-api calls this once, via
 * `runtimeConfigPath` in openapi-ts.config.ts). Calling an SDK function needs no extra
 * options: base URL, headers and timeouts come from here.
 *
 * Without config the base URL is a placeholder: the generated client needs an absolute URL
 * to build its Request, and `concoreFetch` throws `ConcoreConfigError` before anything is sent.
 */
const NOT_CONFIGURED_ORIGIN = 'http://concore-not-configured.invalid';

export const createClientConfig: CreateClientConfig = (config) => {
  const result = readConcoreConfig();
  return {
    ...config,
    baseUrl: result.ok ? result.config.baseUrl : NOT_CONFIGURED_ORIGIN,
    fetch: concoreFetch,
  };
};
