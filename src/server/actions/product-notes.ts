'use server';

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { actionFailure } from '@/server/action-failure';
import { getDb } from '@/server/db/client';
import { productNotes } from '@/server/db/schema';
import { currentScope } from '@/server/db/scope';

/**
 * PATTERN: a write to the prototype's own database. Same contract as a Concore write:
 * validate with zod, scope every row to the caller (`currentScope`), return only what the UI
 * needs, and only a failure code (`storage_unavailable` when SQLite fails).
 */

const NoteForm = z.object({
  productId: z.string().trim().min(1, 'required').max(100, 'tooLong'),
  body: z.string().trim().min(1, 'required').max(2000, 'tooLong'),
});

export type ProductNoteField = keyof z.input<typeof NoteForm>;

export async function addProductNoteAction(
  _previous: ActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  const parsed = NoteForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const { productId, body } = parsed.data;

  try {
    const { scope, authorName } = await currentScope();
    const row = getDb()
      .insert(productNotes)
      .values({ scope, productId, body, authorName })
      .returning({ id: productNotes.id })
      .get();
    revalidatePath(`/products/${productId}`);
    return { ok: true, data: { id: String(row.id) } };
  } catch (error) {
    return actionFailure('addProductNote', error);
  }
}

const NoteRef = z.object({
  productId: z.string().trim().min(1).max(100),
  noteId: z.coerce.number().int().positive(),
});

export async function deleteProductNoteAction(input: { productId: string; noteId: string }): Promise<ActionResult<null>> {
  const parsed = NoteRef.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { productId, noteId } = parsed.data;

  try {
    const { scope } = await currentScope();
    // The scope is part of the WHERE: a note of another organisation is simply "not found".
    const deleted = getDb()
      .delete(productNotes)
      .where(and(eq(productNotes.id, noteId), eq(productNotes.scope, scope), eq(productNotes.productId, productId)))
      .run();
    if (deleted.changes === 0) return { ok: false, code: 'not_found' };
    revalidatePath(`/products/${productId}`);
    return { ok: true, data: null };
  } catch (error) {
    return actionFailure('deleteProductNote', error);
  }
}
