/** One page of a list, as queries hand it to views. Isomorphic. */
export type Page<T> = {
  items: T[];
  /** Total across all pages. */
  count: number;
  /** 1-based. */
  page: number;
  pageCount: number;
};

export function toPage<T>(items: T[], count: number, page: number, pageSize: number): Page<T> {
  return { items, count, page, pageCount: Math.max(1, Math.ceil(count / pageSize)) };
}
