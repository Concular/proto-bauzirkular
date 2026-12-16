'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { Tooltip } from '@bamboo/components';
import {
  IconActivity,
  IconCube,
  IconFolder,
  IconInfoCircle,
  IconLayoutList,
  IconLeaf,
  IconRefresh,
  IconRuler2,
  IconSearch,
  IconSum,
} from '@bamboo/icons';
// Bamboo exports about 70 Tabler icons and none for these concepts (recognition, handwriting,
// product class, matching, score, reliability, rules, routes, price). This prototype treats
// Bamboo as a reference, so it takes them from Tabler, the set Bamboo is drawn from, outline
// only. They belong in Bamboo's icon set: add them to its Figma icon page and `src/icons`.
import {
  IconBan,
  IconCategory,
  IconCurrencyEuro,
  IconGauge,
  IconLink,
  IconListDetails,
  IconRoute,
  IconScan,
  IconStack2,
  IconTarget,
  IconWriting,
} from '@tabler/icons-react'; // check-ui-ignore: concept icons missing from Bamboo (see above)
import type { ConfidenceCode } from '@/pipeline/scoring';
import type { ReviewReason } from '@/pipeline/contracts';

/**
 * The prototype's concepts, each with one icon wherever it appears: a review chip, a tab, a row,
 * a heading, a figure. The same icon in two places says "this is the same thing", e.g. the
 * recognition chip on a draft and the recognition item in its score. Navigation uses the same
 * icons for documents, runs, drafts, the catalogue, take-back systems and wanted records.
 */
export const CONCEPT_ICONS = {
  details: IconInfoCircle,
  documents: IconFolder,
  runs: IconActivity,
  drafts: IconLayoutList,
  instances: IconStack2,
  recognition: IconScan,
  handwriting: IconWriting,
  unit: IconRuler2,
  properties: IconListDetails,
  productClass: IconCategory,
  matching: IconLink,
  reference: IconCube,
  takeback: IconRefresh,
  wanted: IconSearch,
  score: IconGauge,
  reliability: IconTarget,
  route: IconRoute,
  price: IconCurrencyEuro,
  amount: IconSum,
  environment: IconLeaf,
  rule: IconBan,
} as const;

export type Concept = keyof typeof CONCEPT_ICONS;

/** The concept a review reason is about. */
export const REVIEW_CONCEPT: Record<ReviewReason, Concept> = {
  low_confidence: 'recognition',
  handwritten: 'handwriting',
  unit_unmapped: 'unit',
  property_unmapped: 'properties',
  property_conflict: 'properties',
  mandatory_missing: 'properties',
};

/** The concept a reason that limits a score's reliability is about. */
export const CONFIDENCE_CONCEPT: Record<ConfidenceCode, Concept> = {
  extraction: 'recognition',
  reference: 'reference',
  unit_mismatch: 'unit',
  no_reference: 'reference',
  no_class: 'productClass',
  open_criteria: 'route',
  price_unknown: 'price',
  amount_unclear: 'amount',
  veto_unanswered: 'rule',
};

const SIZE = { sm: 'size-icon-size-sm', md: 'size-icon-size-md' } as const;

/**
 * A concept's icon. With `label`, it stands alone: the label is its Tooltip and accessible name
 * (for dense places where the word would repeat). Without, it is decorative next to a visible
 * word, which keeps the meaning.
 */
export function ConceptIcon({ concept, label, size = 'sm', className }: { concept: Concept; label?: string; size?: keyof typeof SIZE; className?: string }) {
  const Icon = CONCEPT_ICONS[concept];
  const icon = <Icon aria-hidden="true" className={clsx(SIZE[size], 'shrink-0', className)} />;
  if (!label) return icon;
  return (
    <Tooltip content={label}>
      <span className="inline-flex">
        {icon}
        <span className="sr-only">{label}</span>
      </span>
    </Tooltip>
  );
}

/** A heading with its concept's icon in front. */
export function ConceptHeading({ concept, children, level = 4 }: { concept: Concept; children: string; level?: 3 | 4 }) {
  const Tag = level === 3 ? 'h3' : 'h4';
  return (
    <Tag className={clsx('flex items-center gap-gap-tight text-fg-default', level === 3 ? 'typo-heading-section' : 'typo-heading-subsection')}>
      <ConceptIcon concept={concept} size="md" className="text-fg-subtle" />
      {children}
    </Tag>
  );
}

/** The concept's name, for a Tooltip or a screen reader. */
export function useConceptLabel() {
  const t = useTranslations('concepts');
  return (concept: Concept) => t(concept);
}
