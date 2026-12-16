'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { StatusModal, useToast, type TableBulkActions, type TableRowAction, type TableSelection } from '@bamboo/components';
import { IconPencil, IconTrash } from '@bamboo/icons';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { toSearch } from '@/lib/search-params';
import { deleteTakebackAction, deleteWantedAction, type ResourceSelection } from '@/server/actions/resources';

/**
 * What the lists of take-back systems and wanted records do alike: open a record in the Panel
 * (`?open=<id>`), add one (`?open=new`), and delete records, one from its row or the Panel, or the selected ones from
 * the Bulk action bar. Every delete is asked about first.
 */
/** `?open=` for the empty form of a new record. Ids of stored records never take this value. */
export const NEW_RECORD = 'new';

export function useResourceList<Row extends { id: string }>({
  kind,
  search,
  status,
  page,
  openId,
  nameOf,
}: {
  kind: 'takeback' | 'wanted';
  search: string;
  status?: string;
  page: number;
  openId: string | undefined;
  nameOf: (row: Row) => string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const showToast = useToast();
  const { bulkTexts, failure } = usePipelineMessages();
  const [maximized, setMaximized] = useState(false);
  /** The record waiting for the "delete?" answer. */
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  const url = (open: string | undefined) => `${pathname}${toSearch({ q: search, status, page: page > 1 ? page : undefined, open })}`;
  const open = (row: Row) => (openId ? router.replace(url(row.id), { scroll: false }) : router.push(url(row.id), { scroll: false }));
  /** Open the empty form for a new record (`?open=new`). */
  const create = () => (openId ? router.replace(url(NEW_RECORD), { scroll: false }) : router.push(url(NEW_RECORD), { scroll: false }));
  /** A new record was saved: show it in the Panel in place of the empty form. */
  const created = (id: string) => router.replace(url(id), { scroll: false });
  const close = () => {
    setMaximized(false);
    router.replace(url(undefined), { scroll: false });
  };

  const remove = async (selection: ResourceSelection) => {
    try {
      const result = await (kind === 'takeback' ? deleteTakebackAction : deleteWantedAction)(selection);
      showToast(result.ok ? { type: 'success', message: t(`${kind}.deleted`, { count: result.data.deleted }) } : { type: 'error', message: failure(result.code) });
    } catch {
      showToast({ type: 'error', message: failure('unavailable') });
    }
    router.refresh();
  };

  const rowActions = (): TableRowAction<Row>[] => [
    { id: 'edit', label: t('resources.edit'), icon: IconPencil, onSelect: open },
    { id: 'delete', label: t('resources.delete'), icon: IconTrash, danger: true, onSelect: (row) => setDeleting({ id: row.id, name: nameOf(row) }) },
  ];

  // Delete is the only bulk action, an instant one, so the bar has no menu. The bar asks first
  // and clears the selection afterwards.
  const bulkActions = (selection: TableSelection, count: number): TableBulkActions => ({
    instance: { singular: t(`${kind}.instance.singular`), plural: t(`${kind}.instance.plural`) },
    instantActions: [
      {
        id: 'delete',
        label: t('resources.delete'),
        icon: IconTrash,
        destructive: true,
        confirm: {
          title: t(`${kind}.deleteTitle`, { count }),
          description: t('resources.deleteDescription'),
          confirmLabel: t('resources.delete'),
          cancelLabel: t('common.cancel'),
        },
        onSelect: () => void remove(selection.all ? { all: true, except: selection.except, search, status: status || undefined } as ResourceSelection : { ids: selection.ids }),
      },
    ],
    texts: bulkTexts,
  });

  const confirmDelete = (
    <StatusModal
      open={deleting !== null}
      onClose={() => setDeleting(null)}
      state="warning"
      title={t(`${kind}.deleteOneTitle`, { name: deleting?.name ?? '' })}
      description={t('resources.deleteDescription')}
      secondaryLabel={t('common.cancel')}
      closeLabel={t('common.close')}
      action={{
        label: t('resources.delete'),
        destructive: true,
        onClick: () => {
          const target = deleting;
          setDeleting(null);
          if (target) void remove({ ids: [target.id] });
        },
      }}
    />
  );

  return { open, create, created, close, maximized, setMaximized, rowActions, bulkActions, askDelete: setDeleting, confirmDelete };
}
