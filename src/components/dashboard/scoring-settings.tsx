'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertText, Button, Card, InputField, KeyValue, Table, useToast } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { useActionMessages } from '@/components/app/use-action-messages';
import { useTableTexts } from '@/components/app/use-table-texts';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { scoreStats } from '@/lib/dashboard';
import { EMPTY_VALUE, formatAmount, formatDateTime, formatLocaleNumber, formatPercent, formatQuantity, parseLocaleNumber } from '@/lib/format';
import { CRITERIA, type Criterion } from '@/pipeline/matching';
import { SCORING_LIMITS, type ScoringSettings } from '@/pipeline/scoring';
import { resetScoringSettingsAction, saveScoringSettingsAction } from '@/server/actions/scoring';
import type { BuildingDashboard } from '@/server/queries/dashboard';
import { ScoreBars } from './score-bars';

/** How many changed products the preview lists. */
const CHANGES_SHOWN = 10;

type FieldId = `part.${'environment' | 'takeback' | 'wanted'}` | `env.${'full_gwp_kg' | 'min_reference_match' | 'gwp_weight' | 'cpx_weight'}` | `criterion.${Criterion}`;

/**
 * One number of the settings: how to read it from the settings and write it back. `percent`
 * fields hold 0 to 1 and are typed as 0 to 100.
 */
type Field = { id: FieldId; get: (settings: ScoringSettings) => number; set: (settings: ScoringSettings, value: number) => void; min: number; max: number; percent?: boolean };

const weight = { min: SCORING_LIMITS.weight.min, max: SCORING_LIMITS.weight.max };
const FIELDS: Field[] = [
  ...(['environment', 'takeback', 'wanted'] as const).map((part) => ({
    id: `part.${part}` as const,
    get: (s: ScoringSettings) => s.parts[part],
    set: (s: ScoringSettings, v: number) => void (s.parts[part] = v),
    ...weight,
  })),
  { id: 'env.full_gwp_kg', get: (s) => s.environment.full_gwp_kg, set: (s, v) => void (s.environment.full_gwp_kg = v), ...SCORING_LIMITS.full_gwp_kg },
  {
    id: 'env.min_reference_match',
    get: (s) => s.environment.min_reference_match,
    set: (s, v) => void (s.environment.min_reference_match = v),
    min: 0,
    max: 100,
    percent: true,
  },
  { id: 'env.gwp_weight', get: (s) => s.environment.gwp_weight, set: (s, v) => void (s.environment.gwp_weight = v), ...weight },
  { id: 'env.cpx_weight', get: (s) => s.environment.cpx_weight, set: (s, v) => void (s.environment.cpx_weight = v), ...weight },
  ...CRITERIA.map((criterion) => ({
    id: `criterion.${criterion}` as const,
    get: (s: ScoringSettings) => s.criteria[criterion],
    // The criteria object is read-only in the type; the copy made in `parse` is ours to fill.
    set: (s: ScoringSettings, v: number) => void ((s.criteria as Record<Criterion, number>)[criterion] = v),
    ...weight,
  })),
];

type Form = Record<FieldId, string>;

const sameSettings = (a: ScoringSettings, b: ScoringSettings) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The scoring method of the organisation, explained and editable. Every change is scored at once
 * against this building's product drafts (saved settings against the settings in the form);
 * Save makes them the organisation's, so every draft score uses them.
 */
