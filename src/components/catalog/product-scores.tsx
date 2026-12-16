'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Card, Chip, KeyValue, SegmentedControl, Table } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount, formatIndicator, formatPercent, formatScore } from '@/lib/format';
import { toSearch } from '@/lib/search-params';
import type { ProductScores } from '@/server/queries/catalog-product';

const DGNB_ASPECTS = ['ZI1', 'ZI4', 'ZI5', 'ZI6', 'ZI7'] as const;
/** The reasons Concore gives for rows BBSR could not score; any other is shown as its code. */
const BBSR_UNSCORED_REASONS = ['eol_missing', 'contamination_missing', 'deconstruction_class_missing', 'density_missing'] as const;
/** Bamboo's Segmented control takes five segments at most. */
const MAX_SCHEMES = 5;

/**
 * One product of Concore's catalogue with what the Concular app shows in its product details:
 * the GWP of one reference unit per life-cycle module, and the circularity scores of the three
 * systems (Concular CPX, DGNB ZI, BBSR ZI). Read-only; the certification the GWP is calculated
 * with is in the URL.
 */
export function ProductScoresView({ scores }: { scores: ProductScores }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const texts = useTableTexts();

  const unit = scores.referenceUnit ? t(`catalog.units.${scores.referenceUnit as 'M'}`) : undefined;
  const schemeKey = (pair: { certification: string; conformity: string }) => `${pair.certification}|${pair.conformity}`;
  const allSchemes = scores.options.flatMap((option) => option.certifications.map((certification) => ({ certification, conformity: option.conformity })));
  // TODO: Select missing from the design system. With more than five pairs the rest cannot be picked here.
  const schemes = allSchemes.slice(0, MAX_SCHEMES);
  if (scores.selected && !schemes.some((pair) => schemeKey(pair) === schemeKey(scores.selected!))) schemes[MAX_SCHEMES - 1] = scores.selected;
  const schemeLabel = (pair: { certification: string; conformity: string }) => `${pair.certification} · ${pair.conformity}`;

  const lca = scores.lca;
  const gwp = lca?.gwp;
  const gwpValue = (value: number | undefined) => (!gwp ? undefined : value === undefined ? formatIndicator(value, locale) : `${formatIndicator(value, locale)} ${gwp.unit}`);
  const mass = (value: number) => `${formatScore(value, 2, locale)} kg`;
  const moduleD = gwp?.modules.find((entry) => entry.module === 'd')?.value;

  const cpxAnswer = (qualification: string | undefined) => (!qualification ? t('catalogScores.unanswered') : qualification === 'Unterschiedlich' ? t('catalogScores.mixed') : qualification);
  const dgnb = DGNB_ASPECTS.flatMap((aspect) => scores.dgnbZi.find((row) => row.aspect === aspect) ?? []);
  const reason = (code: string) => ((BBSR_UNSCORED_REASONS as readonly string[]).includes(code) ? t(`catalogScores.unscoredReasons.${code as (typeof BBSR_UNSCORED_REASONS)[number]}`) : code);
  const points = (indicator: { value: number | undefined; coverage: number | undefined }) =>
    indicator.value === undefined ? undefined : t('catalogScores.points', { value: formatScore(indicator.value, 1, locale) });

  return (
    <>
      <AppHeader title={scores.name}>
        <Chip label={t(`catalog.type.${scores.type}`)} />
      </AppHeader>
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('catalogScores.back'), href: '/catalog' }, { label: scores.name }]} />

        <Card appearance="outlined" title={t('catalogScores.classification')} className="shrink-0">
          <dl className="flex flex-wrap gap-layout-gutter">
            <KeyValue label={t('catalog.typeLabel')} value={t(`catalog.type.${scores.type}`)} />
            <KeyValue label={t('catalog.din')} value={scores.dinCategory} />
            <KeyValue label={t('catalog.unit')} value={unit} />
            <KeyValue label={t('catalog.lifeSpan')} value={scores.lifeSpan === undefined ? undefined : formatAmount(scores.lifeSpan, 0, locale)} />
            {lca && unit && <KeyValue label={t('catalogScores.massPerUnit', { unit })} value={mass(lca.massKg)} />}
            <KeyValue label={t('catalogScores.concoreId')} value={scores.id} />
          </dl>
        </Card>

        <Card appearance="outlined" title={t('catalogScores.impactTitle', { unit: unit ?? '' })} className="shrink-0">
          <div className="flex flex-col gap-gap-stack">
            {schemes.length > 1 && scores.selected && (
              <SegmentedControl
                label={t('catalogScores.scheme')}
                size="s"
                className="self-start"
                value={schemeKey(scores.selected)}
                options={schemes.map((pair) => ({ value: schemeKey(pair), label: schemeLabel(pair) }))}
                onChange={(value) => {
                  const pair = schemes.find((entry) => schemeKey(entry) === value);
                  if (pair) router.push(`${pathname}${toSearch(pair)}`);
                }}
              />
            )}
            {!unit ? (
              <AlertBox type="info" description={t('catalogScores.noUnit')} />
            ) : !scores.selected ? (
              <AlertBox type="info" description={t('catalogScores.noScheme')} />
            ) : !lca || !gwp ? (
              <AlertBox type="warning" description={t('catalogScores.noCalculation', { unit })} />
            ) : (
              <>
                {!lca.compliant && <AlertBox type="warning" description={t('catalogScores.notCompliant', { scheme: schemeLabel(scores.selected) })} />}
                <dl className="flex flex-wrap gap-layout-gutter">
                  <KeyValue label={t('catalogScores.scheme')} value={schemeLabel(scores.selected)} />
                  <KeyValue label={t('catalogScores.gwpTotal')} value={gwpValue(gwp.total)} />
                  {gwp.modules.map((entry) => (
                    <KeyValue key={entry.module} label={t(`catalogScores.modules.${entry.module}`)} value={gwpValue(entry.value)} />
                  ))}
                </dl>
                <p className="typo-body-sm text-fg-subtle">
                  {[
                    gwp.dInTotal ? t('catalogScores.gwpInclD', { value: gwpValue(moduleD) ?? '' }) : t('catalogScores.gwpExclD'),
                    t('catalogScores.studyPeriod', { years: formatAmount(lca.buildingLifeSpan, 0, locale) }),
                  ].join(' · ')}
                </p>
              </>
            )}
          </div>
        </Card>

        {lca && gwp && (
          <Table
            label={t('catalogScores.datasets')}
            title={t('catalogScores.datasets')}
            className="min-h-72 shrink-0"
            data={lca.epds}
            getRowId={(row) => row.id}
            empty={{ icon: IconSearchOff, description: t('catalogScores.noDatasets') }}
            texts={texts}
            columns={[
              { id: 'name', header: t('catalogScores.dataset'), value: (row) => row.name ?? row.material ?? '', sortable: false, width: 420 },
              // Formatted here, not by the Table: its number cells are de-DE only.
              { id: 'mass', header: t('catalogScores.mass'), value: (row) => mass(row.massKg), sortable: false, width: 140 },
              { id: 'share', header: t('catalogScores.massShare'), value: (row) => (lca.massKg > 0 ? formatPercent(Math.round((row.massKg / lca.massKg) * 100) / 100, locale) : ''), sortable: false, width: 160 },
              { id: 'replacements', header: t('catalogScores.replacements'), value: (row) => formatAmount(row.replacements, 0, locale), sortable: false, width: 140 },
              { id: 'gwp', header: t('catalogScores.gwp', { unit: gwp.unit }), value: (row) => formatIndicator(row.gwpTotal, locale), sortable: false, width: 180 },
            ]}
          />
        )}

        <Card appearance="outlined" title={t('catalogScores.cpxTitle')} className="shrink-0">
          <dl className="flex flex-wrap gap-layout-gutter">
            <KeyValue label={t('catalogScores.cpxTotal')} value={scores.cpx.total === undefined ? undefined : formatScore(scores.cpx.total, 2, locale)} />
            <KeyValue label={t('catalogScores.cpxPreuse')} value={scores.cpx.preuse === undefined ? undefined : formatScore(scores.cpx.preuse, 2, locale)} />
            <KeyValue label={t('catalogScores.cpxPostuse')} value={scores.cpx.postuse === undefined ? undefined : formatScore(scores.cpx.postuse, 2, locale)} />
          </dl>
        </Card>
        <Table
          label={t('catalogScores.cpxTitle')}
          className="min-h-72 shrink-0"
          data={scores.cpx.dimensions}
          getRowId={(row) => row.key}
          empty={{ icon: IconSearchOff, description: '' }}
          texts={texts}
          columns={[
            { id: 'dimension', header: t('catalogScores.dimension'), value: (row) => t(`catalogScores.cpxDimensions.${row.key}`), sortable: false, width: 260 },
            { id: 'answer', header: t('catalogScores.answer'), value: (row) => cpxAnswer(row.qualification), sortable: false, width: 520 },
            { id: 'score', header: t('catalogScores.score'), value: (row) => formatScore(row.score, 2, locale), sortable: false, width: 120 },
          ]}
        />

        <Table
          label={t('catalogScores.dgnbTitle')}
          title={t('catalogScores.dgnbTitle')}
          className="min-h-72 shrink-0"
          data={dgnb}
          getRowId={(row) => row.aspect}
          empty={{ icon: IconSearchOff, description: t('catalogScores.noDgnb') }}
          texts={texts}
          columns={[
            { id: 'aspect', header: t('catalogScores.aspect'), value: (row) => `${row.aspect} ${t(`catalogScores.aspects.${row.aspect as 'ZI1'}`)}`, sortable: false, width: 320 },
            // Concore's class term as it is: the labels are in /circularity/rules, which the SDK here does not have yet.
            { id: 'class', header: t('catalogScores.class'), value: (row) => (!row.circularityClass ? t('catalogScores.unanswered') : row.circularityClass === 'mixed' ? t('catalogScores.mixed') : row.circularityClass), sortable: false, width: 320 },
            { id: 'score', header: t('catalogScores.score'), value: (row) => formatScore(row.score, 2, locale), sortable: false, width: 120 },
            { id: 'declared', header: t('catalogScores.declared'), value: (row) => t('catalogScores.declaredOf', { declared: row.declared, relevant: row.relevant }), sortable: false, width: 160 },
          ]}
        />
        <p className="typo-body-sm text-fg-subtle">{t('catalogScores.dgnbNote')}</p>

        <Card appearance="outlined" title={t('catalogScores.bbsrTitle')} className="shrink-0">
          {scores.bbsr && (scores.bbsr.rp.value !== undefined || scores.bbsr.zp.value !== undefined) ? (
            <div className="flex flex-col gap-gap-stack">
              <dl className="flex flex-wrap gap-layout-gutter">
                {(['rp', 'zp'] as const).map((key) => {
                  const indicator = scores.bbsr![key];
                  return (
                    <KeyValue
                      key={key}
                      label={t(`catalogScores.${key}`)}
                      value={[points(indicator), indicator.coverage === undefined ? undefined : t('catalogScores.coverage', { share: formatPercent(Math.round(indicator.coverage * 100) / 100, locale) })].filter(Boolean).join(' · ') || undefined}
                    />
                  );
                })}
              </dl>
              <p className="typo-body-sm text-fg-subtle">
                {[
                  t('catalogScores.bbsrNote'),
                  ...[...scores.bbsr.unscored]
                    .sort((a, b) => (b.share ?? 0) - (a.share ?? 0))
                    .map((entry) => `${reason(entry.reason)}${entry.share === undefined ? '' : ` ${formatPercent(Math.round(entry.share * 100) / 100, locale)}`}`),
                ].join(' · ')}
              </p>
            </div>
          ) : (
            <p className="typo-body-md text-fg-subtle">
              {[t('catalogScores.noBbsr'), ...(scores.bbsr?.unscored ?? []).map((entry) => reason(entry.reason))].join(' · ')}
            </p>
          )}
        </Card>
      </main>
    </>
  );
}
