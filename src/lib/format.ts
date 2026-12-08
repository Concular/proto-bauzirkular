/**
 * The one place that formats numbers and dates for display (Bamboo rule DV-NUM-01), reads
 * the API's number strings, and parses numbers users type.
 *
 * Every display function takes the UI locale (default `de`): de-DE uses a decimal comma and a
 * thousands dot, en-GB the reverse. Both get a real minus sign (−) and a space before the unit.
 * Missing values print as `—`, so "no data" never looks like 0 (DV-STA-02).
 *
 * Ported from concular-frontend `src/lib/marketplace/format.ts`. Isomorphic and pure.
 */

import { DEFAULT_LOCALE, intlLocale, type Locale } from './locale';

/** What a cell or field shows for a value that is missing or unreadable. */
export const EMPTY_VALUE = '—';

// ---- Cached Intl objects -------------------------------------------------------

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.Collator>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.Collator>(key: string, make: () => T): T {
  let value = cache.get(key) as T | undefined;
  if (!value) {
    value = make();
    cache.set(key, value);
  }
  return value;
}

function numberFormat(locale: Locale, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  return cached(`n:${locale}:${JSON.stringify(options)}`, () => new Intl.NumberFormat(intlLocale(locale), options));
}

function dateFormat(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return cached(`d:${locale}:${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(intlLocale(locale), options));
}

/** The typographic minus sign Bamboo asks for, in place of the hyphen Intl emits. */
const realMinus = (text: string) => text.replace(/-/g, '−');

// ---- Text ordering ---------------------------------------------------------------

/** Sort two strings as the UI language orders them ("Ä" next to "A" in German), numbers numerically. */
export function compareText(a: string, b: string, locale: Locale = DEFAULT_LOCALE): number {
  return cached(`c:${locale}`, () => new Intl.Collator(intlLocale(locale), { numeric: true })).compare(a, b);
}

// ---- Wire numbers ----------------------------------------------------------------

/**
 * An API number as a number. Some Concore schemas send numbers, others Decimal strings
 * (`"1500.000"`). `null` for missing, empty and non-numeric values.
 */
export function wireNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

// ---- Display ---------------------------------------------------------------------

/** `1234.5, 'kg'` → `1.234,5 kg`; `null` → `—`. Accepts Decimal strings. */
export function formatValue(
  value: number | string | null | undefined,
  unit?: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const n = wireNumber(value);
  if (n === null) return EMPTY_VALUE;
  const formatted = formatAmount(n, 2, locale);
  return unit ? `${formatted} ${unit}` : formatted;
}

/** A number with up to `maximumFractionDigits` decimals, trailing zeros dropped: `1.234,5`. */
export function formatAmount(value: number, maximumFractionDigits = 2, locale: Locale = DEFAULT_LOCALE): string {
  return realMinus(numberFormat(locale, { maximumFractionDigits }).format(value));
}

/**
 * An environmental indicator value, with the precision the Concular app shows: one decimal from
 * 10, two from 1, four below. `—` without a value.
 */
export function formatIndicator(value: number | null | undefined, locale: Locale = DEFAULT_LOCALE): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  const size = Math.abs(value);
  return formatAmount(value, size >= 10 ? 1 : size >= 1 ? 2 : 4, locale);
}

/** A score with exactly `digits` decimals (`0,50`); `—` without a value. */
export function formatScore(value: number | null | undefined, digits = 2, locale: Locale = DEFAULT_LOCALE): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return realMinus(numberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value));
}

/** An amount with its unit, `12,5 m²`; the amount alone without a unit; `—` without a value. */
export function formatQuantity(
  value: number | string | null | undefined,
  unit: string | null | undefined,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return formatValue(value, unit || undefined, locale);
}

/** EUR, always 2 decimals: `1.234,50 €` (de) / `€1,234.50` (en). `—` without a value. */
export function formatMoney(
  value: number | string | null | undefined,
  options: { signDisplay?: 'auto' | 'always' } = {},
  locale: Locale = DEFAULT_LOCALE,
): string {
  const n = wireNumber(value);
  if (n === null) return EMPTY_VALUE;
  return realMinus(
    numberFormat(locale, { style: 'currency', currency: 'EUR', signDisplay: options.signDisplay }).format(n),
  );
}

/** A rate as a percentage, up to two decimals: `0.19` → `19 %` (de) / `19%` (en). */
export function formatPercent(rate: number, locale: Locale = DEFAULT_LOCALE): string {
  return realMinus(numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(rate));
}

/**
 * A min–max range of raw values (`400–600`, `≥ 100`, `≤ 600`), bounds printed as given.
 * `null` without bounds.
 */
export function range(
  min: number | string | null | undefined,
  max: number | string | null | undefined,
): string | null {
  const lo = min != null && min !== '' ? String(min) : null;
  const hi = max != null && max !== '' ? String(max) : null;
  if (lo && hi) return lo === hi ? lo : `${lo}–${hi}`;
  if (lo) return `≥ ${lo}`;
  if (hi) return `≤ ${hi}`;
  return null;
}

/** `range`, each numeric end formatted: `1.234,5–2.000`. Non-numeric ends pass through. */
export function amountRange(
  min: number | string | null | undefined,
  max: number | string | null | undefined,
  maximumFractionDigits = 2,
  locale: Locale = DEFAULT_LOCALE,
): string | null {
  const shown = (value: number | string | null | undefined) => {
    const n = wireNumber(value);
    return n === null ? value : formatAmount(n, maximumFractionDigits, locale);
  };
  return range(shown(min), shown(max));
}

/** A money range: `400,00 €–600,00 €`, `≥ 100,00 €`, `≤ 600,00 €`; `null` without bounds. */
export function formatMoneyRange(
  min: number | string | null | undefined,
  max: number | string | null | undefined,
  locale: Locale = DEFAULT_LOCALE,
): string | null {
  const lo = wireNumber(min);
  const hi = wireNumber(max);
  const money = (n: number) => formatMoney(n, {}, locale);
  if (lo !== null && hi !== null) return lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`;
  if (lo !== null) return `≥ ${money(lo)}`;
  if (hi !== null) return `≤ ${money(hi)}`;
  return null;
}

// ---- Dates -----------------------------------------------------------------------

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `"2026-03-12"` as that calendar day in the local zone. `new Date("2026-03-12")` reads UTC
 * midnight, which is the evening before anywhere west of UTC.
 */
function parseDate(value: string): Date {
  const asUtc = new Date(value);
  const day = DATE_ONLY.exec(value);
  if (!day || Number.isNaN(asUtc.getTime())) return asUtc;
  const [, year, month, date] = day;
  return new Date(Number(year), Number(month) - 1, Number(date));
}

/** ISO date → `24.11.2026` (de) / `24 Nov 2026` (en); invalid or missing → `—`. */
export function formatDate(value: string | null | undefined, locale: Locale = DEFAULT_LOCALE): string {
  if (!value) return EMPTY_VALUE;
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) ? EMPTY_VALUE : dateFormat(locale, { dateStyle: 'medium' }).format(date);
}

