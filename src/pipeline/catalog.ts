/**
 * The synced product catalogue: a slim copy of the building products (and components) the
 * organisation sees in Concore, kept in DynamoDB so that code which cannot or should not call
 * Concore for every question (extractors, matching, agents) can search them.
 *
 * Concore stays the source of truth. The copy holds only what a search and a match need: names,
 * classification, materials, EPDs, a component's parts, and the overall scores (GWP of one
 * reference unit, Concular CPX, BBSR RP and ZP, DGNB ZI per aspect). It is replaced by a sync
 * (`syncCatalogStepAction`), never edited, and may be deleted at any time.
 *
 * No AWS, no Concore, no environment variables in here.
 */
import { createHash } from 'node:crypto';
import { fold } from './text';

export { fold };

export type CatalogEntryType = 'PRODUCT' | 'COMPONENT';

/**
 * A product's scores as Concore gave them at the last sync. They can change without the product
 * changing (new rules, a new EPD version), so they are as old as the sync.
 */
export interface CatalogScores {
  /** What the calculated figures (`mass_kg`, `gwp`, `cpx`) were calculated with; absent when the product's EPDs hold no certification. */
  scheme?: { certification: string; conformity: string };
  /** Whether every EPD used meets the scheme's rules. */
  compliant?: boolean;
  /** Mass of 1 reference unit. */
  mass_kg?: number;
  /** Global warming potential of 1 reference unit over a 50-year study period, per life-cycle module. `total` is what the scheme counts. */
  gwp?: { unit?: string; total?: number; a1_a3?: number; b4?: number; c3?: number; c4?: number; d?: number };
  /** Concular CPX, 0 to 1: `score` = half pre-use, half post-use. */
  cpx?: { score?: number; preuse?: number; postuse?: number };
  /** BBSR ZI in method points: RP (deconstruction potential, 0 to 100) and ZP (circularity potential, −60 to 140), with the share of the mass each covers. */
  bbsr?: { rp?: number; zp?: number; rp_coverage?: number; zp_coverage?: number };
  /** DGNB ZI, 0 to 1 per Teilindikator a product can have (ZI1, ZI4 to ZI7). DGNB has no index for a single product. */
  dgnb_zi?: Record<string, number>;
}

export type CatalogScoreKey = 'gwp' | 'cpx' | 'rp' | 'zp';

/** One of the four overall scores of an entry. */
export function catalogScore(entry: Pick<CatalogEntry, 'scores'>, key: CatalogScoreKey): number | undefined {
  const scores = entry.scores;
  return key === 'gwp' ? scores?.gwp?.total : key === 'cpx' ? scores?.cpx?.score : scores?.bbsr?.[key];
}

export interface CatalogEntry {
  product_id: string;
  revision: number;
  type: CatalogEntryType;
  name: string;
  reference_unit?: string;
  life_span?: number;
  din?: { id: string; number?: string; name?: string };
  /**
   * The product's class. `code` is a code of Concore's product class catalog (`AB.01.02`), what
   * matching joins a draft by. Concore's catalogue products carry no such code yet (their class
   * is an older, separate list), so the sync leaves it empty and references are found by name.
   */
  product_class?: { id: string; name?: string; code?: string };
  /** The organisation that owns the product in Concore. Absent for a product without an owner. */
  organisation_id?: string;
  is_public: boolean;
  /** `UP_TO_DATE`, `DISABLED` or `UPDATE_AVAILABLE`. */
  status?: string;
  /** The materials of its EPD rows, each once. */
  materials?: { id: string; name?: string }[];
  epds?: { id: string; name?: string }[];
  conformities?: string[];
  /** A component's parts, in order. */
  parts?: { product_id: string; name?: string; unit_conversion?: number; thickness?: number }[];
  scores?: CatalogScores;
  modified_at: string;
  /** Changes when anything above changes: what a sync compares. */
  hash: string;
  /** Folded text of everything searchable (see `fold`). */
  search: string;
}

export interface CatalogSync {
  status: 'running' | 'complete' | 'failed';
  started_at: string;
  finished_at?: string;
  /** Entries in the copy after the sync. */
  count?: number;
  written?: number;
  removed?: number;
  /**
   * While it runs, a sync reads one page of Concore's product search per step, so that no step
   * outlasts the host's request limit: the products Concore counted, the products read so far,
   * the page to read next, and when the last step ended.
   */
  total?: number;
  done?: number;
  next_page?: number;
  updated_at?: string;
  /** False once Concore's count moved between two steps: the pages may have shifted. */
  steady?: boolean;
}

