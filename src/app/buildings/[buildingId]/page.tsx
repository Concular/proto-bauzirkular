import { redirect } from 'next/navigation';
import { requireBuilding } from './building';

export default async function BuildingPage({ params }: { params: Promise<{ buildingId: string }> }) {
  const building = await requireBuilding((await params).buildingId);
  redirect(`/buildings/${building.id}/documents`);
}
