import 'server-only';
import type { ActionFailureCode } from '@/lib/action-result';
import { readConcoreConfig } from './config';
import { ConcoreAuthError, ConcoreError } from './errors';

/** Map any error from a Concore call to the fixed code a server function may return. */
export function failureCodeFor(error: unknown): ActionFailureCode {
  if (error instanceof ConcoreAuthError) return 'unauthenticated';
  if (error instanceof ConcoreError) {
    if (error.status === 404) return 'not_found';
    if (error.status === 400 || error.status === 409 || error.status === 422) return 'rejected';
    if (error.status === 401) {
      // With a user token a 401 means the session ended; with the API key it is a key problem.
      const config = readConcoreConfig();
      return config.ok && config.config.auth === 'auth0' ? 'unauthenticated' : 'forbidden';
    }
    if (error.status === 403) return 'forbidden';
  }
  return 'unavailable';
}
