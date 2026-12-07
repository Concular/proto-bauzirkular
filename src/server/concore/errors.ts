import 'server-only';

/** Concore is not configured: one or more env variables are missing or invalid. */
export class ConcoreConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`[concore] Not configured: ${problems.join('; ')}. See .env.example.`);
    this.name = 'ConcoreConfigError';
    this.problems = problems;
  }
}

/** A Concore call failed. `status` is undefined when no response came back (network, timeout). */
export class ConcoreError extends Error {
  readonly operation: string;
  readonly status: number | undefined;
  /** Parsed error body (Django `detail`, validation errors…). Server-side only: never send it to the browser. */
  readonly detail: unknown;

  /** Concore's own sentence from the error body, if any. Server logs only: never send it to the browser. */
  readonly serverMessage: string | undefined;
  /** Concore's machine-readable error code (`CodedHttpError.code` / `ErrorOUT.error_code`), if any. */
  readonly serverCode: string | undefined;

  constructor(operation: string, status: number | undefined, detail: unknown) {
    const parsed = parseErrorBody(detail);
    // The message stays generic: Next shows `error.message` in the dev overlay and error boundary.
    super(`[concore] ${operation} failed${status ? ` with HTTP ${status}` : ' without a response'}`);
    this.name = 'ConcoreError';
    this.operation = operation;
    this.status = status;
    this.detail = detail;
    this.serverMessage = parsed.message;
    this.serverCode = parsed.code;
  }
}

/**
 * Read every error envelope Concore sends into one shape (ported from concular-frontend
 * `src/lib/api/errors.ts`). `message` is only ever a non-empty string:
 *
 * - `{detail: "…"}` — django-ninja `HttpError`
 * - `{detail: [{loc, msg, type}]}` — 422 validation
 * - `{code, detail, params, errors}` — `CodedHttpError`
 * - `{success, message: {message: "…"}}` — `ResultOUT`
 * - `{success, error_code, message, details}` — `ErrorOUT`
 * - `{error?, message: "…"}` — workflow error envelope
 */
export function parseErrorBody(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const b = body as Record<string, unknown>;
  const nested =
    b.message && typeof b.message === 'object' && !Array.isArray(b.message)
      ? (b.message as Record<string, unknown>)
      : undefined;
  const detail = b.detail ?? b.details;
  const validation = Array.isArray(detail)
    ? detail.flatMap((item) => nonEmpty((item as { msg?: unknown } | null)?.msg) ?? []).join('; ')
    : undefined;
  return {
    code: nonEmpty(b.code) ?? nonEmpty(b.error_code),
    message:
      nonEmpty(b.message) ?? nonEmpty(nested?.message) ?? nonEmpty(b.error) ?? nonEmpty(detail) ?? (validation || undefined),
  };
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** Signed-in mode (`CONCORE_AUTH=auth0`) without a session: there is no token to call Concore with. */
export class ConcoreAuthError extends Error {
  constructor() {
    super('[concore] No signed-in user: sign in first (CONCORE_AUTH=auth0)');
    this.name = 'ConcoreAuthError';
  }
}

