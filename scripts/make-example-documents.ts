/**
 * Writes the example documents in examples/documents/. They are invented, but shaped like the
 * lists a building survey produces, and their values for materials, manufacturers, conditions
 * and product classes are real options of Concore staging's "Potentialanalyse" property set, so
 * the drafts built from them carry valid property values.
 *
 *   npm run examples:documents
 *
 * The files are committed; run this only to change them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

const OUT = join(import.meta.dirname, '..', 'examples', 'documents');

type DoorType = {
  name: string;
  width: number;
  height: number;
  depth: number;
  material: string;
  maker: string;
  year: number;
  productClass: string;
  fire: string;
  dismantling: string;
};

const DOORS: DoorType[] = [
  { name: 'Innentür Holz T30', width: 1010, height: 2135, depth: 42, material: 'Holz allgemein', maker: 'JELD-WEN', year: 1998, productClass: 'AB.02.01', fire: 'T30', dismantling: 'verbessert' },
  { name: 'Innentür Holz Röhrenspan', width: 885, height: 2010, depth: 40, material: 'Holz allgemein', maker: 'JELD-WEN', year: 1998, productClass: 'AB.02.01', fire: '', dismantling: 'optimiert' },
  { name: 'Stahltür T90', width: 1010, height: 2135, depth: 62, material: 'Stahl', maker: 'Hörmann', year: 1998, productClass: 'AB.02.01', fire: 'T90', dismantling: 'Standard' },
  { name: 'Ganzglastür ESG', width: 935, height: 2100, depth: 10, material: 'Einscheibensicherheitsglas', maker: 'GEZE', year: 2009, productClass: 'AB.02.01', fire: '', dismantling: 'optimiert' },
  { name: 'Außentür Aluminium verglast', width: 1100, height: 2250, depth: 75, material: 'Aluminium', maker: 'Schüco International KG', year: 2009, productClass: 'HU.03.03', fire: '', dismantling: 'eingeschränkt' },
];

const CONDITIONS = ['Leicht gebraucht', 'Mäßig gebraucht', 'Mäßig gebraucht', 'Stark gebraucht', 'Neu/wie neu', 'Beschädigt'];
const DECISIONS: Record<string, string> = {
  'Neu/wie neu': 'Im selben Gebäude',
  'Leicht gebraucht': 'In einem anderen Gebäude',
  'Mäßig gebraucht': 'Vermarktung',
  'Stark gebraucht': 'Weitere Betrachtung (PDA Stufe 2)',
  Beschädigt: 'Wiederverwendung nicht möglich',
};

/** How many doors of each type on each floor: [EG, OG1, OG2]. */
const DOOR_COUNTS = [
  [3, 3, 2],
  [4, 3, 3],
  [2, 1, 1],
  [2, 1, 0],
  [2, 0, 0],
];
const FLOORS = ['EG', 'OG1', 'OG2'];

