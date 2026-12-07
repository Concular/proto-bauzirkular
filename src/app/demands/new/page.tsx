import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DemandForm } from '@/components/demands/demand-form';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('demandForm'))('title') };
}

/** PATTERN: a write. The page is static; the form calls a server function on submit. */
export default function NewDemandPage() {
  return <DemandForm />;
}
