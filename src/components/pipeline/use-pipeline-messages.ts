'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { TableBulkActions } from '@bamboo/components';
import { useActionMessages } from '@/components/app/use-action-messages';
import type { ActionFailureCode } from '@/lib/action-result';
import type { Tone } from '@/lib/marketplace';
import { formatPercent } from '@/lib/format';
import { attributeLabel, orderedReasons, reviewTone } from '@/lib/pipeline';
import type { ConcoreUnit, ReviewReason } from '@/pipeline/contracts';
import type { DraftView } from '@/server/queries/pipeline';

/** How many names a review explanation lists before it says how many more there are. */
const NAMES_SHOWN = 3;

/**
 * Words the pipeline screens share: a server function's failure (the pipeline's own storage is
 * DynamoDB, so `storage_unavailable` gets its own sentence here), a unit, and the texts of the
 * Bulk action bar.
 */
export function usePipelineMessages() {
  const t = useTranslations();
  const locale = useLocale();
  const messages = useActionMessages();

  const failure = (code: ActionFailureCode) => (code === 'storage_unavailable' ? t('pipeline.storageUnavailable') : messages.failure(code));

  /** Concore's unit values are display text already, except the German word for pieces. */
  const unit = (value: ConcoreUnit) => (value === 'Stück' ? t('pipeline.unitPiece') : value);

  /** A review reason's Chip label. Low confidence says the number: the lowest confidence of the draft's positions. */
  const reviewLabel = (draft: DraftView, reason: ReviewReason): string =>
    reason === 'low_confidence' && draft.review.lowConfidence
      ? t('pipeline.drafts.lowConfidence', { confidence: formatPercent(draft.review.lowConfidence.lowest, locale) })
      : t(`pipeline.reviewReason.${reason}`);

  /**
   * One chip for a table cell: the strongest review reason, and how many more there are.
   * TODO: Table cell with several Chips missing from the design system.
   */
  const reviewChip = (draft: DraftView): { label: string; tone: Tone } | undefined => {
    const [first, ...rest] = orderedReasons(draft.reviewReasons, draft.blockers);
    if (!first) return undefined;
    const reason = reviewLabel(draft, first);
    return {
      label: rest.length > 0 ? t('pipeline.drafts.reviewMore', { reason, count: rest.length }) : reason,
      tone: reviewTone(first, draft.blockers),
    };
  };

  /** The first few names, then how many more: "Material, Dicke, Höhe und 4 weitere". */
  const names = (all: string[]) => {
    const shown = all.slice(0, NAMES_SHOWN).join(', ');
    return all.length > NAMES_SHOWN ? t('pipeline.reviewDetail.more', { names: shown, count: all.length - NAMES_SHOWN }) : shown;
  };

  /** Why a draft has this review reason, with the draft's own facts: a sentence for the Chip's Tooltip. */
  const reviewDetail = (draft: DraftView, reason: ReviewReason): string => {
    const total = draft.positions;
    switch (reason) {
      case 'low_confidence': {
        const low = draft.review.lowConfidence;
        if (!low) return t('pipeline.reviewDetail.generic');
        return t('pipeline.reviewDetail.low_confidence', {
          total,
          count: low.positions,
          lowest: formatPercent(low.lowest, locale),
          threshold: formatPercent(low.threshold, locale),
        });
      }
      case 'handwritten':
        return t('pipeline.reviewDetail.handwritten', { total, count: draft.review.handwritten });
      case 'unit_unmapped': {
        const written = [...new Set(draft.unmapped.filter((attribute) => attribute.reason === 'unit').map((attribute) => attribute.value))];
        return written.length > 0 ? t('pipeline.reviewDetail.unit_unmapped', { unit: written.join(', ') }) : t('pipeline.reviewDetail.unitGeneric');
      }
      case 'property_unmapped': {
        const keys = [...new Set(draft.unmapped.map((attribute) => attributeLabel(attribute.key)))];
        return keys.length > 0 ? t('pipeline.reviewDetail.property_unmapped', { count: keys.length, names: names(keys) }) : t('pipeline.reviewDetail.unmappedGeneric');
      }
      case 'property_conflict':
        return draft.conflicts.length > 0
          ? t('pipeline.reviewDetail.property_conflict', { names: names(draft.conflicts.map((conflict) => conflict.label)) })
          : t('pipeline.reviewDetail.generic');
      case 'mandatory_missing':
        return draft.review.missing.length > 0
          ? t('pipeline.reviewDetail.mandatory_missing', { count: draft.review.missing.length, names: names(draft.review.missing) })
          : t('pipeline.reviewDetail.missingGeneric');
    }
  };

  /** Bulk action bar texts. Bamboo formats the amount itself (de-DE only, reported upstream). */
  const bulkTexts: TableBulkActions['texts'] = {
    action: (amount, instance, all) => t(all ? 'pipeline.bulk.actionAll' : 'pipeline.bulk.action', { amount, instance }),
    clear: t('pipeline.bulk.clear'),
  };

  return { bulkTexts, failure, fieldError: messages.fieldError, unit, reviewChip, reviewDetail, reviewLabel };
}
