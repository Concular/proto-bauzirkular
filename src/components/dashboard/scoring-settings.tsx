'use client';

import { type ReactNode, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertText, Button, Card, IconButton, KeyValue, SegmentedSelection, useToast } from '@bamboo/components';
import { IconPlus, IconTrash } from '@bamboo/icons';
import { ConceptHeading } from '@/components/app/concepts';
import { SectionCard } from '@/components/app/section-card';
import { SelectField } from '@/components/app/select-field';
import { useActionMessages } from '@/components/app/use-action-messages';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { scoreStats } from '@/lib/dashboard';
import { EMPTY_VALUE, formatAmount, formatDateTime, formatMoney, formatPercent, formatQuantity } from '@/lib/format';
import { CRITERIA, type Criterion } from '@/pipeline/matching';
import { SCORING_LIMITS, SCORING_STEPS, type ScoringSettings, type VetoEffect, type VetoRule, vetoProperty } from '@/pipeline/scoring';
import { resetScoringSettingsAction, saveScoringSettingsAction } from '@/server/actions/scoring';
import type { BuildingDashboard, VetoPropertyOption } from '@/server/queries/dashboard';
import { ScoreBars } from './score-bars';

/** How many changed products the preview lists. */
const CHANGES_SHOWN = 10;

type Level = '0' | '1' | '2' | '3';

/** What a tenth of the full mark scores on the log scale both value and GWP use. */
const tenthScore = (full: number) => Math.log10(1 + full / 10) / Math.log10(1 + full);

const sameSettings = (a: ScoringSettings, b: ScoringSettings) => JSON.stringify(a) === JSON.stringify(b);

/** A rule on this property that triggers on its first value: yes for a yes/no property, the first choice otherwise. */
const ruleOn = (option: VetoPropertyOption, effect: VetoEffect = 'exclude'): VetoRule => ({
  property: option.slug,
  value: option.type === 'boolean' ? 'true' : (option.choices[0]?.value ?? ''),
  effect,
});

/**
 * The method of the organisation, explained and editable, in two groups. Matching ("Zuordnung"):
 * when a product found by name counts as the reference, and how the match criteria weigh. Scoring
 * ("Bewertung"): the vetoes, how routes out of the building are valued in EUR, the environment
 * potential. Every change
 * is scored at once against this building's product drafts (saved settings against the settings
 * chosen here); Save makes them the organisation's, so every draft score uses them.
 */
