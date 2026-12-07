'use client';

import { useTranslations } from 'next-intl';
import type { TableTexts } from '@bamboo/components';

/**
 * Bamboo `Table` texts in the UI language (Bamboo's defaults are German only).
 * TODO: Table number and date cells format de-DE only (raised upstream, docs/bamboo-upstream.md);
 * until then pass numbers and dates as text columns formatted with `src/lib/format.ts`.
 */
export function useTableTexts(): TableTexts {
  const t = useTranslations('table');
  return {
    footer: (loaded, total) => t('footer', { loaded, total }),
    loadingFirst: t('loadingFirst'),
    loadMoreError: t('loadMoreError'),
    noMatch: t('noMatch'),
    resetFilters: t('resetFilters'),
    error: t('error'),
    retry: t('retry'),
    columnMenu: (column) => t('columnMenu', { column }),
    sortAscending: t('sortAscending'),
    sortDescending: t('sortDescending'),
    hideColumn: t('hideColumn'),
    hideLastColumnReason: t('hideLastColumnReason'),
    moreActions: t('moreActions'),
    selectAll: t('selectAll'),
    selectRow: (row) => t('selectRow', { row }),
    groupBy: t('groupBy'),
    ungroup: t('ungroup'),
    collapseGroup: (group) => t('collapseGroup', { group }),
    expandGroup: (group) => t('expandGroup', { group }),
    selectGroup: (group) => t('selectGroup', { group }),
    aggregation: {
      sum: t('aggregation.sum'),
      average: t('aggregation.average'),
      median: t('aggregation.median'),
      min: t('aggregation.min'),
      max: t('aggregation.max'),
    },
    aggregationShort: {
      average: t('aggregationShort.average'),
      median: t('aggregationShort.median'),
      min: t('aggregationShort.min'),
      max: t('aggregationShort.max'),
    },
    tools: t('tools'),
    grouping: t('grouping'),
    filtering: t('filtering'),
    sortingTool: t('sortingTool'),
    showDetails: t('showDetails'),
    hideDetails: t('hideDetails'),
    columns: t('columns'),
    moveColumn: (column) => t('moveColumn', { column }),
    resetAll: t('resetAll'),
    removeRule: (rule) => t('removeRule', { rule }),
    removeSorting: t('removeSorting'),
    sortOrder: { asc: t('sortOrder.asc'), desc: t('sortOrder.desc') },
    ruleType: { grouping: t('ruleType.grouping'), filter: t('ruleType.filter'), sorting: t('ruleType.sorting') },
    noRules: t('noRules'),
    chipStyle: t('chipStyle'),
    chipStyleHorizontal: t('chipStyleHorizontal'),
    chipStyleVertical: t('chipStyleVertical'),
  };
}
