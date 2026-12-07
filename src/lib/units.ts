/**
 * Units of amount: the shared vocabulary, piece-unit rounding, and conversion between an entry
 * unit and a product's reference unit. Isomorphic and pure.
 *
 * Ported from concular-frontend `src/lib/units.ts` and `src/lib/pass-units.ts`.
 */

/**
 * The amount units forms offer. Equal to Concore's `AuditableItemUnit` enum (inlined here so
 * this module needs no API types); extending it means extending the backend enum.
 */
export const AMOUNT_UNITS = ['Stück', 'm²', 'm', 'm³', 'kg'] as const;
export type AmountUnit = (typeof AMOUNT_UNITS)[number];

// ---- Piece units -----------------------------------------------------------------

const PIECE_UNITS = new Set(['stk', 'stk.', 'stck', 'stück', 'stueck', 'pcs', 'pc', 'piece', 'pieces', 'stk/pcs']);

/** Whether amounts in this unit are counted in whole pieces. */
export function isPieceUnit(unit?: string | null): boolean {
  return !!unit && PIECE_UNITS.has(unit.trim().toLowerCase());
}

/** A quantity rounded to the unit's precision: whole numbers for pieces; negatives and NaN → 0. */
export function normalizeQty(n: number, unit?: string | null): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return isPieceUnit(unit) ? Math.floor(n) : n;
}

/** The `step` for an `<input type="number">` in this unit. */
export function qtyInputStep(unit?: string | null): string {
  return isPieceUnit(unit) ? '1' : '0.001';
}

// ---- Entry unit ↔ reference unit -----------------------------------------------------

export const ENTRY_UNITS = ['Stk', 'm²', 'm³', 'lfm', 'kg', 'L'] as const;
export type EntryUnit = (typeof ENTRY_UNITS)[number];

export type DimUnit = 'mm' | 'cm' | 'm';
const DIM_TO_M: Record<DimUnit, number> = { mm: 0.001, cm: 0.01, m: 1 };

export type DimKey = 'length' | 'width' | 'height' | 'thickness';

export interface DimsInput {
  unit: DimUnit;
  length?: number;
  width?: number;
  height?: number;
  thickness?: number;
}

export interface ConversionResult {
  /** Reference units per entry unit, or `null` while inputs are missing. */
  factor: number | null;
  massKgPerEntry: number | null;
  /** Dimensions the user still has to enter for a factor. */
  required: DimKey[];
  needsDensity: boolean;
  /** Human-readable formula (German symbols: B = width, H = height, ρ = density). */
  formula?: string;
}

/** A free-text unit as one of the entry units, or `'other'`: `qm` → `m²`, `Stück` → `Stk`. */
export function normalizeRefUnit(u: string): EntryUnit | 'other' {
  const s = (u ?? '').toLowerCase().trim();
  if (/^(stk|stück|stueck|st)\.?$/.test(s)) return 'Stk';
  if (/(m²|m2|qm)/.test(s)) return 'm²';
  if (/(m³|m3|cbm)/.test(s)) return 'm³';
  if (/(lfm|lfdm|laufmeter|^m$)/.test(s)) return 'lfm';
  if (/^kg$/.test(s)) return 'kg';
  if (/^(l|liter)$/.test(s)) return 'L';
  return 'other';
}

/**
 * How many reference units one entry unit is, from dimensions (in `dims.unit`) and density
 * (kg/m³). Reports which dimensions are still missing.
 */
export function computeConversion(
  entry: EntryUnit,
  refRaw: string,
  dims: DimsInput,
  density?: number,
): ConversionResult {
  const ref = normalizeRefUnit(refRaw);
  const f = DIM_TO_M[dims.unit];
  const L = dims.length ? dims.length * f : undefined;
  const W = dims.width ? dims.width * f : undefined;
  const H = dims.height ? dims.height * f : undefined;
  const T = dims.thickness ? dims.thickness * f : undefined;

  let factor: number | null = entry === ref ? 1 : null;
  let required: DimKey[] = [];
  let needsDensity = false;
  let formula: string | undefined;
  const set = (value: number, text: string) => {
    factor = value;
    formula = text;
  };

  if (factor === null) {
    if (entry === 'L' && ref === 'm³') set(0.001, '1 L = 0.001 m³');
    else if (entry === 'm³' && ref === 'L') set(1000, '1 m³ = 1000 L');
    else if (entry === 'm³' && ref === 'kg') {
      needsDensity = true;
      if (density) set(density, `kg = m³ × ρ (${density})`);
    } else if (entry === 'kg' && ref === 'm³') {
      needsDensity = true;
      if (density) set(1 / density, `m³ = kg / ρ (${density})`);
    } else if (entry === 'L' && ref === 'kg') {
      needsDensity = true;
      if (density) set(0.001 * density, 'kg = L × 0.001 × ρ');
    } else if (entry === 'kg' && ref === 'L') {
      needsDensity = true;
      if (density) set(1000 / density, 'L = kg × 1000 / ρ');
    } else if (entry === 'm²' && ref === 'm³') {
      required = ['thickness'];
      if (T) set(T, `m³ = m² × Stärke (${T} m)`);
    } else if (entry === 'm²' && ref === 'kg') {
      required = ['thickness'];
      needsDensity = true;
      if (T && density) set(T * density, 'kg = m² × Stärke × ρ');
    } else if (entry === 'lfm' && ref === 'm³') {
      required = ['width', 'height'];
      if (W && H) set(W * H, 'm³ = lfm × B × H');
    } else if (entry === 'lfm' && ref === 'm²') {
      required = ['width'];
      if (W) set(W, 'm² = lfm × B');
    } else if (entry === 'lfm' && ref === 'kg') {
      required = ['width', 'height'];
      needsDensity = true;
      if (W && H && density) set(W * H * density, 'kg = lfm × B × H × ρ');
    } else if (entry === 'Stk') {
      const lwh = L && W && H ? L * W * H : undefined;
      const lwt = L && W && T ? L * W * T : undefined;
      if (ref === 'm³') {
        if (lwh) set(lwh, 'm³ = L × B × H');
        else if (lwt) set(lwt, 'm³ = L × B × Stärke');
        else required = ['length', 'width', 'height'];
      } else if (ref === 'm²') {
        if (L && W) set(L * W, 'm² = L × B');
        else required = ['length', 'width'];
      } else if (ref === 'lfm') {
        if (L) set(L, 'lfm = L');
        else required = ['length'];
      } else if (ref === 'kg') {
        needsDensity = true;
        if (lwh && density) set(lwh * density, 'kg = L × B × H × ρ');
        else if (lwt && density) set(lwt * density, 'kg = L × B × Stärke × ρ');
        else required = ['length', 'width', 'height'];
      } else if (ref === 'L') {
        if (lwh) set(lwh * 1000, 'L = L × B × H × 1000');
        else required = ['length', 'width', 'height'];
      }
    }
  }

  let volPerEntry: number | undefined;
  if (entry === 'm³') volPerEntry = 1;
  else if (entry === 'L') volPerEntry = 0.001;
  else if (entry === 'm²' && T) volPerEntry = T;
  else if (entry === 'lfm' && W && H) volPerEntry = W * H;
  else if (entry === 'Stk') volPerEntry = L && W && H ? L * W * H : L && W && T ? L * W * T : undefined;

  const mass = entry === 'kg' ? 1 : volPerEntry !== undefined && density ? volPerEntry * density : null;

  return {
    factor,
    massKgPerEntry: mass,
    required,
    needsDensity: needsDensity || (mass === null && entry !== 'kg'),
    formula,
  };
}
