import type { Metadata } from 'next';
import { Showcase } from '@/components/design-system/showcase';

export const metadata: Metadata = { title: 'Design system' };

/**
 * Smoke test for the vendored Bamboo UI: renders the main components in every theme and
 * density. Open it after `npm run bamboo:sync` to see that nothing broke. Delete it, or keep
 * it as a reference while building screens.
 */
export default function DesignSystemPage() {
  return <Showcase />;
}
