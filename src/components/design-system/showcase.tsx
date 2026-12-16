'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertBox,
  AlertText,
  Avatar,
  BadgeStatus,
  Button,
  Card,
  Checkbox,
  Chip,
  Divider,
  EmptyState,
  HeaderDesktop,
  IconButton,
  InputField,
  KeyValue,
  ProgressCircular,
  ProgressLinear,
  SegmentedControl,
  Spinner,
  Tabs,
  Toggle,
  useToast,
} from '@bamboo/components';
import { IconBuilding, IconCube, IconDatabaseOff, IconLeaf, IconPencil, IconPlus, IconSearch, IconTrash } from '@bamboo/icons';
import { formatValue } from '@/lib/format';

type Theme = 'light' | 'dark' | 'light-contrast' | 'dark-contrast';
type Density = 'comfortable' | 'compact';

/** Bamboo modes are attributes on <html> (see src/app/layout.tsx). This page switches them live. */
function useHtmlAttribute<T extends string>(name: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const html = document.documentElement;
    const previous = html.getAttribute(name);
    html.setAttribute(name, value);
    return () => {
      if (previous === null) html.removeAttribute(name);
      else html.setAttribute(name, previous);
    };
  }, [name, value]);
  return [value, setValue] as const;
}

export function Showcase() {
  const [theme, setTheme] = useHtmlAttribute<Theme>('data-theme', 'light');
  const [density, setDensity] = useHtmlAttribute<Density>('data-density', 'comfortable');
  const [toggled, setToggled] = useState(true);
  const [checked, setChecked] = useState(true);
  const showToast = useToast();

  return (
    <>
      <HeaderDesktop title="Design system" primaryAction={{ label: 'Back to products', href: '/' }} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto bg-canvas p-layout-margin">
        <div className="flex flex-wrap items-center gap-gap-group">
          <SegmentedControl<Theme>
            label="Theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'light-contrast', label: 'Light contrast' },
              { value: 'dark-contrast', label: 'Dark contrast' },
            ]}
          />
          <SegmentedControl<Density>
            label="Density"
            value={density}
            onChange={setDensity}
            options={[
              { value: 'comfortable', label: 'Comfortable' },
              { value: 'compact', label: 'Compact' },
            ]}
          />
          <span className="typo-body-sm text-fg-subtle">
            Components from <code>src/bamboo</code> — rules in each <code>*.guidelines.yaml</code>.
          </span>
        </div>

        <Section title="Buttons">
          <Row>
            <Button iconLeft={IconPlus}>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="tertiary">Tertiary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger" iconLeft={IconTrash}>
              Danger
            </Button>
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
          </Row>
          <Row>
            <IconButton icon={IconPencil} label="Edit" />
            <IconButton icon={IconPencil} label="Edit" variant="secondary" />
            <IconButton icon={IconPencil} label="Edit" variant="tertiary" />
            <IconButton icon={IconTrash} label="Delete" variant="ghost" />
            <Button variant="tertiary" onClick={() => showToast({ type: 'success', message: 'Saved' })}>
              Show toast
            </Button>
          </Row>
        </Section>

        <Section title="Form controls">
          <div className="flex max-w-content-form-max-width flex-col gap-gap-stack">
            <InputField label="Search" iconLeft={IconSearch} placeholder="Search products" />
            <InputField label="Weight" postfix="kg" inputMode="decimal" defaultValue="1250" helperText="Net weight" />
            <InputField label="E-mail" defaultValue="not an address" error="Enter a valid e-mail address." />
            <Row>
              <Checkbox checked={checked} onChange={setChecked} aria-label="Checkbox" />
              <Toggle checked={toggled} onChange={setToggled} aria-label="Toggle" />
            </Row>
          </div>
        </Section>

        <Section title="Status">
          <Row>
            <Chip label="Default" />
            <Chip label="Success" status="success" />
            <Chip label="Warning" status="warning" />
            <Chip label="Error" status="error" />
            <BadgeStatus state="success" label="Done" />
            <BadgeStatus state="warning" label="Check" />
            <BadgeStatus state="error" label="Failed" />
            <BadgeStatus state="info" label="New" />
          </Row>
          <div className="flex max-w-content-prose-max-width flex-col gap-gap-group">
            <AlertBox type="info" headline="Info" description="Something worth knowing." />
            <AlertBox type="success" description="The demand was posted." />
            <AlertBox type="warning" description="Some products have no EPD." />
            <AlertBox type="error" description="The Concular API is not reachable." />
            <AlertText type="warning" description="Inline hint inside another component." />
          </div>
        </Section>

        <Section title="Data">
          <div className="flex flex-wrap items-start gap-layout-gutter">
            <Card appearance="outlined" title="Reclaimed oak beams" subtitle="Holzbau Meier · Timber" className="w-full max-w-content-form-max-width">
              <dl className="flex flex-col gap-gap-group">
                <KeyValue label="Amount" value={formatValue(12.5, 'm³')} icon={IconCube} />
                <KeyValue label="CO₂ saved" value={formatValue(-3412.75, 'kg CO₂e')} icon={IconLeaf} />
                <KeyValue label="Location" value={null} icon={IconBuilding} />
              </dl>
            </Card>
            <div className="flex min-w-0 flex-1 flex-col gap-gap-stack">
              <ProgressLinear what="Import" done={42} total={120} showLabel />
              <Row>
                <ProgressCircular value={65} showValue label="Completeness" />
                <Spinner className="size-icon-size-lg text-fg-subtle" />
                <Avatar name="Ada Lovelace" />
                <Avatar name="Grace Hopper" status="online" />
                <Avatar icon={IconBuilding} shape="square" />
              </Row>
              <Tabs
                label="Product sections"
                defaultValue="overview"
                items={[
                  { value: 'overview', label: 'Overview' },
                  { value: 'epd', label: 'EPD' },
                  { value: 'history', label: 'History' },
                ]}
              />
            </div>
          </div>
          <Divider />
          <EmptyState icon={IconDatabaseOff} description="No products match these filters." primaryAction={{ label: 'Reset filters' }} />
        </Section>
      </main>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-gap-stack rounded-lg bg-surface p-inset">
      <h2 className="typo-heading-section text-fg-default">{title}</h2>
      {children}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-gap-group">{children}</div>;
}
