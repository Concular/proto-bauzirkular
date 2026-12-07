import { redirect } from 'next/navigation';
import { NoBuildings } from '@/components/pipeline/no-buildings';
import { listBuildings } from '@/server/queries/buildings';

// Per request only: without this, `next build` would ask Concore while it tries to prerender this page.
export const dynamic = 'force-dynamic';

/** The start page is the first building's documents: every screen of the prototype sits under a building. */
export default async function HomePage() {
  const [first] = await listBuildings();
  if (!first) return <NoBuildings />;
  redirect(`/buildings/${first.id}/documents`);
}
