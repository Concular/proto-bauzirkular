/**
 * Shared field validators, so every form refuses the same inputs with the same words. They
 * return a failure CODE; the message is `validation.<code>` in `messages/*.json`.
 *
 * Isomorphic: use them in zod `.refine()` in `src/server/actions/*` and in client forms.
 * Ported from concular-frontend `src/lib/marketplace/validators.ts`.
 */

import { parseDeNumber } from './format';

export type ValidationKind =
  | 'required'
  | 'email'
  | 'phone'
  /** A number below zero where only a quantity or a price makes sense. */
  | 'negative'
  /** The max end of a range below its min end; reported on the max. */
  | 'range';

/** What a number field can fail on. */
export type NumericFieldError = 'required' | 'invalid' | 'min' | 'integer';

/** A plausible e-mail address: `name@domain.tld`, no spaces. */
export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Lenient phone check: optional leading `+`, digits with spaces, slashes, dashes, dots and
 * parentheses, at least six digits. Loose on purpose: "030 / 123 45 67" must pass.
 */
export function isPhone(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\+?[\d\s/().-]+$/.test(trimmed)) return false;
  return (trimmed.match(/\d/g) ?? []).length >= 6;
}

/** `required` when blank, else the format rule, else nothing. */
export function emailError(value: string, required = true): ValidationKind | undefined {
  if (value.trim() === '') return required ? 'required' : undefined;
  return isEmail(value) ? undefined : 'email';
}

/** `required` when blank, else the format rule, else nothing. */
export function phoneError(value: string, required = true): ValidationKind | undefined {
  if (value.trim() === '') return required ? 'required' : undefined;
  return isPhone(value) ? undefined : 'phone';
}

/** `range` when both ends are set and max is below min. */
export function rangeError(min: number | null | undefined, max: number | null | undefined): ValidationKind | undefined {
  return min != null && max != null && max < min ? 'range' : undefined;
}

export interface NumericFieldRule {
  /** Smallest value allowed (inclusive). */
  min?: number;
  /** Whole numbers only, e.g. an amount in pieces. */
  integer?: boolean;
  /** A blank field is `required`; without it a blank field passes. */
  required?: boolean;
}

/**
 * Why a number field's value cannot be saved, or nothing when it can. Text is parsed as typed
 * in German (`parseDeNumber`); pass a number to skip parsing (e.g. after `parseLocaleNumber`).
 */
export function numericFieldError(
  value: string | number | null | undefined,
  rule: NumericFieldRule = {},
): NumericFieldError | undefined {
  let n: number | null;
  if (typeof value === 'number') n = Number.isFinite(value) ? value : null;
  else if (value == null || value.trim() === '') return rule.required ? 'required' : undefined;
  else n = parseDeNumber(value);
  if (n === null) return 'invalid';
  if (rule.min !== undefined && n < rule.min) return 'min';
  if (rule.integer && !Number.isInteger(n)) return 'integer';
  return undefined;
}

/**
 * The key under `validation.*` in `messages/*.json` for a failure. Server functions put these
 * keys into `fieldErrors`; the client translates them (`useFieldErrorMessage`).
 */
export function validationKey(
  kind: ValidationKind | NumericFieldError,
  rule: Pick<NumericFieldRule, 'min'> = {},
): ValidationKind | NumericFieldError {
  return kind === 'min' && rule.min === 0 ? 'negative' : kind;
}
