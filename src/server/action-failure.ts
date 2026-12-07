import 'server-only';
import Database from 'better-sqlite3';
import type { ActionResult } from '@/lib/action-result';
import { ConcoreConfigError, failureCodeFor } from '@/server/concore';

/** Log a server-function failure in full and return only its code to the browser. */
export function actionFailure(action: string, error: unknown): ActionResult<never> {
  if (error instanceof ConcoreConfigError) console.error(`[action ${action}] ${error.message}`);
  else console.error(`[action ${action}]`, error);
  if (error instanceof Database.SqliteError) return { ok: false, code: 'storage_unavailable' };
  return { ok: false, code: failureCodeFor(error) };
}
