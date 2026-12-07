import 'server-only';
import { cache } from 'react';
import { toPage, type Page } from '@/lib/paging';
import { ownerKind, passportKind, type OwnerKind, type PassportKind } from '@/lib/passport';
import {
  ConcoreError,
  getMaterialPassport,
  listMaterialPassports,
  unwrap,
  type MaterialPassportListItemSchema,
  type MaterialPassportSchema,
} from '@/server/concore';
import { getIdentityTimeline, type TimelineEntry } from './events';

/** Material passports: one per material identity, assembled from blocks (audit, catalog, marketplace…). */

export const PASSPORTS_PAGE_SIZE = 50;

export type PassportRow = {
  /** The material identity uuid (detail URLs use it). */
  id: string;
  name: string;
  description: string | undefined;
  kind: PassportKind;
  blocks: string[];
  owner: OwnerKind;
  ownerId: string | undefined;
  thumbnailUrl: string | undefined;
  updatedAt: string;
};

export type PassportDetail = PassportRow & {
  locationType: string;
  createdAt: string;
  media: { url: string; block: string }[];
  marketplace:
    | { title: string | undefined; state: string | undefined; available: string | undefined; archived: boolean }
    | undefined;
  timeline: TimelineEntry[];
};

export async function listPassportRows({ search, page }: { search?: string; page: number }): Promise<Page<PassportRow>> {
  const result = await unwrap(
    'listMaterialPassports',
    listMaterialPassports({ query: { q: search || undefined, page, page_size: PASSPORTS_PAGE_SIZE, ordering: '-updated_at' } }),
  );
  return toPage(result.items.map(toRow), result.count, page, PASSPORTS_PAGE_SIZE);
}

/** Cached per request, so `generateMetadata` and the page share one fetch. */
export const getPassportDetail = cache(loadPassportDetail);

/** The passport with its history, or `null` for an id that is not a uuid or a 404. */
async function loadPassportDetail(id: string): Promise<PassportDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  let passport: MaterialPassportSchema;
  try {
    passport = await unwrap('getMaterialPassport', getMaterialPassport({ path: { identity_uuid: id } }));
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  const blocks = Object.entries(passport.data)
    .filter(([, block]) => block != null)
    .map(([name]) => name);
  const market = passport.data.marketplace ?? undefined;
  const timeline = await getIdentityTimeline(passport.material_identity_uuid).catch(() => []);
  return {
    ...toRow({ ...passport, blocks, thumbnail_url: passport.media?.[0]?.public_url || null }),
    kind: passportKind(blocks, market),
    locationType: passport.current_location_type ?? '',
    createdAt: passport.created_at,
    media: (passport.media ?? []).flatMap((item) => (item.public_url ? [{ url: item.public_url, block: item.block }] : [])),
    marketplace: market
      ? {
          title: market.title ?? undefined,
          state: market.listing_state ?? undefined,
          available: market.amount_available != null ? String(market.amount_available) : undefined,
          archived: Boolean(market.archived_at),
        }
      : undefined,
    timeline,
  };
}

function toRow(
  passport: Pick<
    MaterialPassportListItemSchema,
    'material_identity_uuid' | 'name' | 'description' | 'blocks' | 'owner_organisation_uuid' | 'thumbnail_url' | 'updated_at'
  >,
): PassportRow {
  const blocks = passport.blocks ?? [];
  return {
    id: passport.material_identity_uuid,
    name: passport.name ?? '',
    description: passport.description || undefined,
    kind: passportKind(blocks),
    blocks,
    owner: ownerKind(passport.owner_organisation_uuid, blocks),
    ownerId: passport.owner_organisation_uuid ?? undefined,
    thumbnailUrl: passport.thumbnail_url ?? undefined,
    updatedAt: passport.updated_at,
  };
}