export function ScoringSettingsView({ data }: { data: BuildingDashboard }) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const { unit } = usePipelineMessages();
  const { failure } = useActionMessages();
  const [pending, startTransition] = useTransition();
  const { settings: saved, defaults } = data.scoring;
  const [preview, setPreview] = useState<ScoringSettings>(saved);
  const change = (update: (draft: ScoringSettings) => void) =>
    setPreview((current) => {
      const next = structuredClone(current);
      update(next);
      return next;
    });

  const dirty = !sameSettings(preview, saved);
  const complete = preview.vetoes.every((rule) => rule.property.trim() && rule.value.trim());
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
  const shareOf = (weight: number, weights: number[]) => {
    const total = weights.reduce((sum, value) => sum + value, 0);
    return total > 0 ? weight / total : 0;
  };
  const money = (value: number) => formatMoney(value, {}, locale);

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

  const levels = SCORING_STEPS.weight.map((level) => ({ value: String(level) as Level, label: t(`scoring.levels.${level}`) }));
  /** A weight as four levels, with the share of its group it gets. */
  const weightRow = (key: string, label: string, description: string | undefined, value: number, group: number[], set: (draft: ScoringSettings, level: number) => void) => (
    <SettingRow key={key} label={label} description={description} share={percent(shareOf(value, group))}>
      <SegmentedSelection<Level> label={label} hideLabel options={levels} value={String(value) as Level} onChange={(level) => change((draft) => set(draft, Number(level)))} disabled={pending} />
    </SettingRow>
  );
  /** A setting with a few fixed steps. */
  const stepRow = (key: string, label: string, description: string, steps: readonly number[], value: number, stepLabel: (step: number) => string, set: (draft: ScoringSettings, step: number) => void) => (
    <SettingRow key={key} label={label} description={description}>
      <SegmentedSelection
        label={label}
        hideLabel
        options={steps.map((step) => ({ value: String(step), label: stepLabel(step) }))}
        value={String(value)}
        onChange={(step) => change((draft) => set(draft, Number(step)))}
        disabled={pending}
      />
    </SettingRow>
  );

  const environmentWeights = [preview.environment.gwp_weight, preview.environment.cpx_weight];
  const criterionWeights = CRITERIA.map((criterion) => preview.matching.criteria[criterion]);
  // A new rule starts on a yes/no property where there is one: its value then always fits.
  const firstProperty = data.scoring.properties.find((property) => property.type === 'boolean') ?? data.scoring.properties[0];
  const tonnes = (kg: number) => formatAmount(kg / 1000, 0, locale);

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
            {!complete && <AlertText type="error" description={t('scoring.vetoes.incomplete')} />}
            <div className="flex flex-wrap gap-gap-cluster">
              <Button variant="primary" onClick={save} loading={pending} disabled={!dirty || !complete || pending}>
                {t('scoring.save')}
              </Button>
              <Button variant="tertiary" onClick={() => setPreview(saved)} disabled={!dirty || pending}>
                {t('scoring.discard')}
              </Button>
              <Button variant="tertiary" onClick={() => setPreview(defaults)} disabled={sameSettings(preview, defaults) || pending}>
                {t('scoring.defaults')}
              </Button>
            </div>
          </div>
        </Card>

        <div className="pt-gap-stack">
          <ConceptHeading concept="matching" level={3}>
            {t('scoring.groups.matching')}
          </ConceptHeading>
        </div>
        <SectionCard concept="reference" title={t('scoring.reference.title')} subtitle={t('scoring.reference.subtitle')}>
          <SettingRows>
            {stepRow('minMatch', t('scoring.environment.minMatch'), t('scoring.environment.minMatchHelp', { share: percent(preview.matching.min_reference_match) }), SCORING_STEPS.min_reference_match, preview.matching.min_reference_match, (match) => t(`scoring.environment.matchSteps.${SCORING_STEPS.min_reference_match.indexOf(match as 0.3) as 0 | 1 | 2}`), (draft, match) => void (draft.matching.min_reference_match = match))}
          </SettingRows>
        </SectionCard>

        <SectionCard title={t('scoring.criteria.title')} subtitle={t('scoring.criteria.help')}>
          <SettingRows shareHeader={t('scoring.shareHeader')}>
            {CRITERIA.map((criterion) =>
              weightRow(
                criterion,
                t(`scoring.criteria.${criterion}`),
                undefined,
                preview.matching.criteria[criterion],
                criterionWeights,
                // The criteria object is read-only in the type; the clone made in `change` is ours to fill.
                (draft, level) => void ((draft.matching.criteria as Record<Criterion, number>)[criterion] = level),
              ),
            )}
          </SettingRows>
        </SectionCard>

        <div className="pt-gap-stack">
          <ConceptHeading concept="score" level={3}>
            {t('scoring.groups.scoring')}
          </ConceptHeading>
        </div>
        <SectionCard concept="rule" title={t('scoring.vetoes.title')} subtitle={t('scoring.vetoes.subtitle')}>
          <div className="flex flex-col divide-y divide-line-default">
            {preview.vetoes.map((rule, index) => (
              <VetoRow
                key={index}
                rule={rule}
                properties={data.scoring.properties}
                disabled={pending}
                onChange={(next) => change((draft) => void (draft.vetoes[index] = next))}
                onRemove={() => change((draft) => void draft.vetoes.splice(index, 1))}
              />
            ))}
          </div>
          {preview.vetoes.length === 0 && <p className="typo-body-sm text-fg-subtle">{t('scoring.vetoes.none')}</p>}
          <div className="pt-gap-stack">
            <Button
              variant="tertiary"
              size="s"
              iconLeft={IconPlus}
              disabled={pending || preview.vetoes.length >= SCORING_LIMITS.vetoes}
              onClick={() => change((draft) => void draft.vetoes.push(firstProperty ? ruleOn(firstProperty) : { property: '', value: '', effect: 'exclude' }))}
            >
              {t('scoring.vetoes.add')}
            </Button>
          </div>
        </SectionCard>

        <SectionCard concept="route" title={t('scoring.routes.title')} subtitle={t('scoring.routes.subtitle')}>
          <SettingRows>
            {stepRow('co2', t('scoring.routes.co2Price'), t('scoring.routes.co2PriceHelp'), SCORING_STEPS.co2_price_eur_t, preview.routes.co2_price_eur_t, (step) => t('scoring.routes.perTonne', { value: formatAmount(step, 0, locale) }), (draft, step) => void (draft.routes.co2_price_eur_t = step))}
            {stepRow('full', t('scoring.routes.fullValue'), t('scoring.routes.fullValueHelp', { tenth: money(preview.routes.full_value_eur / 10), score: percent(tenthScore(preview.routes.full_value_eur)) }), SCORING_STEPS.full_value_eur, preview.routes.full_value_eur, (step) => t('scoring.routes.euros', { value: formatAmount(step, 0, locale) }), (draft, step) => void (draft.routes.full_value_eur = step))}
            {stepRow('cap', t('scoring.routes.potentialCap'), t('scoring.routes.potentialCapHelp'), SCORING_STEPS.potential_cap, preview.routes.potential_cap, (step) => percent(step), (draft, step) => void (draft.routes.potential_cap = step))}
          </SettingRows>
        </SectionCard>

        <SectionCard concept="environment" title={t('scoring.environment.title')} subtitle={t('scoring.environment.subtitle')}>
          <SettingRows shareHeader={t('scoring.shareHeader')}>
            {weightRow('gwp', t('scoring.environment.gwp'), t('scoring.environment.gwpHelp'), preview.environment.gwp_weight, environmentWeights, (draft, level) => void (draft.environment.gwp_weight = level))}
            {weightRow('cpx', t('scoring.environment.cpx'), t('scoring.environment.cpxHelp'), preview.environment.cpx_weight, environmentWeights, (draft, level) => void (draft.environment.cpx_weight = level))}
            {stepRow('fullGwp', t('scoring.environment.fullGwp'), t('scoring.environment.fullGwpHelp', { tenth: tonnes(preview.environment.full_gwp_kg / 10), score: percent(tenthScore(preview.environment.full_gwp_kg)) }), SCORING_STEPS.full_gwp_kg, preview.environment.full_gwp_kg, (kg) => t('scoring.environment.tonnes', { value: tonnes(kg) }), (draft, kg) => void (draft.environment.full_gwp_kg = kg))}
          </SettingRows>
        </SectionCard>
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
              {changes.length === 0 ? (
                <p className="typo-body-sm text-fg-subtle">{t('scoring.noChanges')}</p>
              ) : (
                <ChangesList
                  title={t('scoring.changesTitle')}
                  columns={{ saved: t('scoring.savedSeries'), preview: t('scoring.previewSeries') }}
                  rows={changes.slice(0, CHANGES_SHOWN).map((row) => ({
                    id: row.id,
                    name: row.name,
                    amount: formatQuantity(row.amount, unit(row.unit), locale),
                    saved: percent(row.saved),
                    preview: percent(row.preview),
                  }))}
                />
              )}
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