/** ISO timestamp → `24.11.2026, 14:32`; invalid or missing → `—`. */
export function formatDateTime(value: string | null | undefined, locale: Locale = DEFAULT_LOCALE): string {
  if (!value) return EMPTY_VALUE;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? EMPTY_VALUE
    : dateFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** `14:32`, e.g. a "data as of" stamp. */
export function formatTime(value: Date | null | undefined, locale: Locale = DEFAULT_LOCALE): string {
  if (!value || Number.isNaN(value.getTime())) return EMPTY_VALUE;
  return dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(value);
}

// ---- Input: numbers typed in the UI language ----------------------------------------

/** The locale's group and decimal separators, e.g. de → `.` / `,`. */
export function numberSeparators(locale: Locale = DEFAULT_LOCALE): { group: string; decimal: string } {
  const parts = numberFormat(locale, {}).formatToParts(1234567.5);
  return {
    group: parts.find((p) => p.type === 'group')?.value ?? ',',
    decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
  };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Parse a number as typed in `locale`: de `"1.234,5"` / en `"1,234.5"` → `1234.5`. `null` for
 * blanks and anything that is not a number. A single group separator followed by one or two
 * digits (`"1234.5"` in German) is read as a pasted decimal, not a grouping.
 */
export function parseLocaleNumber(raw: string | null | undefined, locale: Locale = DEFAULT_LOCALE): number | null {
  if (raw == null) return null;
  const text = raw.trim().replace(/\s/g, '').replace(/−/g, '-');
  if (text === '') return null;
  const { group: g, decimal: d } = numberSeparators(locale);
  const group = /^\s$/.test(g) ? '' : g;

  if (!new RegExp(`^-?[\\d${escapeRegExp(group)}${escapeRegExp(d)}]+$`).test(text)) return null;

  let intPart = text;
  let fracPart = '';
  const decimalAt = text.indexOf(d);
  if (decimalAt >= 0) {
    if (text.indexOf(d, decimalAt + 1) >= 0) return null;
    intPart = text.slice(0, decimalAt);
    fracPart = text.slice(decimalAt + 1);
    if (group && fracPart.includes(group)) return null;
  } else if (group && new RegExp(`^-?\\d+${escapeRegExp(group)}\\d{1,2}$`).test(text)) {
    const at = text.indexOf(group);
    intPart = text.slice(0, at);
    fracPart = text.slice(at + 1);
  }
  const digits = group ? intPart.split(group).join('') : intPart;
  if (digits === '' || digits === '-') return null;
  const value = Number(fracPart ? `${digits}.${fracPart}` : digits);
  return Number.isFinite(value) ? value : null;
}

/** A number for an input field in `locale`, grouped, no forced decimals: de `1500` → `1.500`. */
export function formatLocaleNumber(value: number, locale: Locale = DEFAULT_LOCALE, maxFractionDigits = 3): string {
  return numberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: maxFractionDigits }).format(value);
}

