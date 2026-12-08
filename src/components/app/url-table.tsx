'use client';

import { useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Table, type TableBulkActions, type TableColumn, type TableEmptyContent, type TableRowAction, type TableSelection } from '@bamboo/components';
import { IconChevronLeft, IconChevronRight } from '@bamboo/icons';
import type { Page } from '@/lib/paging';
import { toSearch } from '@/lib/search-params';
import { useTableTexts } from './use-table-texts';

/**
 * PATTERN: a server-paged list in a Bamboo `Table`, with its state in the URL:
 * `?q=` (toolbar search, debounced), `?status=` (collection switch) and `?page=`. The page
 * (Server Component) reads the same params and fetches the page; this view only rewrites
 * the URL. Sorting is the server's (newest first), so columns are not sortable here.
 *
 * With `bulkActions` the rows can be selected. The header checkbox selects every row the search
 * finds, also those on other pages: the actions get the selection as the Table reports it
 * (`{ all: true, except }`), and the server resolves it with the same search.
 */
const NO_SELECTION: TableSelection = { all: false, ids: [] };

export function UrlTable<T extends object>({
  label,
  page,
  columns,
  getRowId,
  onRowClick,
  rowActions,
  bulkActions,
  params: extraParams,
  search,
  status,
  empty,
  noMatch,
}: {
  label: string;
  page: Page<T>;
  columns: TableColumn<T>[];
  getRowId: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => TableRowAction<T>[];
  /** Makes the rows selectable: the Bulk action bar's actions for a selection and the number of rows it stands for. */
  bulkActions?: (selection: TableSelection, count: number) => TableBulkActions;
  /** Other URL params of the page (e.g. `open`) that search, status and paging keep. */
  params?: Record<string, string | undefined>;
  search: { value: string; placeholder: string };
  /** The status switch; `''` is "all". */
  status?: { value: string; options: { value: string; label: string }[]; /** For a switch that is not a status: its name and its "all" option. */ label?: string; allLabel?: string };
  empty: TableEmptyContent;
  noMatch: string;
}) {
  const t = useTranslations();
  const texts = useTableTexts();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(search.value);
  const [selection, setSelection] = useState<TableSelection>(NO_SELECTION);
  const selectedCount = selection.all ? Math.max(page.count - selection.except.length, 0) : selection.ids.length;

  const go = (next: { q?: string; status?: string; page?: number }) => {
    // Another status is another list: what was selected in the old one is not carried over.
    if (next.status !== undefined) setSelection(NO_SELECTION);
    const params = {
      ...extraParams,
      q: next.q ?? search.value,
      status: next.status ?? status?.value,
      page: next.page && next.page > 1 ? next.page : undefined,
    };
    startTransition(() => router.replace(`${pathname}${toSearch(params)}`, { scroll: false }));
  };

  // Debounced search: the URL (and so the server fetch) follows the box 300 ms after typing stops.
  useEffect(() => {
    if (query === search.value) return;
    const timer = setTimeout(() => go({ q: query, page: 1 }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` reads the latest props
  }, [query]);

  const filtered = Boolean(search.value || status?.value);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-gap-group">
      <Table
        label={label}
        className="min-h-0 flex-1"
        columns={columns.map((column) => ({ ...column, sortable: false }))}
        data={page.items}
        total={page.count}
        getRowId={getRowId}
        onRowClick={onRowClick}
        rowActions={rowActions}
        selectable={Boolean(bulkActions)}
        selection={selection}
        onSelectionChange={setSelection}
        bulkActions={bulkActions?.(selection, selectedCount)}
        loading={pending}
        search={{ label: t('marketplace.searchLabel'), value: query, onChange: setQuery, placeholder: search.placeholder }}
        collections={
          status && {
            label: status.label ?? t('marketplace.statusFilter'),
            size: 's',
            options: [{ value: '', label: status.allLabel ?? t('marketplace.allStatuses') }, ...status.options],
            value: status.value,
            onChange: (value) => go({ status: value, page: 1 }),
          }
        }
        filtered={filtered}
        onResetFilters={() => {
          setQuery('');
          setSelection(NO_SELECTION);
          startTransition(() => router.replace(`${pathname}${toSearch({ ...extraParams })}`, { scroll: false }));
        }}
        empty={filtered ? { ...empty, description: noMatch } : empty}
        texts={texts}
      />
      {page.pageCount > 1 && (
        <div className="flex items-center justify-end gap-gap-cluster">
          <span className="typo-body-sm text-fg-subtle">
            {t('common.pageOf', { page: page.page, pageCount: page.pageCount })}
          </span>
          <Button
            size="s"
            variant="ghost"
            iconLeft={IconChevronLeft}
            disabled={page.page <= 1 || pending}
            onClick={() => go({ page: page.page - 1 })}
          >
            {t('common.previous')}
          </Button>
          <Button
            size="s"
            variant="ghost"
            iconRight={IconChevronRight}
            disabled={page.page >= page.pageCount || pending}
            onClick={() => go({ page: page.page + 1 })}
          >
            {t('common.next')}
          </Button>
        </div>
      )}
    </div>
  );
}
