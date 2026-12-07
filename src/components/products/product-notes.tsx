'use client';

import { startTransition, useActionState, useEffect, useRef, useTransition, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Button, IconButton, InputField, useToast } from '@bamboo/components';
import { IconTrash } from '@bamboo/icons';
import { useActionMessages } from '@/components/app/use-action-messages';
import { formatDateTime } from '@/lib/format';
import { addProductNoteAction, deleteProductNoteAction, type ProductNoteField } from '@/server/actions/product-notes';
import type { ProductNote } from '@/server/queries/product-notes';

/**
 * PATTERN: UI on the prototype's own database. Exactly like a Concore-backed form: the page
 * reads the notes on the server and passes them in; adding and deleting go through server
 * functions, which revalidate the page so the list updates.
 */
export function ProductNotes({ productId, notes }: { productId: string; notes: ProductNote[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const messages = useActionMessages();
  const showToast = useToast();
  const [state, submit, pending] = useActionState(addProductNoteAction, null);
  const [deleting, startDelete] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) {
      formRef.current?.reset();
      showToast({ type: 'success', message: t('products.notes.added') });
    }
  }, [state, showToast, t]);

  // onSubmit instead of `<form action>`, so a failed submit keeps the typed text (see DemandForm).
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    formData.set('productId', productId);
    startTransition(() => submit(formData));
  };

  const onDelete = (noteId: string) =>
    startDelete(async () => {
      const result = await deleteProductNoteAction({ productId, noteId });
      showToast(
        result.ok
          ? { type: 'success', message: t('products.notes.deleted') }
          : { type: 'error', message: messages.failure(result.code) },
      );
    });

  const fieldError = (field: ProductNoteField) => messages.fieldError(state, field);

  return (
    <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
      <h2 className="typo-heading-section text-fg-default">{t('products.notes.heading')}</h2>
      <p className="typo-body-sm text-fg-subtle">{t('products.notes.description')}</p>

      <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-gap-stack">
        <InputField
          label={t('products.notes.label')}
          name="body"
          placeholder={t('products.notes.placeholder')}
          error={fieldError('body')}
        />
        {state && !state.ok && state.code !== 'invalid_input' && (
          <AlertBox type="error" description={messages.failure(state.code)} />
        )}
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            {t('products.notes.add')}
          </Button>
        </div>
      </form>

      {notes.length === 0 ? (
        <p className="typo-body-md text-fg-subtle">{t('products.notes.empty')}</p>
      ) : (
        <ul className="flex flex-col">
          {notes.map((note) => (
            <li key={note.id} className="flex items-start gap-gap-group border-b border-line-default py-gap-stack">
              <div className="flex min-w-0 flex-1 flex-col gap-gap-cluster">
                <p className="typo-body-md whitespace-pre-line text-fg-default">{note.body}</p>
                <p className="typo-body-sm text-fg-subtle">
                  {t('products.notes.meta', {
                    author: note.authorName ?? t('products.notes.anonymous'),
                    date: formatDateTime(note.createdAt, locale),
                  })}
                </p>
              </div>
              <IconButton
                icon={IconTrash}
                label={t('products.notes.delete')}
                variant="ghost"
                size="s"
                disabled={deleting}
                onClick={() => onDelete(note.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
