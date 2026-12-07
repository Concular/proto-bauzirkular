import 'server-only';
import { notFound } from 'next/navigation';
import { listBuildings, type BuildingOption } from '@/server/queries/buildings';

/** The building of a `/buildings/[buildingId]/…` page, or the not-found page. Shares the shell's request. */
export async function requireBuilding(buildingId: string): Promise<BuildingOption> {
  const building = (await listBuildings()).find((candidate) => candidate.id === buildingId);
  if (!building) notFound();
  return building;
}
