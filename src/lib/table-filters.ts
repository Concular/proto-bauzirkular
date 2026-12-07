/**
 * Client-side per-column filtering and sorting for tables whose rows are all loaded. A
 * dimension is one column reduced to a string (filter) or a comparator (sort). Isomorphic.
 *
 * TODO: Table filter popup missing from the design system. Until Bamboo has one, drive these
 * from `ListToolbar` controls or URL params; sort through Bamboo `Table` sorting.
 *
 * Ported from concular-frontend `src/lib/audit/column-filters.ts` and `column-sort.ts`.
 */

import { compareText } from './format';
import { DEFAULT_LOCALE, type Locale } from './locale';

// ---- Filters -----------------------------------------------------------------------

/** An exact pick from options, or a case-insensitive substring search. */
export type ColumnFilterKind = 'select' | 'text';

export interface ColumnFilterDim<T> {
  /** Stable id, unique across dimensions. */
  key: string;
  label: string;
  kind: ColumnFilterKind;
  valueOf: (item: T) => string;
  /** Distinct values for a `select` dimension (see `computeSelectOptions`). */
  options?: string[];
}

/** key → picked value (select) or search text (text). Absent or `''` means off. */
export type ColumnFilters = Record<string, string>;

/** Distinct, non-empty, sorted `valueOf` values across `items`. */
export function computeSelectOptions<T>(
  items: readonly T[],
  valueOf: (item: T) => string,
  locale: Locale = DEFAULT_LOCALE,
): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    const v = valueOf(item).trim();
    if (v) seen.add(v);
  }
  return [...seen].sort((a, b) => compareText(a, b, locale));
}

/**
 * Whether a term narrows the dimension. A select term counts only while it is still one of
 * the options, so a stale pick cannot silently empty the table behind a blank control.
 */
function isEffectiveTerm<T>(dim: ColumnFilterDim<T>, term: string): boolean {
  if (term === '') return false;
  return dim.kind === 'select' ? (dim.options ?? []).includes(term) : true;
}

/** How many dimensions have an active filter (for an "N active" badge). */
export function countActiveColumnFilters<T>(dims: readonly ColumnFilterDim<T>[], filters: ColumnFilters): number {
  return dims.filter((dim) => isEffectiveTerm(dim, (filters[dim.key] ?? '').trim())).length;
}

/** The rows that satisfy every active dimension. Non-mutating. */
export function applyColumnFilters<T>(
  items: readonly T[],
  dims: readonly ColumnFilterDim<T>[],
  filters: ColumnFilters,
): T[] {
  const active = dims
    .map((dim) => ({ dim, term: (filters[dim.key] ?? '').trim() }))
    .filter(({ dim, term }) => isEffectiveTerm(dim, term));
  if (active.length === 0) return [...items];
  return items.filter((item) =>
    active.every(({ dim, term }) => {
      const value = dim.valueOf(item);
      return dim.kind === 'select' ? value.trim() === term : value.toLowerCase().includes(term.toLowerCase());
    }),
  );
}

// ---- Sorting -----------------------------------------------------------------------

export interface SortDim<T> {
  key: string;
  label: string;
  /** Ascending comparator; descending negates it. */
  compare: (a: T, b: T) => number;
}

export interface ColumnSort {
  key: string | null;
  desc: boolean;
}

export const NO_COLUMN_SORT: ColumnSort = { key: null, desc: false };

/** Orders by a string, locale-aware and number-aware (`Item 2` before `Item 10`). */
export function textSortDim<T>(
  key: string,
  label: string,
  valueOf: (item: T) => string,
  locale: Locale = DEFAULT_LOCALE,
): SortDim<T> {
  return { key, label, compare: (a, b) => compareText(valueOf(a), valueOf(b), locale) };
}

/** Orders by a number. */
export function numericSortDim<T>(key: string, label: string, valueOf: (item: T) => number): SortDim<T> {
  return { key, label, compare: (a, b) => valueOf(a) - valueOf(b) };
}

/** The filter dimensions as text sorts, so sort and filter offer the same columns. */
export function sortDimsFromFilterDims<T>(
  filterDims: readonly ColumnFilterDim<T>[],
  locale: Locale = DEFAULT_LOCALE,
): SortDim<T>[] {
  return filterDims.map((dim) => textSortDim(dim.key, dim.label, dim.valueOf, locale));
}

/** `items` ordered by the chosen dimension. Stable and non-mutating; unknown key = unchanged. */
export function applyColumnSort<T>(items: readonly T[], dims: readonly SortDim<T>[], sort: ColumnSort): T[] {
  const dim = sort.key ? dims.find((d) => d.key === sort.key) : undefined;
  if (!dim) return [...items];
  const dir = sort.desc ? -1 : 1;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => dim.compare(a.item, b.item) * dir || a.index - b.index)
    .map((entry) => entry.item);
}
