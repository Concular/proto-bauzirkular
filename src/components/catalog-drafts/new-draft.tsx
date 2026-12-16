'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Breadcrumb, Button } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import { Textarea } from '@/components/app/textarea';
import { useActionMessages } from '@/components/app/use-action-messages';
import { createCatalogDraftAction } from '@/server/actions/catalog-drafts';

/** Parse what a person pasted: a JSON object, or nothing. */
export function parseProductJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * A new catalogue draft from JSON. Drafts normally come from an extractor or an agent; this is
 * the way in by hand, and it takes the same three shapes they may send.
 */
export function NewCatalogDraft() {
  const t = useTranslations();
  const router = useRouter();
  const { failure } = useActionMessages();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const create = () => {
    const product = parseProductJson(text);
    if (!product) {
      setError(t('catalogDrafts.invalidJson'));
      return;
    }
    startTransition(async () => {
      try {
        const result = await createCatalogDraftAction({ product, sources: [{ kind: 'manual' }] });
        if (result.ok) router.push(`/catalog-drafts/${result.data.id}`);
        else setError(failure(result.code));
      } catch {
        setError(failure('unavailable'));
      }
    });
  };

  return (
    <>
      <AppHeader title={t('catalogDrafts.newTitle')} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('catalogDrafts.title'), href: '/catalog-drafts' }, { label: t('catalogDrafts.newTitle') }]} />
        <Textarea
          label={t('catalogDrafts.json')}
          helperText={t('catalogDrafts.jsonHelp')}
          error={error}
          rows={20}
          value={text}
          spellCheck={false}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
        />
        <div className="flex gap-gap-cluster">
          <Button onClick={create} disabled={pending || !text.trim()}>
            {t('catalogDrafts.create')}
          </Button>
          <Button variant="tertiary" href="/catalog-drafts">
            {t('common.cancel')}
          </Button>
        </div>
      </main>
    </>
  );
}
