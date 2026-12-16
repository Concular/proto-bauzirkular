'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertText, Button, Chip, KeyValue, Tooltip } from '@bamboo/components';
import { IconArrowRight, IconInfoCircle } from '@bamboo/icons';
import { formatIndicator, formatMoney, formatPercent, formatQuantity, formatScore } from '@/lib/format';
import { chipStatus, type Tone } from '@/lib/marketplace';
import type { Fit, MatchReason } from '@/pipeline/matching';
import type { Confidence, ConfidenceCode } from '@/pipeline/scoring';
import type { RouteView, VetoView } from '@/server/queries/draft-scores';
import type { DraftView } from '@/server/queries/pipeline';
import { CONCEPT_ICONS, CONFIDENCE_CONCEPT, ConceptHeading, ConceptIcon } from '@/components/app/concepts';
import { FigureRow, StatusRow } from './status-row';
import { usePipelineMessages } from './use-pipeline-messages';

/** A match never carries a criterion that does not fit. */
const FIT_ORDER: readonly Exclude<Fit, 'no'>[] = ['yes', 'partial', 'unknown'];
const CONFIDENCE_TONE: Record<Confidence['level'], Tone> = { high: 'success', medium: 'warning', low: 'destructive' };

/** Which tab resolves a confidence reason; reasons nobody can resolve in the panel have none. */
const RESOLVED_IN: Partial<Record<ConfidenceCode, ScoreTarget>> = {
  reference: 'match',
  unit_mismatch: 'match',
  no_reference: 'match',
  no_class: 'properties',
  veto_unanswered: 'properties',
};

export type ScoreTarget = 'match' | 'properties';

/**
 * The "Bewertung" tab: how relevant it is to get the product out of the building. The score and
 * how far to trust it first, then what is open (each with the tab that resolves it), then what
 * the number is made of: the routes out (each valued in EUR, the best one in full) and the
 * environment potential that counts when no taker pays off. What the draft is matched with is
 * the "Zuordnung" tab.
 */
