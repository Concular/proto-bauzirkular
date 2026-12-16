import type { ReactNode } from 'react';
import { type Concept, ConceptIcon } from './concepts';

/**
 * Bamboo's outlined Card for a block of form controls. Bamboo's own Card can't hold them: it
 * shows its Selected state (`has-data-checked`) as soon as anything inside is checked, so a
 * Segmented selection or Radio group in it outlines the whole card. Same tokens as Card's
 * outlined appearance and header; no image, menu or actions. TODO: fix upstream in
 * Concular/bamboo-ui (scope the Selected state to the Card's own control), then use Card again.
 */
export function SectionCard({ title, subtitle, concept, children }: { title: string; subtitle?: string; concept?: Concept; children: ReactNode }) {
  return (
    <section className="flex w-full flex-col gap-gap-stack rounded-xl border border-line-default bg-surface p-inset">
      <header className="flex min-h-control-height-md flex-col justify-center">
        <h3 className="flex items-center gap-gap-tight typo-heading-card text-fg-default">
          {concept && <ConceptIcon concept={concept} size="md" className="text-fg-subtle" />}
          {title}
        </h3>
        {subtitle && <p className="typo-body-sm text-fg-subtle">{subtitle}</p>}
      </header>
      <div className="flex flex-col typo-body-md text-fg-subtle">{children}</div>
    </section>
  );
}
