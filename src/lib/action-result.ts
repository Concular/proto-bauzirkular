/**
 * What every server function in `src/server/actions` returns. Isomorphic: the server
 * functions produce it, client components read it.
 *
 * A failure carries a fixed CODE (plus field errors from input validation) and nothing
 * else. No upstream status, error body or env variable name ever reaches the browser; the
 * server logs the detail.
 *
 * Messages live in `messages/*.json`: `actionFailure.<code>` for the code, and
 * `validation.<key>` for each field error (field errors are message KEYS, not sentences).
 * Client components translate both with `useActionMessages()`.
 */
export type ActionFailureCode =
  | 'invalid_input' // the input failed validation before anything was sent
  | 'not_found' // Concore answered 404
  | 'rejected' // Concore refused the request (400/409/422)
  | 'forbidden' // the caller may not do this (403, or 401 with the API key)
  | 'unauthenticated' // signed-in mode: no session, or Concore refused the user's token (401)
  | 'transition_not_allowed' // a status change the current status does not allow
  | 'unavailable' // not configured, timeout, network or 5xx
  | 'storage_unavailable'; // the prototype's own SQLite database failed (src/server/db)

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ActionFailureCode; fieldErrors?: Record<string, string[] | undefined> };