/** Complete an entry: its search text and its hash. */
export function catalogEntry(fields: Omit<CatalogEntry, 'hash' | 'search'>): CatalogEntry {
  const search = fold(
    [
      fields.name,
      fields.din?.number,
      fields.din?.name,
      fields.product_class?.name,
      ...(fields.materials ?? []).map((material) => material.name),
      ...(fields.epds ?? []).map((epd) => epd.name),
      ...(fields.parts ?? []).map((part) => part.name),
    ]
      .filter(Boolean)
      .join(' '),
  );
  const hash = createHash('sha1').update(JSON.stringify(fields)).digest('hex');
  return { ...fields, hash, search };
}

export interface CatalogQuery {
  /** Free text. Every word must occur (as the start of a word, or anywhere for words of 4+ letters). */
  text?: string;
  type?: CatalogEntryType;
  /** `M`, `M2`, `M3`, `KG`, `PCS`. */
  reference_unit?: string;
  /** A DIN 276 cost group or the start of one: `33` matches `330`, `331`… */
  din_number?: string;
  /** Only the organisation's own products. */
  organisation_id?: string;
  /**
   * Bounds on the overall scores. An entry without the score does not match. GWP is per reference
   * unit, so a GWP bound only compares like with like together with `reference_unit`.
   */
  max_gwp?: number;
  min_cpx?: number;
  min_rp?: number;
  min_zp?: number;
  /** Order by a score instead of by match: GWP lowest first, the others highest first; entries without the score last. */
  sort?: CatalogScoreKey;
}

export interface CatalogHit {
  entry: CatalogEntry;
  score: number;
}

/**
 * Search entries in memory. Ranking: words found in the name count more than words found in
 * materials, EPDs or parts; a name that starts with the query comes first. Without text the
 * entries come back by name. With `sort` they come back by that score.
 */
export function searchCatalog(entries: CatalogEntry[], query: CatalogQuery): CatalogHit[] {
  const words = fold(query.text ?? '').split(' ').filter(Boolean);
  const hits: CatalogHit[] = [];
  for (const entry of entries) {
    if (query.type && entry.type !== query.type) continue;
    if (query.reference_unit && entry.reference_unit !== query.reference_unit) continue;
    if (query.din_number && !(entry.din?.number ?? '').startsWith(query.din_number)) continue;
    if (query.organisation_id && entry.organisation_id !== query.organisation_id) continue;
    if (query.max_gwp !== undefined && !((catalogScore(entry, 'gwp') ?? Infinity) <= query.max_gwp)) continue;
    if (query.min_cpx !== undefined && !((catalogScore(entry, 'cpx') ?? -Infinity) >= query.min_cpx)) continue;
    if (query.min_rp !== undefined && !((catalogScore(entry, 'rp') ?? -Infinity) >= query.min_rp)) continue;
    if (query.min_zp !== undefined && !((catalogScore(entry, 'zp') ?? -Infinity) >= query.min_zp)) continue;

    const name = fold(entry.name);
    const text = ` ${entry.search}`;
    let score = 0;
    let all = true;
    for (const word of words) {
      const inside = word.length >= 4;
      const nameStart = ` ${name}`.includes(` ${word}`);
      const nameInside = inside && name.includes(word);
      const atWordStart = text.includes(` ${word}`);
      if (!atWordStart && !(inside && text.includes(word))) {
        all = false;
        break;
      }
      score += nameStart ? 4 : nameInside ? 3 : atWordStart ? 2 : 1;
    }
    if (!all) continue;
    if (words.length > 0 && name.startsWith(words.join(' '))) score += 2;
    hits.push({ entry, score });
  }
  const byName = (a: CatalogHit, b: CatalogHit) => a.entry.name.localeCompare(b.entry.name, 'de');
  const sort = query.sort;
  if (!sort) return hits.sort((a, b) => b.score - a.score || byName(a, b));
  const direction = sort === 'gwp' ? 1 : -1;
  return hits.sort((a, b) => {
    const [x, y] = [catalogScore(a.entry, sort), catalogScore(b.entry, sort)];
    if (x === undefined || y === undefined) return (x === undefined ? 1 : 0) - (y === undefined ? 1 : 0) || byName(a, b);
    return direction * (x - y) || byName(a, b);
  });
}

/** What a sync has to write and remove to turn `existing` into `fresh`. */
export function catalogDiff(existing: Pick<CatalogEntry, 'product_id' | 'hash'>[], fresh: CatalogEntry[]): { write: CatalogEntry[]; remove: string[] } {
  const known = new Map(existing.map((entry) => [entry.product_id, entry.hash]));
  const kept = new Set(fresh.map((entry) => entry.product_id));
  return {
    write: fresh.filter((entry) => known.get(entry.product_id) !== entry.hash),
    remove: existing.filter((entry) => !kept.has(entry.product_id)).map((entry) => entry.product_id),
  };
}