async function doorsAndWindows(): Promise<void> {
  const workbook = new ExcelJS.Workbook();

  const doors = workbook.addWorksheet('Türen');
  doors.addRow(['Türliste Bestand, Bestandsaufnahme November 2026']);
  doors.addRow([]);
  doors.addRow([
    'Tür-Nr', 'Bezeichnung', 'Menge', 'Einheit', 'Breite (mm)', 'Höhe (mm)', 'Tiefe (mm)', 'Material', 'Hersteller', 'Einbaujahr',
    'Gebrauchszustand', 'Demontagefähigkeit nach DGNB', 'Entscheidung zur Nachnutzung', 'Produktklasse', 'Raum/Bereich', 'Brandschutz', 'Bemerkung',
  ]);
  let counter = 0;
  FLOORS.forEach((floor, floorIndex) => {
    let room = 1;
    DOORS.forEach((door, doorIndex) => {
      for (let n = 0; n < DOOR_COUNTS[doorIndex][floorIndex]; n += 1) {
        const condition = CONDITIONS[counter % CONDITIONS.length];
        const roomNo = `${floorIndex}.${String(room).padStart(2, '0')}`;
        doors.addRow([
          `${floor}-${String(room).padStart(3, '0')}`, door.name, 1, 'St', door.width, door.height, door.depth, door.material, door.maker, door.year,
          condition, door.dismantling, DECISIONS[condition], door.productClass, roomNo, door.fire,
          condition === 'Beschädigt' ? 'Türblatt unten ausgebrochen' : '',
        ]);
        room += 1;
        counter += 1;
      }
    });
  });
  // Frames are counted per floor, not listed one by one.
  FLOORS.forEach((floor, floorIndex) => {
    const count = DOOR_COUNTS.reduce((sum, perFloor, index) => (index < 3 ? sum + perFloor[floorIndex] : sum), 0);
    doors.addRow([`${floor}-Z`, 'Stahlumfassungszarge', count, 'Stück', 1010, 2135, 125, 'Stahl verzinkt', 'Hörmann', 1998, 'Mäßig gebraucht', 'eingeschränkt', 'Weitere Betrachtung (PDA Stufe 2)', 'AB.02.02', floor, '', 'eingemörtelt']);
  });

  const windows = workbook.addWorksheet('Fenster');
  windows.addRow(['Pos', 'Bezeichnung', 'Menge', 'Einheit', 'Breite (mm)', 'Höhe (mm)', 'Material', 'Hersteller', 'Einbaujahr', 'Gebrauchszustand', 'Entscheidung zur Nachnutzung', 'Produktklasse', 'Raum/Bereich']);
  const windowRows: (string | number)[][] = [
    ['F-01', 'Holzfenster 2-flügelig', 12, 'St', 1230, 1480, 'Fichte', '', 1975, 'Stark gebraucht', 'Weitere Betrachtung (PDA Stufe 2)', 'HU.03.01', 'EG Nord'],
    ['F-02', 'Holzfenster 2-flügelig', 12, 'St', 1230, 1480, 'Fichte', '', 1975, 'Stark gebraucht', 'Weitere Betrachtung (PDA Stufe 2)', 'HU.03.01', 'OG1 Nord'],
    ['F-03', 'Holzfenster 2-flügelig', 10, 'St', 1230, 1480, 'Fichte', '', 1975, 'Gealtert', 'Wiederverwendung nicht möglich', 'HU.03.01', 'OG2 Nord'],
    ['F-04', 'Kunststofffenster 1-flügelig', 8, 'St', 885, 1380, 'PVC, PVC-U', 'SCHÜCO', 2009, 'Leicht gebraucht', 'In einem anderen Gebäude', 'HU.03.01', 'EG Süd'],
    ['F-05', 'Kunststofffenster 1-flügelig', 8, 'St', 885, 1380, 'PVC, PVC-U', 'SCHÜCO', 2009, 'Leicht gebraucht', 'In einem anderen Gebäude', 'HU.03.01', 'OG1 Süd'],
    ['F-06', 'Festverglasung Treppenhaus', 3, 'St', 2400, 2800, 'Floatglas', 'SCHÜCO', 2009, 'Neu/wie neu', 'Im selben Gebäude', 'HU.03.01', 'Treppenhaus'],
    ['F-07', 'Fensterbank außen Aluminium', 48.6, 'lfm', 1300, '', 'Aluminium', '', 2009, 'Mäßig gebraucht', 'Vermarktung', 'HU.03.02', 'Fassade Nord'],
    ['F-08', 'Lichtkuppel rund', 2, 'St', 1200, '', 'Kunststoffe allgemein', '', 1998, 'Beschädigt', 'Wiederverwendung nicht möglich', 'HU.06.07', 'Dach'],
  ];
  windowRows.forEach((row) => windows.addRow(row));

  writeFileSync(join(OUT, 'Tuer-und-Fensterliste_Bestand.xlsx'), Buffer.from(await workbook.xlsx.writeBuffer()));
}

