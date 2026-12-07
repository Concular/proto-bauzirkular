import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '@/server/db/client';
import { productNotes } from '@/server/db/schema';
import { currentScope } from '@/server/db/scope';

/**
 * PATTERN: a read from the prototype's own database (data Concore does not hold).
 * Same rules as a Concore query: server-only, scoped to the caller, and it returns a small view
 * model with plain values (ISO date strings, string ids), not Drizzle rows.
 */
export type ProductNote = {
  id: string;
  body: string;
  authorName: string | null;
  createdAt: string;
};

export async function listProductNotes(productId: string): Promise<ProductNote[]> {
  const { scope } = await currentScope();
  try {
    const rows = getDb()
      .select()
      .from(productNotes)
      .where(and(eq(productNotes.scope, scope), eq(productNotes.productId, productId)))
      .orderBy(desc(productNotes.createdAt), desc(productNotes.id))
      .all();
    return rows.map((row) => ({
      id: String(row.id),
      body: row.body,
      authorName: row.authorName,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    // Notes are extra: the product page still renders when the database is unavailable.
    console.error('[db] listProductNotes failed', error);
    return [];
  }
}
