import 'server-only';
import { ConcoreAuthError, ConcoreConfigError, ConcoreError } from './errors';

/**
 * Entry point for server code that talks to Concore:
 *
 *   import { listPlatformProducts, unwrap } from '@/server/concore';
 *   const page = await unwrap('listPlatformProducts', listPlatformProducts({ query: { page: 1 } }));
 *
 * Every generated operation is re-exported, named after Concore's route function
 * (see scripts/extract-openapi.mjs). Types: `import type { … } from '@/server/concore'`.
 */
export * from './generated/sdk.gen';
export type * from './generated/types.gen';
export { concoreConfigProblems, getConcoreConfig, readConcoreConfig } from './config';
export { ConcoreAuthError, ConcoreConfigError, ConcoreError, parseErrorBody } from './errors';
export { failureCodeFor } from './failure';
export { collectAll, collectAllPaged } from './paginate';

type SdkResult = { data?: unknown; error?: unknown; response?: Response };

/**
 * Await an SDK call and return its data, or throw: `ConcoreConfigError` when env vars are
 * missing, `ConcoreAuthError` when signed-in mode has no session, `ConcoreError` (with status
 * and parsed error body) for anything else.
 */
export async function unwrap<TResult extends SdkResult>(
  operation: string,
  call: Promise<TResult>,
): Promise<Exclude<TResult['data'], undefined>> {
  const result = await call;
  if (result.error === undefined) return result.data as Exclude<TResult['data'], undefined>;
  if (result.error instanceof ConcoreConfigError || result.error instanceof ConcoreAuthError) throw result.error;
  const error = new ConcoreError(operation, result.response?.status, result.error);
  console.error(
    `${error.message}${error.serverCode ? ` [${error.serverCode}]` : ''}${error.serverMessage ? `: ${error.serverMessage}` : ''}`,
    // As JSON: the default inspection cuts nested parts (a 422's `loc` showed as `[Array]`).
    JSON.stringify(result.error),
  );
  throw error;
}