function floorCoverings(): void {
  const header = ['Pos', 'Kurztext', 'Langtext', 'Menge', 'ME', 'Material', 'Hersteller', 'Einbaujahr', 'Gebrauchszustand', 'Entscheidung zur Nachnutzung', 'Produktklasse', 'Raum/Bereich'];
  const rows: string[][] = [
    ['01.01.0010', 'Linoleum Bahnenware 2,5 mm', 'Linoleum auf Spachtelmasse, vollflächig verklebt, Farbe grau meliert', '412,5', 'm2', 'Linoleum', 'Forbo', '2004', 'Mäßig gebraucht', 'Wiederverwendung nicht möglich', 'AB.03.05', 'EG Flure'],
    ['01.01.0020', 'Linoleum Bahnenware 2,5 mm', 'Linoleum auf Spachtelmasse, vollflächig verklebt, Farbe grau meliert', '388,0', 'm2', 'Linoleum', 'Forbo', '2004', 'Mäßig gebraucht', 'Wiederverwendung nicht möglich', 'AB.03.05', 'OG1 Flure'],
    ['01.02.0010', 'Teppichfliese 50 x 50 cm', 'Lose verlegte Teppichfliese mit Bitumenrücken, Schlinge, anthrazit', '640,0', 'm2', '', 'Interface, Inc.', '2015', 'Leicht gebraucht', 'In einem anderen Gebäude', 'AB.03.04', 'OG1 Büros'],
    ['01.02.0020', 'Teppichfliese 50 x 50 cm', 'Lose verlegte Teppichfliese mit Bitumenrücken, Schlinge, anthrazit', '655,5', 'm2', '', 'Interface, Inc.', '2015', 'Leicht gebraucht', 'In einem anderen Gebäude', 'AB.03.04', 'OG2 Büros'],
    ['01.02.0030', 'Teppichfliese 50 x 50 cm', 'Wie vor, jedoch im Eingangsbereich stark abgelaufen', '84,0', 'm2', '', 'Interface, Inc.', '2015', 'Stark gebraucht', 'Wiederverwendung nicht möglich', 'AB.03.04', 'EG Empfang'],
    ['01.03.0010', 'Sockelleiste Eiche 60 mm', 'Massivholzleiste geschraubt, geölt', '318,4', 'lfm', 'Eiche', '', '2004', 'Leicht gebraucht', 'Vermarktung', 'AB.03.09', 'EG und OG1'],
    ['01.03.0020', 'Sockelleiste Eiche 60 mm', 'Massivholzleiste geschraubt, geölt', '205,0', 'lfm', 'Eiche', '', '2004', 'Leicht gebraucht', 'Vermarktung', 'AB.03.09', 'OG2'],
    ['01.04.0010', 'Doppelbodenplatte 60 x 60 cm', 'Calciumsulfatplatte auf Stahlstützen, Aufbauhöhe 15 cm', '520', 'St', 'Stahl verzinkt', '', '2009', 'Neu/wie neu', 'Im selben Gebäude', 'AB.03.05', 'OG2 Serverraum'],
    ['01.04.0020', 'Doppelbodenstütze höhenverstellbar', 'Stahlstütze verzinkt mit Auflagerplatte', '560', 'Stück', 'Stahl verzinkt', '', '2009', 'Neu/wie neu', 'Im selben Gebäude', 'AB.03.05', 'OG2 Serverraum'],
    ['01.05.0010', 'Kautschukbelag Noppe', 'Kautschuk-Fliese 100 x 100 cm, Treppenhaus und Podeste', '96,5', 'qm', '', 'nora systems GmbH', '1998', 'Gealtert', 'Weitere Betrachtung (PDA Stufe 2)', 'AB.03.05', 'Treppenhaus'],
    ['01.06.0010', 'Fußabstreifer Aluminiumprofil', 'Eingangsmatte in Aluminiumrahmen, 2,40 x 1,20 m', '2', 'St', 'Aluminium', '', '2015', 'Mäßig gebraucht', 'In einem anderen Gebäude', 'AB.03.05', 'EG Eingang'],
    // Two lines whose unit is none of Concore's five: they become drafts that cannot be committed as they are.
    ['01.07.0010', 'Restbestand Teppichfliesen', 'Originalverpackt im Lager UG, anthrazit', '3', 'Paletten', '', 'Interface, Inc.', '2015', 'Neu/wie neu', 'Vermarktung', 'AB.03.04', 'UG Lager'],
    ['01.08.0010', 'Ausbau und Entsorgung Estrich', 'Zementestrich in Teilflächen ausbauen und entsorgen', '1', 'psch', '', '', '', '', '', '', 'EG'],
  ];
  const quote = (cell: string) => (/[;"\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const csv = [header, ...rows].map((row) => row.map(quote).join(';')).join('\r\n');
  writeFileSync(join(OUT, 'Bodenbelaege_Aufmass.csv'), `﻿${csv}\r\n`, 'utf8');
}

mkdirSync(OUT, { recursive: true });
await doorsAndWindows();
floorCoverings();
console.log(`Wrote the example documents to ${OUT}`);