export function ScoringSettingsView({ data }: { data: BuildingDashboard }) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const texts = useTableTexts();
  const { unit } = usePipelineMessages();
  const { failure } = useActionMessages();
  const [pending, startTransition] = useTransition();
  const { settings: saved, defaults } = data.scoring;

  const toForm = (settings: ScoringSettings): Form =>
    Object.fromEntries(FIELDS.map((field) => [field.id, formatLocaleNumber(field.percent ? field.get(settings) * 100 : field.get(settings), locale)])) as Form;
  const [form, setForm] = useState<Form>(() => toForm(saved));

  // The form as settings: a field that does not parse keeps the saved value and shows an error.
  const { preview, errors } = useMemo(() => {
    const settings = structuredClone(saved);
    const fieldErrors: Partial<Record<FieldId, string>> = {};
    for (const field of FIELDS) {
      const value = parseLocaleNumber(form[field.id], locale);
      if (value === null || value < field.min || value > field.max) {
        fieldErrors[field.id] = t('scoring.invalid', { min: formatAmount(field.min, 2, locale), max: formatAmount(field.max, 2, locale) });
        continue;
      }
      field.set(settings, field.percent ? value / 100 : value);
    }
    return { preview: settings, errors: fieldErrors };
  }, [form, saved, locale, t]);

  const valid = Object.keys(errors).length === 0;
  const dirty = !sameSettings(preview, saved);
  const savedStats = useMemo(() => scoreStats(data.products, saved), [data.products, saved]);
  const previewStats = useMemo(() => scoreStats(data.products, preview), [data.products, preview]);
  const changes = useMemo(() => {
    const before = new Map(savedStats.products.map((product) => [`${product.auditId}/${product.documentId}/${product.productId}`, product.total]));
    return previewStats.products
      .map((product) => {
        const id = `${product.auditId}/${product.documentId}/${product.productId}`;
        return { id, name: product.name, amount: product.amount, unit: product.unit, saved: before.get(id), preview: product.total };
      })
      .filter((row) => row.saved !== row.preview)
      .sort((a, b) => Math.abs((b.preview ?? 0) - (b.saved ?? 0)) - Math.abs((a.preview ?? 0) - (a.saved ?? 0)));
  }, [savedStats, previewStats]);

  const percent = (value: number | undefined) => (value === undefined ? EMPTY_VALUE : formatPercent(Math.round(value * 100) / 100, locale));

  const save = () =>
    startTransition(async () => {
      // Settings equal to the defaults are not stored: the organisation then follows the defaults.
      const result = sameSettings(preview, defaults) ? await resetScoringSettingsAction() : await saveScoringSettingsAction(preview);
      if (!result.ok) {
        showToast({ type: 'error', message: failure(result.code) });
        return;
      }
      showToast({ type: 'success', message: t(sameSettings(preview, defaults) ? 'scoring.reset' : 'scoring.saved') });
      router.refresh();
    });

  const input = (field: Field, label: string, helperText?: string) => (
    <InputField
      key={field.id}
      label={label}
      inputMode="decimal"
      value={form[field.id]}
      onChange={(event) => setForm((current) => ({ ...current, [field.id]: event.target.value }))}
      postfix={field.percent ? '%' : field.id === 'env.full_gwp_kg' ? 'kg CO₂e' : undefined}
      helperText={helperText}
      error={errors[field.id]}
    />
  );
  const field = (id: FieldId) => FIELDS.find((candidate) => candidate.id === id)!;

  return (
    <div className="grid grid-cols-1 gap-layout-gutter xl:grid-cols-2">
      <div className="flex flex-col gap-gap-stack">
        <Card title={t('scoring.methodTitle')}>
          <div className="flex flex-col gap-gap-stack">
            <p className="typo-body-md max-w-content-prose-max-width">{t('scoring.method')}</p>
            <p className="typo-body-sm text-fg-subtle">
              {data.scoring.updatedAt ? t('scoring.savedAt', { date: formatDateTime(data.scoring.updatedAt, locale) }) : t('scoring.defaultsInUse')}
            </p>
            {dirty && <AlertText type="warning" description={t('scoring.unsaved')} />}
            <div className="flex flex-wrap gap-gap-cluster">
              <Button variant="primary" onClick={save} loading={pending} disabled={!dirty || !valid || pending}>
                {t('scoring.save')}
              </Button>
              <Button variant="tertiary" onClick={() => setForm(toForm(saved))} disabled={!dirty || pending}>
                {t('scoring.discard')}
              </Button>
              <Button variant="tertiary" onClick={() => setForm(toForm(defaults))} disabled={sameSettings(preview, defaults) || pending}>
                {t('scoring.defaults')}
              </Button>
            </div>
          </div>
        </Card>

        <Card title={t('scoring.parts.title')}>
          <div className="flex flex-col gap-gap-stack">
            {input(field('part.environment'), `${t('scoring.parts.environment')} · ${t('scoring.weight')}`, t('scoring.parts.environmentHelp'))}
            {input(field('part.takeback'), `${t('scoring.parts.takeback')} · ${t('scoring.weight')}`, t('scoring.parts.takebackHelp'))}
            {input(field('part.wanted'), `${t('scoring.parts.wanted')} · ${t('scoring.weight')}`, t('scoring.parts.wantedHelp'))}
          </div>
        </Card>

        <Card title={t('scoring.environment.title')}>
          <div className="grid grid-cols-1 gap-gap-stack md:grid-cols-2">
            {input(field('env.full_gwp_kg'), t('scoring.environment.fullGwp'), t('scoring.environment.fullGwpHelp'))}
            {input(field('env.min_reference_match'), t('scoring.environment.minMatch'), t('scoring.environment.minMatchHelp'))}
            {input(field('env.gwp_weight'), t('scoring.environment.gwpWeight'))}
            {input(field('env.cpx_weight'), t('scoring.environment.cpxWeight'))}
          </div>
        </Card>

        <Card title={t('scoring.criteria.title')} subtitle={t('scoring.criteria.help')}>
          <div className="grid grid-cols-2 gap-gap-stack md:grid-cols-4">{CRITERIA.map((criterion) => input(field(`criterion.${criterion}`), t(`scoring.criteria.${criterion}`)))}</div>
        </Card>
      </div>

      <div className="flex flex-col gap-gap-stack">
        <Card title={t('scoring.previewTitle')} subtitle={t('scoring.previewSubtitle')}>
          {data.products.length === 0 ? (
            <p className="typo-body-sm text-fg-subtle">{t('noProducts')}</p>
          ) : (
            <div className="flex flex-col gap-gap-stack">
              <div className="flex flex-wrap gap-layout-gutter">
                <KeyValue label={t('scoring.meanChange')} value={t('scoring.meanValue', { saved: percent(savedStats.mean), preview: percent(previewStats.mean) })} />
                <KeyValue label={t('scores.scored')} value={`${formatAmount(savedStats.scored, 0, locale)} → ${formatAmount(previewStats.scored, 0, locale)}`} />
                <KeyValue label={t('scoring.changed')} value={formatAmount(changes.length, 0, locale)} />
              </div>
              <div className="flex gap-gap-cluster typo-body-sm text-fg-subtle">
                <span className="flex items-center gap-gap-tight">
                  <span aria-hidden className="size-indicator-size-sm rounded-xs bg-data-neutral" />
                  {t('scoring.savedSeries')}
                </span>
                <span className="flex items-center gap-gap-tight">
                  <span aria-hidden className="size-indicator-size-sm rounded-xs bg-data-1" />
                  {t('scoring.previewSeries')}
                </span>
              </div>
              <ScoreBars label={t('scoring.previewSubtitle')} series={previewStats.buckets} compare={savedStats.buckets} />
              <div className="h-shell-panel-width">
                <Table
                  label={t('scoring.changesTitle')}
                  className="h-full"
                  toolbar={false}
                  data={changes.slice(0, CHANGES_SHOWN)}
                  getRowId={(row) => row.id}
                  rowLabel={(row) => row.name}
                  empty={{ icon: IconSearchOff, description: t('scoring.noChanges') }}
                  texts={texts}
                  columns={[
                    { id: 'name', header: t('scores.product'), value: (row) => row.name, width: 200 },
                    { id: 'amount', header: t('scores.amount'), value: (row) => formatQuantity(row.amount, unit(row.unit), locale), width: 100 },
                    { id: 'saved', header: t('scoring.savedSeries'), value: (row) => percent(row.saved), width: 100 },
                    { id: 'preview', header: t('scoring.previewSeries'), value: (row) => percent(row.preview), width: 120 },
                  ]}
                />
              </div>
            </div>
          )}
        </Card>

        <Card title={t('scoring.sourcesTitle')}>
          <div className="flex flex-col gap-gap-tight">
            <KeyValue
              orientation="horizontal"
              size="sm"
              label={t('scoring.catalog')}
              value={
                data.scoring.catalogSyncedAt
                  ? t('scoring.catalogSynced', { count: formatAmount(data.scoring.catalogEntries, 0, locale), date: formatDateTime(data.scoring.catalogSyncedAt, locale) })
                  : t('scoring.catalogNever', { count: formatAmount(data.scoring.catalogEntries, 0, locale) })
              }
            />
            <KeyValue orientation="horizontal" size="sm" label={t('scoring.takebackSystems')} value={formatAmount(data.scoring.takebackSystems, 0, locale)} />
            <KeyValue orientation="horizontal" size="sm" label={t('scoring.wantedOpen')} value={formatAmount(data.scoring.wantedOpen, 0, locale)} />
            <p className="typo-body-sm text-fg-subtle">{t('scoring.noLocation')}</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
