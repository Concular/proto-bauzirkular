'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertText, Chip, KeyValue } from '@bamboo/components';
import { formatIndicator, formatMoney, formatPercent, formatQuantity, formatScore } from '@/lib/format';
import { chipStatus, type Tone } from '@/lib/marketplace';
import type { Fit, MatchReason } from '@/pipeline/matching';
import type { Confidence } from '@/pipeline/scoring';
import type { RouteView, VetoView } from '@/server/queries/draft-scores';
import type { DraftDetail, DraftView } from '@/server/queries/pipeline';
import { ScoreChoices } from './score-choices';
import { usePipelineMessages } from './use-pipeline-messages';

/** A match never carries a criterion that does not fit. */
const FIT_ORDER: readonly Exclude<Fit, 'no'>[] = ['yes', 'partial', 'unknown'];
const CONFIDENCE_TONE: Record<Confidence['level'], Tone> = { high: 'success', medium: 'warning', low: 'destructive' };

/**
 * How relevant it is to get the product out of the building, and what the number is made of:
 * vetoes, how far to trust it, the routes out (each valued in EUR, the best one in full), and
 * the environment potential that counts when no taker pays off.
 */
export function ScoreSection({ buildingId, product, classOptions }: { buildingId: string; product: DraftView; classOptions: DraftDetail['classOptions'] }) {
  const t = useTranslations('pipeline.drafts.score');
  const locale = useLocale();
  const score = product.score;
  if (!score) return null;
  const percent = (value: number) => formatPercent(Math.round(value * 100) / 100, locale);
  const titled = (title: string, value: number | undefined) => (value === undefined ? title : `${title} · ${percent(value)}`);
  const veto = (hit: VetoView) => t('vetoHit', { property: hit.property, value: hit.value === 'true' ? t('yes') : hit.value });
  const [best, ...others] = score.routes;
  const environment = score.environment;

  return (
    <section className="flex flex-col gap-gap-group">
      <h3 className="typo-heading-section text-fg-default">{titled(t('title'), score.total)}</h3>
      <p className="typo-body-sm text-fg-subtle">{t('hint')}</p>
      {score.excluded.length > 0 && <AlertText type="error" description={t('excluded', { reasons: score.excluded.map(veto).join(', ') })} />}
      {score.checks.length > 0 && <AlertText type="warning" description={t('check', { reasons: score.checks.map(veto).join(', ') })} />}
      <ConfidenceLine confidence={score.confidence} />
      {score.basis && (
        <p className="typo-body-md text-fg-default">
          {score.basis === 'route' && best
            ? t(`basis.route.${best.kind}`, { name: best.name })
            : t('basis.potential', { cap: environment?.score !== undefined && environment.potential !== undefined && environment.score > 0 ? percent(environment.potential / environment.score) : '' })}
        </p>
      )}
      <ScoreChoices buildingId={buildingId} product={product} classOptions={classOptions} />

      <h4 className="typo-heading-subsection text-fg-default">{t('routes')}</h4>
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
          {t(score.missingClass && (score.matchable.takeback || score.matchable.wanted) ? 'noClass' : !score.matchable.takeback && !score.matchable.wanted ? 'nothingLoaded' : 'noRoute')}
        </p>
      )}

      <h4 className="typo-heading-subsection text-fg-default">{titled(t('potential'), environment?.potential)}</h4>
      {environment ? (
        <dl className="flex flex-col gap-gap-stack">
          <KeyValue
            size="sm"
            label={t('reference')}
            value={environment.chosen ? t('referenceChosen', { name: environment.referenceName }) : t('referenceValue', { name: environment.referenceName, match: percent(environment.match) })}
          />
          {environment.gwpAvoided !== undefined && <KeyValue size="sm" label={t('gwpAvoided')} value={`${formatIndicator(environment.gwpAvoided, locale)} ${environment.gwpUnit ?? ''}`.trim()} />}
          {environment.gwpPerUnit !== undefined && (
            <KeyValue size="sm" label={t('gwpPerUnit')} value={`${formatIndicator(environment.gwpPerUnit, locale)} ${environment.gwpUnit ?? ''}`.trim()} />
          )}
          {!environment.sameUnit && <KeyValue size="sm" label={t('gwpAvoided')} value={t('otherUnit')} />}
          {environment.cpx !== undefined && <KeyValue size="sm" label={t('cpx')} value={formatScore(environment.cpx, 2, locale)} />}
          {environment.score !== undefined && <KeyValue size="sm" label={t('potentialRaw')} value={percent(environment.score)} />}
        </dl>
      ) : (
        <p className="typo-body-md text-fg-subtle">{t('noReference')}</p>
      )}
    </section>
  );
}

/** How far to trust the score, as a Chip, and the reasons that limit it, weakest first. */
function ConfidenceLine({ confidence }: { confidence: Confidence }) {
  const t = useTranslations('pipeline.drafts.score');
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-gap-tight">
      <div className="flex items-center gap-gap-cluster">
        <span className="typo-control-label text-fg-default">{t('confidence.label')}</span>
        <Chip size="xs" label={t(`confidence.${confidence.level}`)} status={chipStatus(CONFIDENCE_TONE[confidence.level])} />
      </div>
      {confidence.reasons.length > 0 && (
        <ul className="flex flex-col typo-body-sm text-fg-subtle">
          {confidence.reasons.map((reason) => (
            <li key={`${reason.code}-${reason.detail ?? ''}`}>
              {t(`confidence.reasons.${reason.code}`, { value: formatPercent(Math.round(reason.value * 100) / 100, locale), property: reason.detail ?? '' })}
            </li>
          ))}
        </ul>
      )}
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
  const heading = (route: RouteView) => `${t(`routeKind.${route.kind}`)}: ${route.name}${route.by || route.city ? ` (${[route.by, route.city].filter(Boolean).join(', ')})` : ''}`;
  return { t, locale, percent, reasons, heading, money: (value: number) => formatMoney(value, {}, locale) };
}

/** The best route in full: what it takes, what it brings, and how well it fits. Costs are not counted yet, and it says so. */
function RouteDetail({ route, unitOf }: { route: RouteView; unitOf: DraftView['unit'] }) {
  const { t, locale, percent, reasons, heading, money } = useRouteTexts();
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
        <span className="typo-control-label text-fg-default">{heading(route)}</span>
        <span className="typo-body-sm text-fg-subtle">{t('route.best', { score: percent(route.score) })}</span>
      </div>
      <dl className="flex flex-col gap-gap-stack">
        {items.map((item) => (
          <KeyValue key={item.key} size="sm" orientation="horizontal" label={item.label} value={item.value} />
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
      label={heading(route)}
      value={t('route.line', { score: percent(route.score), expected: money(route.expected), net: money(route.net), fit: percent(route.fit), reasons: reasons(route.reasons) })}
    />
  );
}