/**
 * The products whose score the preview changes, at most CHANGES_SHOWN, one per row. A plain table,
 * not a Bamboo Table: that one virtualizes its rows and needs a fixed height, so inside the
 * scrolling page it scrolled a second time. A list this short grows with the page instead.
 */
function ChangesList({ title, columns, rows }: { title: string; columns: { saved: string; preview: string }; rows: { id: string; name: string; amount: string; saved: string; preview: string }[] }) {
  return (
    <table className="w-full">
      <caption className="sr-only">{title}</caption>
      <thead>
        <tr className="border-b border-line-default typo-data-header text-fg-subtle">
          <th scope="col" className="pb-gap-tight text-left">
            {title}
          </th>
          <th scope="col" className="whitespace-nowrap pb-gap-tight pl-gap-stack text-right">
            {columns.saved}
          </th>
          <th scope="col" className="whitespace-nowrap pb-gap-tight pl-gap-stack text-right">
            {columns.preview}
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line-default">
        {rows.map((row) => (
          <tr key={row.id}>
            <th scope="row" className="py-gap-tight text-left font-normal">
              <span className="block typo-data-cell text-fg-default">{row.name}</span>
              <span className="block typo-body-sm text-fg-subtle">{row.amount}</span>
            </th>
            <td className="py-gap-tight pl-gap-stack text-right typo-data-numeric text-fg-subtle">{row.saved}</td>
            <td className="py-gap-tight pl-gap-stack text-right typo-data-numeric text-fg-default">{row.preview}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Settings one per row, with a header over the share column where there is one. */
function SettingRows({ shareHeader, children }: { shareHeader?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      {shareHeader && (
        <div className="flex justify-end typo-body-sm text-fg-subtle">
          <span className="w-control-height-lg text-right">{shareHeader}</span>
        </div>
      )}
      <div className="flex flex-col divide-y divide-line-default">{children}</div>
    </div>
  );
}

/**
 * One setting: what it is on the left, its choice on the right, then the share of its group a
 * weight gets (empty for a threshold). The Segmented selection hides its own label: the row
 * names it right beside it, and the label stays its accessible name.
 */
function SettingRow({ label, description, share, children }: { label: string; description?: string; share?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-gap-stack py-gap-stack">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="typo-control-label text-fg-default">{label}</span>
        {description && <span className="typo-body-sm text-fg-subtle">{description}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-gap-stack">
        {children}
        <span className="w-control-height-lg text-right typo-body-md tabular-nums text-fg-default">{share}</span>
      </div>
    </div>
  );
}

/**
 * One veto rule: the property it looks at (from this building's audits, or as stored when no
 * audit here has it), the value that triggers it, and whether it excludes or marks for checking.
 */
function VetoRow({
  rule,
  properties,
  disabled,
  onChange,
  onRemove,
}: {
  rule: VetoRule;
  properties: VetoPropertyOption[];
  disabled: boolean;
  onChange: (rule: VetoRule) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('dashboard.scoring.vetoes');
  const tCommon = useTranslations();
  const slug = vetoProperty(rule, properties.map((property) => property.slug));
  const property = properties.find((candidate) => candidate.slug === slug);
  const values = property?.type === 'boolean' ? [{ value: 'true', label: t('yes') }, { value: 'false', label: t('no') }] : (property?.choices ?? []);
  const valueLabel = values.find((option) => option.value === rule.value)?.label ?? rule.value;
  const selectTexts = { back: tCommon('common.back'), search: tCommon('common.search'), reset: tCommon('pipeline.drafts.choiceReset'), apply: tCommon('pipeline.drafts.choiceApply') };
  return (
    <div className="flex flex-col gap-gap-stack py-gap-stack">
      <div className="grid grid-cols-1 gap-gap-stack md:grid-cols-2">
        <SelectField
          label={t('property')}
          menuLabel={t('property')}
          value={property ? property.label : rule.property ? t('contains', { word: rule.property }) : ''}
          placeholder={t('choose')}
          helperText={!property && rule.property ? t('notInAudits') : undefined}
          disabled={disabled}
          groups={[
            {
              items: properties.map((option) => ({
                id: option.slug,
                label: option.label,
                selected: option.slug === slug,
                onSelect: () => onChange(ruleOn(option, rule.effect)),
              })),
            },
          ]}
          texts={selectTexts}
        />
        <SelectField
          label={t('value')}
          menuLabel={t('value')}
          value={rule.value ? valueLabel : ''}
          placeholder={t('choose')}
          disabled={disabled || values.length === 0}
          groups={[{ items: values.map((option) => ({ id: option.value, label: option.label, selected: option.value === rule.value, onSelect: () => onChange({ ...rule, value: option.value }) })) }]}
          texts={selectTexts}
        />
      </div>
      <div className="flex items-center justify-between gap-gap-stack">
        <SegmentedSelection<VetoEffect>
          label={t('effect')}
          options={[
            { value: 'exclude', label: t('exclude') },
            { value: 'check', label: t('check') },
          ]}
          value={rule.effect}
          onChange={(effect) => onChange({ ...rule, effect })}
          helperText={t(`${rule.effect}Help`)}
          disabled={disabled}
        />
        <IconButton icon={IconTrash} label={t('remove')} variant="ghost" onClick={onRemove} disabled={disabled} />
      </div>
    </div>
  );
}