// ---- Input: numbers typed in German, whatever the UI language ---------------------------
//
// Marketplace price and quantity fields are typed in de-DE by design, so a price round-trips
// through the grammar it was typed in. The grammar is strict so a number is never reinterpreted.

const DE_INTEGER = String.raw`(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)`;
const DE_WITH_COMMA = new RegExp(String.raw`^-?${DE_INTEGER},\d*$`);
const DE_WITHOUT_COMMA = new RegExp(`^-?${DE_INTEGER}$`);
/** A pasted en-US decimal: one dot and one or two digits, or any number of them after `0`. */
const PASTED_DECIMAL = /^-?(?:\d+\.\d{1,2}|0\.\d+)$/;

/**
 * `"1.234,56"` → `1234.56`. Total: `null` for anything that is not a number. Spaces and `€`
 * are ignored. `"1,234.56"` → `null`; `"1234.56"` → `1234.56` (pasted); `"1.234"` → `1234`.
 */
export function parseDeNumber(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = raw.replace(/\s|€/g, '').replace(/−/g, '-');
  if (text === '') return null;

  let normalized: string;
  if (DE_WITH_COMMA.test(text)) normalized = text.replace(/\./g, '').replace(',', '.');
  else if (PASTED_DECIMAL.test(text)) normalized = text;
  else if (DE_WITHOUT_COMMA.test(text)) normalized = text.replace(/\./g, '');
  else return null;

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** `1234.5` → `"1.234,50"`: two decimals, as price fields show them. */
export function formatDeNumber(
  value: number,
  options: { minimumFractionDigits?: number; maximumFractionDigits?: number } = {},
): string {
  return numberFormat('de', {
    minimumFractionDigits: options.minimumFractionDigits ?? 2,
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
  }).format(value);
}
