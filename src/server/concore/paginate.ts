import 'server-only';

/**
 * Drain every page of a Concore V2 list into one array. Use only when a screen genuinely needs
 * the whole collection (an export, a client-side filter over all rows); lists the user pages
 * through should fetch one page per request instead.
 *
 * Ported from concular-frontend `src/lib/api/support/paginate.ts`.
 *
 * @example
 *   const all = await collectAllPaged((page) =>
 *     unwrap('listListings', listListings({ query: { page, page_size: 100 } })),
 *   );
 */

/** `{ items, count }` lists with a 1-based `page` (most V2 lists, e.g. Marketplace). */
export async function collectAllPaged<T>(
  fetchPage: (page: number) => Promise<{ items: T[]; count: number }>,
  { maxPages = 100 }: { maxPages?: number } = {},
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const { items, count } = await fetchPage(page);
    out.push(...items);
    // An empty page is a safety net against an off-by-one `count`.
    if (items.length === 0 || out.length >= count) return out;
  }
  console.warn(`[concore] collectAllPaged stopped after ${maxPages} pages (${out.length} items)`);
  return out;
}

/** `{ results, next_cursor }` lists with an opaque cursor (catalog terms and similar). */
export async function collectAll<T>(
  fetchPage: (cursor?: string) => Promise<{ results: T[]; next_cursor?: string | null }>,
  { maxPages = 100 }: { maxPages?: number } = {},
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await fetchPage(cursor);
    out.push(...result.results);
    cursor = result.next_cursor ?? undefined;
    if (!cursor) return out;
  }
  console.warn(`[concore] collectAll stopped after ${maxPages} pages (${out.length} items)`);
  return out;
}
