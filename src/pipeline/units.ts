import type { ConcoreUnit } from './contracts';

/**
 * Units as documents write them, mapped to the five units Concore knows. Compared after
 * lowercasing and removing dots and spaces ("St.", "m 2", "QM").
 */
const UNIT_ALIASES: Record<string, ConcoreUnit> = {
  // pieces
  st: 'Stück', stk: 'Stück', stck: 'Stück', stück: 'Stück', stueck: 'Stück', pcs: 'Stück', pc: 'Stück', piece: 'Stück', pieces: 'Stück', x: 'Stück',
  // length
  m: 'm', lfm: 'm', lfdm: 'm', meter: 'm', metre: 'm', m1: 'm',
  // area
  m2: 'm²', 'm²': 'm²', qm: 'm²', sqm: 'm²',
  // volume
  m3: 'm³', 'm³': 'm³', cbm: 'm³',
  // mass
  kg: 'kg', kilogramm: 'kg',
};

/** The Concore unit for a unit as written in a document, or `null` when there is none. */
export function mapUnit(raw: string | null | undefined): ConcoreUnit | null {
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[.\s]/g, '');
  return UNIT_ALIASES[key] ?? null;
}
