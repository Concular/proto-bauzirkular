/**
 * The reference extractor for lists that are already tables: .xlsx and .csv (door lists, window
 * lists, schedules). No model. One row becomes one position; rows with the same name become
 * instances of one product through `type_key`.
 *
 * It reads the header row to decide what a column means. A column it does not recognise becomes
 * an attribute, keyed by the header (lowercased, umlauts spelled out, underscores), which is how
 * Concore writes property slugs: "Breite (mm)" → `breite` with unit `mm`.
 */
import ExcelJS from 'exceljs';
import type { Position, PositionAttribute } from '../contracts';

export interface Sheet {
  name: string;
  /** Rows as text cells, in file order. Row numbers are 1-based positions in this array. */
  rows: string[][];
}

export interface SheetExtraction {
  positions: Position[];
  warnings: string[];
  /** Sheets that had no column with item names. */
  failedSheets: number;
}

const COLUMN_PATTERNS = {
  name: /^(bezeichnung|benennung|name|kurztext|bauteil|element|artikel|produkt|item|title|titel)\b/i,
  description: /^(langtext|beschreibung|description|bemerkung|notiz|remarks?)\b/i,
  quantity: /^(menge|anzahl|stückzahl|stueckzahl|qty|quantity|amount)\b/i,
  unit: /^(einheit|eh|me|unit|mengeneinheit)\b/i,
  ref: /^(pos|position|nr|no|nummer|id|ref|tür-?nr|tuer-?nr|raum-?nr)\b\.?/i,
};
type Role = keyof typeof COLUMN_PATTERNS;

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** "1.010,5" / "1010.5" / "12" → number, else null. */
function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/\s/g, '');
  if (!/^-?[\d.,]+$/.test(cleaned)) return null;
  const normalised = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
  const value = Number(normalised);
  return Number.isFinite(value) ? value : null;
}

/** Header "Breite (mm)" or "Breite [mm]" → key `breite`, unit `mm`. */
function parseHeader(header: string): { key: string; unit: string | null } {
  const match = /^(.*?)[\s]*[([]\s*([^)\]]+)\s*[)\]]\s*$/.exec(header.trim());
  return match ? { key: slug(match[1]), unit: match[2].trim() } : { key: slug(header), unit: null };
}

/** Cell "1010 mm" → numeric 1010, unit mm. */
function parseCell(value: string, headerUnit: string | null): Pick<PositionAttribute, 'numeric' | 'unit'> {
  const plain = parseNumber(value);
  if (plain !== null) return { numeric: plain, unit: headerUnit };
  const match = /^(-?[\d.,\s]+)\s*([a-zA-Z²³%°]+)$/.exec(value.trim());
  const numeric = match ? parseNumber(match[1]) : null;
  return numeric !== null && match ? { numeric, unit: match[2] } : {};
}

function findHeader(rows: string[][]): { index: number; roles: Map<number, Role> } | null {
  for (let index = 0; index < Math.min(rows.length, 20); index += 1) {
    const roles = new Map<number, Role>();
    const taken = new Set<Role>();
    rows[index].forEach((cell, column) => {
      const header = cell.trim();
      if (!header) return;
      for (const role of Object.keys(COLUMN_PATTERNS) as Role[]) {
        if (!taken.has(role) && COLUMN_PATTERNS[role].test(header)) {
          roles.set(column, role);
          taken.add(role);
          return;
        }
      }
    });
    if (taken.has('name')) return { index, roles };
  }
  return null;
}

export function extractSheets(sheets: Sheet[]): SheetExtraction {
  const positions: Position[] = [];
  const warnings: string[] = [];
  let failedSheets = 0;

  for (const sheet of sheets) {
    const header = findHeader(sheet.rows);
    if (!header) {
      if (sheet.rows.some((row) => row.some((cell) => cell.trim()))) {
        failedSheets += 1;
        warnings.push(`Sheet "${sheet.name}": no column with item names found (looked for e.g. "Bezeichnung", "Name").`);
      }
      continue;
    }
    const headers = sheet.rows[header.index];
    const column = (role: Role) => [...header.roles.entries()].find(([, value]) => value === role)?.[0];
    const [nameColumn, descriptionColumn, quantityColumn, unitColumn, refColumn] = [column('name'), column('description'), column('quantity'), column('unit'), column('ref')];
    if (quantityColumn === undefined) warnings.push(`Sheet "${sheet.name}": no quantity column, so each row counts as 1 piece.`);

    for (let index = header.index + 1; index < sheet.rows.length; index += 1) {
      const row = sheet.rows[index];
      const cell = (at: number | undefined) => (at === undefined ? '' : (row[at] ?? '').trim());
      const name = cell(nameColumn);
      if (!name) continue;

      const attributes: PositionAttribute[] = [];
      headers.forEach((rawHeader, at) => {
        const value = (row[at] ?? '').trim();
        if (header.roles.has(at) || !rawHeader.trim() || !value) return;
        const { key, unit } = parseHeader(rawHeader);
        if (key) attributes.push({ key, value, ...parseCell(value, unit) });
      });

      const quantity = quantityColumn === undefined ? 1 : parseNumber(cell(quantityColumn));
      const description = cell(descriptionColumn);
      const ref = cell(refColumn);
      positions.push({
        id: `${slug(sheet.name) || 'sheet'}-row${index + 1}`,
        type_key: slug(name),
        name,
        description: description || null,
        quantity,
        unit: cell(unitColumn) || (quantityColumn === undefined ? 'St' : null),
        attributes,
        source: { sheet: sheet.name, row: index + 1, ref: ref || null },
        // A cell is read exactly; what can be wrong is the meaning given to a column.
        confidence: 0.95,
        capture: 'structured',
      });
    }
  }
  return { positions, warnings, failedSheets };
}

// ---------------------------------------------------------------- reading files

/** RFC 4180-style CSV with `;` or `,` as separator (whichever the first line has more of). */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const separator = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let at = 0; at < body.length; at += 1) {
    const char = body[at];
    if (quoted) {
      if (char === '"' && body[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && body[at + 1] === '\n') at += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const workbook = new ExcelJS.Workbook();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  return workbook.worksheets.map((worksheet) => {
    const rows: string[][] = [];
    worksheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
        cells[columnNumber - 1] = cell.text ?? '';
      });
      rows[rowNumber - 1] = Array.from(cells, (value) => value ?? '');
    });
    return { name: worksheet.name, rows: Array.from(rows, (row) => row ?? []) };
  });
}