export function ScoreTab({ product, onGoTo }: { product: DraftView; onGoTo: (target: ScoreTarget) => void }) {
  const t = useTranslations('pipeline.drafts.score');
  const locale = useLocale();
  const score = product.score;
  if (!score) return null;
  const percent = (value: number) => formatPercent(Math.round(value * 100) / 100, locale);
  const veto = (hit: VetoView) => t('vetoHit', { property: hit.property, value: hit.value === 'true' ? t('yes') : hit.value });
  const [best, ...others] = score.routes;
  const environment = score.environment;
  const { confidence } = score;
  const gwp = (value: number) => `${formatIndicator(value, locale)} ${environment?.gwpUnit ?? ''}`.trim();
  const basis =
    score.total === undefined
      ? t('notScored')
      : score.excluded.length > 0
        ? t('excluded', { reasons: score.excluded.map(veto).join(', ') })
        : score.basis === 'route' && best
          ? t(`basis.route.${best.kind}`, { name: best.name })
          : t('basis.potential', { cap: percent(score.potentialCap) });

  return (
    <div className="flex flex-col gap-layout-section-gap">
      <div className="flex flex-col gap-gap-tight">
        <div className="flex flex-wrap items-center gap-gap-cluster">
          <span className="typo-heading-page text-fg-default">{score.total === undefined ? '–' : percent(score.total)}</span>
          <Chip size="md" iconLeft={CONCEPT_ICONS.reliability} label={`${t('confidence.label')}: ${t(`confidence.${confidence.level}`)}`} status={chipStatus(CONFIDENCE_TONE[confidence.level])} />
          <Tooltip content={t('hint')}>
            <span className="flex text-fg-subtle">
              <IconInfoCircle aria-hidden="true" className="size-icon-size-sm" />
              <span className="sr-only">{t('hint')}</span>
            </span>
          </Tooltip>
        </div>
        <p className="typo-body-md text-fg-subtle">{basis}</p>
        {score.checks.length > 0 && <AlertText type="warning" description={t('check', { reasons: score.checks.map(veto).join(', ') })} />}
      </div>

      {confidence.reasons.length > 0 && (
        <section className="flex flex-col">
          <h4 className="typo-heading-subsection text-fg-default">{t('openItems', { count: confidence.reasons.length })}</h4>
          {confidence.reasons.map((reason) => {
            const target = RESOLVED_IN[reason.code];
            return (
              <StatusRow
                key={`${reason.code}-${reason.detail ?? ''}`}
                status={reason.value < 0.5 ? 'missing' : 'weak'}
                concept={CONFIDENCE_CONCEPT[reason.code]}
                label={t(`confidence.reasonTitle.${reason.code}`)}
                value={t(`confidence.reasons.${reason.code}`, { value: percent(reason.value), property: reason.detail ?? '' })}
              >
                {target && (
                  <Button variant="tertiary" size="s" iconRight={IconArrowRight} onClick={() => onGoTo(target)}>
                    {t(`goTo.${target}`)}
                  </Button>
                )}
              </StatusRow>
            );
          })}
        </section>
      )}

      <section className="flex flex-col gap-gap-stack">
        <ConceptHeading concept="route">{t('routes')}</ConceptHeading>
        {best ? (
          <>
            <RouteDetail route={best} unitOf={product.unit} />
            {others.map((route) => (
              <RouteLine key={`${route.kind}-${route.id}`} route={route} />
            ))}
            {score.routeCount > score.routes.length && <p className="typo-body-sm text-fg-subtle">{t('moreRoutes', { count: score.routeCount - score.routes.length })}</p>}
          </>
        ) : (
          <p className="typo-body-md text-fg-subtle">
            {t(!score.match.matchable.takeback && !score.match.matchable.wanted ? 'nothingLoaded' : score.match.productClass ? 'noRoute' : 'noClass')}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-gap-stack">
        <ConceptHeading concept="environment">{t('potential')}</ConceptHeading>
        {environment ? (
          <dl className="flex flex-col">
            <FigureRow label={t('reference')} value={environment.referenceName} />
            {environment.gwpPerUnit !== undefined && <FigureRow label={t('gwpPerUnit')} value={gwp(environment.gwpPerUnit)} />}
            <FigureRow label={t('gwpAvoided')}
              value={environment.gwpAvoided !== undefined ? gwp(environment.gwpAvoided) : environment.sameUnit ? t('unknown') : t('otherUnit')}
            />
            {environment.cpx !== undefined && <FigureRow label={t('cpx')} value={formatScore(environment.cpx, 2, locale)} />}
            {environment.score !== undefined && environment.potential !== undefined && (
              <FigureRow label={t('potentialLabel')}
                value={t('potentialValue', { raw: percent(environment.score), capped: percent(environment.potential), cap: percent(score.potentialCap) })}
              />
            )}
          </dl>
        ) : (
          <p className="typo-body-md text-fg-subtle">{t('noReference')}</p>
        )}
      </section>
    </div>
  );
}

function useRouteTexts() {
  const t = useTranslations('pipeline.drafts.score');
  const locale = useLocale();
  const percent = (value: number) => formatPercent(Math.round(value * 100) / 100, locale);
  const reasons = (all: MatchReason[]) =>
    FIT_ORDER.flatMap((fit) => {
      const criteria = all.filter((reason) => reason.fit === fit).map((reason) => t(`criterion.${reason.criterion}`));
      return criteria.length > 0 ? [t(`fit.${fit}`, { criteria: criteria.join(', ') })] : [];
    }).join(' · ');
  const nameOf = (route: RouteView) => `${route.name}${route.by || route.city ? ` (${[route.by, route.city].filter(Boolean).join(', ')})` : ''}`;
  const heading = (route: RouteView) => `${t(`routeKind.${route.kind}`)}: ${nameOf(route)}`;
  return { t, locale, percent, reasons, heading, nameOf, money: (value: number) => formatMoney(value, {}, locale) };
}

/** The best route in full: what it takes, what it brings, and how well it fits. Costs are not counted yet, and it says so. */
function RouteDetail({ route, unitOf }: { route: RouteView; unitOf: DraftView['unit'] }) {
  const { t, locale, percent, reasons, nameOf, money } = useRouteTexts();
  const { unit } = usePipelineMessages();
  const quantity = (value: number) => formatQuantity(value, unit(unitOf), locale);
  const items = [
    {
      key: 'quantity',
      label: t('route.quantity'),
      value:
        route.quantity === undefined
          ? t('route.quantityUnclear')
          : route.lotShare === undefined
            ? quantity(route.quantity)
            : t('route.quantityShare', { quantity: quantity(route.quantity), share: percent(route.lotShare) }),
    },
    {
      key: 'revenue',
      label: t(route.kind === 'wanted' ? 'route.revenueWanted' : 'route.revenueTakeback'),
      value: route.revenue === undefined ? t('route.priceUnknown') : route.cost === 'free' ? t('route.free') : money(route.revenue),
    },
    { key: 'co2', label: t('route.co2Value'), value: money(route.co2Value) },
    { key: 'net', label: t('route.net'), value: money(route.net) },
    { key: 'expected', label: t('route.expected'), value: t('route.expectedValue', { expected: money(route.expected), fit: percent(route.fit) }) },
    { key: 'fit', label: t('route.fit'), value: reasons(route.reasons) },
  ];
  return (
    <div className="flex flex-col gap-gap-stack rounded-lg border border-line-default p-inset">
      <div className="flex flex-col">
        <span className="flex items-center gap-gap-tight typo-control-label text-fg-default">
          <ConceptIcon concept={route.kind} label={t(`routeKind.${route.kind}`)} className="text-fg-subtle" />
          {nameOf(route)}
        </span>
        <span className="typo-body-sm text-fg-subtle">{t('route.best', { score: percent(route.score) })}</span>
      </div>
      <dl className="flex flex-col">
        {items.map((item) => (
          <FigureRow key={item.key} label={item.label} value={item.value} />
        ))}
      </dl>
      <p className="typo-body-sm text-fg-subtle">{t('route.costsLeftOut')}</p>
    </div>
  );
}

/** Another route in one line: its score, expected value and fit. */
function RouteLine({ route }: { route: RouteView }) {
  const { t, percent, reasons, heading, money } = useRouteTexts();
  return (
    <KeyValue
      size="sm"
      icon={CONCEPT_ICONS[route.kind]}
      label={heading(route)}
      value={t('route.line', { score: percent(route.score), expected: money(route.expected), net: money(route.net), fit: percent(route.fit), reasons: reasons(route.reasons) })}
    />
  );
}
