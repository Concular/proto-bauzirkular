/**
 * The pipeline core without AWS or Concore: a file goes through the reference extractor, the
 * result must satisfy the extract contract, and the drafts built from it must satisfy the draft
 * schema. Run with `npm run test:pipeline`.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { marshall } from '@aws-sdk/util-dynamodb';
import ExcelJS from 'exceljs';
import { catalogDiff, catalogEntry, fold, searchCatalog } from './catalog';
import { catalogBlockers, newCatalogDraft, toCatalogProduct, toComponentBody, toCreateBody, toDraftPath, validateCatalogDraft } from './catalog-drafts';
import { type ExtractJob, validateDraft, validateExtractJob, validateExtractResult } from './contracts';
import { type AuditPropertySet, answerableProperties, applyPropertyEdits, buildDrafts, commitBlockers, editableProperties, withReview } from './drafts';
import { runReferenceExtractor } from './extract';
import { parseResultKey, resultKey } from './ingest';
import { classFit, distanceKm, sameName } from './matching';
import { SAMPLE_TAKEBACK, SAMPLE_WANTED } from './sample-data';
import { findReferenceByClass, findReferenceByName, matchOffer, nameMatch } from './draft-matching';
import { DEFAULT_SCORING_SETTINGS, normalizeScoringSettings, offerOfDraft, scoreFromInputs, scoreInputsOf, scoreOffer, vetoProperty, vetoesOf } from './scoring';
import { editTakebackSystem, matchTakeback, searchTakeback } from './takeback';
import { mapUnit } from './units';
import { editWantedRecord, matchWanted, searchWanted } from './wanted';

const CSV = [
  'Tür-Nr;Bezeichnung;Breite (mm);Höhe (mm);Brand_Schutz;Raum',
  'EG-014;Innentür Holz T30;1010;2135;T30;0.14',
  'EG-015;Innentür Holz T30;1010;2135;T30;0.15',
  'EG-020;Stahltür;885 mm;2010;;0.20',
  ';;;;;',
].join('\n');

const PROPERTY_SET: AuditPropertySet = {
  id: 'set-1',
  name: 'Potentialanalyse',
  properties: [
    { slug: 'breite', label: 'Breite', type: 'number', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
    { slug: 'hoehe', label: 'Höhe/Länge', type: 'number', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
    // As on staging: an item's own fields appear as mandatory properties.
    { slug: 'name', label: 'Name', type: 'text', on: 'product', mandatoryProduct: true, mandatoryInstance: false },
    { slug: 'mengeneinheit', label: 'Mengeneinheit', type: 'select', on: 'product', mandatoryProduct: true, mandatoryInstance: false },
    { slug: 'menge', label: 'Menge', type: 'number', on: 'instance', mandatoryProduct: false, mandatoryInstance: true },
    // A hyphenated slug: the column "Brand-Schutz" would give the key `brand_schutz`.
    { slug: 'brand-schutz', label: 'Brandschutz', type: 'text', on: 'instance', mandatoryProduct: false, mandatoryInstance: false },
  ],
};

function job(name: string, mediaType: string): ExtractJob {
  return {
    contract_version: '1.0',
    job_id: 'run-1.doc-1',
    attempt: 1,
    document: { id: 'doc-1', name, media_type: mediaType, size_bytes: 1, sha256: 'a'.repeat(64), location: { kind: 'url', url: 'https://example.com/file' } },
    result_location: { kind: 's3', bucket: 'bucket', key: 'results/x.json' },
    deadline: '2030-01-01T00:00:00Z',
  };
}

const AUDIT_ID = '9d07cfe1-0a7d-4afa-a92a-77e9c0f0d211';

test('a job built by the framework satisfies the contract', () => {
  assert.deepEqual(validateExtractJob(job('a.csv', 'text/csv')), { ok: true, value: job('a.csv', 'text/csv') });
});

test('csv list → valid result → valid drafts', async () => {
  const result = await runReferenceExtractor(job('Türliste.csv', 'text/csv'), new TextEncoder().encode(CSV), {});
  const validation = validateExtractResult(result);
  assert.ok(validation.ok, validation.ok ? '' : validation.problems.join('; '));
  assert.equal(result.outcome, 'complete');
  assert.equal(result.positions.length, 3);
  assert.deepEqual(result.positions[0].source, { sheet: 'CSV', row: 2, ref: 'EG-014' });
  assert.deepEqual(result.positions[2].attributes?.[0], { key: 'breite', value: '885 mm', numeric: 885, unit: 'mm' });

  const drafts = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet: PROPERTY_SET, now: '2026-11-30T12:00:00Z', newId: randomUUID });
  for (const draft of drafts) {
    const check = validateDraft(draft);
    assert.ok(check.ok, check.ok ? '' : `${draft.item.name}: ${check.problems.join('; ')}`);
  }
  const products = drafts.filter((draft) => draft.item.type === 'PRODUCT');
  const instances = drafts.filter((draft) => draft.item.type === 'INSTANCE');
  assert.equal(products.length, 2, 'two door types');
  assert.equal(instances.length, 3, 'three doors');

  const wood = products.find((draft) => draft.item.name === 'Innentür Holz T30');
  assert.ok(wood);
  assert.equal(wood.item.amount, 2);
  assert.equal(wood.item.unit, 'Stück');
  // The product's name is mirrored into the bag because the audit lists `name` as a property.
  assert.deepEqual(wood.item.properties, { breite: { value: 1010, unit: 'mm' }, hoehe: { value: 2135, unit: 'mm' }, name: 'Innentür Holz T30' });
  assert.equal(wood.sources.length, 2);
  assert.deepEqual(commitBlockers(wood), []);

  const first = instances.find((draft) => draft.item.parent_id === wood.draft_id);
  assert.ok(first);
  assert.equal(first.item.name, 'Innentür Holz T30 EG-014');
  // "Brand_Schutz" matches the slug `brand-schutz`. "Raum" is no property: kept, flagged, not sent.
  assert.deepEqual(first.item.properties, { 'brand-schutz': 'T30' });
  assert.deepEqual(first.unmapped_attributes.map((attribute) => attribute.key), ['raum']);
  assert.deepEqual(first.review_reasons, ['property_unmapped']);
});

test('xlsx with a quantity and a unit column', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Fenster');
  sheet.addRow(['Fensterliste Bestand']);
  sheet.addRow(['Pos', 'Bezeichnung', 'Menge', 'Einheit', 'Breite (mm)']);
  sheet.addRow(['1', 'Holzfenster 2-flügelig', 12, 'St', 1230]);
  sheet.addRow(['2', 'Fensterbank Naturstein', '14,5', 'lfm', '']);
  sheet.addRow(['3', 'Sonderverglasung', 3, 'Paletten', '']);
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());

  const result = await runReferenceExtractor(job('Fensterliste.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), bytes, {});
  const validation = validateExtractResult(result);
  assert.ok(validation.ok, validation.ok ? '' : validation.problems.join('; '));
  assert.deepEqual(result.positions.map((position) => [position.quantity, position.unit]), [[12, 'St'], [14.5, 'lfm'], [3, 'Paletten']]);

  const drafts = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet: PROPERTY_SET, now: '2026-11-30T12:00:00Z', newId: randomUUID });
  for (const draft of drafts) assert.ok(validateDraft(draft).ok);
  const byName = (name: string) => drafts.find((draft) => draft.item.type === 'PRODUCT' && draft.item.name === name);
  assert.equal(byName('Fensterbank Naturstein')?.item.unit, 'm');
  assert.equal(byName('Fensterbank Naturstein')?.item.amount, 14.5);
  // "Paletten" is none of Concore's units: the draft is flagged and cannot be committed as it is.
  assert.deepEqual(commitBlockers(byName('Sonderverglasung')!), ['unit_unmapped']);
});

test('a pdf fails cleanly while no model extractor exists', async () => {
  const result = await runReferenceExtractor(job('Plan.pdf', 'application/pdf'), new Uint8Array([1, 2, 3]), {});
  assert.ok(validateExtractResult(result).ok);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.failure?.code, 'unsupported_format');
});

test('units and result keys', () => {
  assert.equal(mapUnit('St.'), 'Stück');
  assert.equal(mapUnit('m 2'), 'm²');
  assert.equal(mapUnit('Paletten'), null);
  const address = { scope: 'org:1ae972fd', buildingId: 'b-1', runId: '20261130T120400Z-ab12cd', documentId: 'd-1', attempt: 2 };
  assert.deepEqual(parseResultKey(resultKey(address)), address);
});

// ---------------------------------------------------------------- manual extractor

import exampleComplete from '../../contracts/extract/examples/result.complete.json';
import { buildManualPrompt, parseManualAnswer } from './manual';

test('the manual prompt names every document, its job and the answer format', () => {
  const jobs = [
    { jobId: 'run-1.doc-a', name: 'Türliste.xlsx', mediaType: 'application/vnd.ms-excel', url: 'https://files.example/a?sig=1' },
    { jobId: 'run-1.doc-b', name: 'LV.pdf', mediaType: 'application/pdf', url: 'https://files.example/b?sig=2' },
  ];
  for (const language of ['de', 'en'] as const) {
    const prompt = buildManualPrompt({ language, auditName: 'Potentialanalyse', properties: answerableProperties(PROPERTY_SET), jobs });
    for (const job of jobs) for (const part of [job.jobId, job.name, job.url]) assert.ok(prompt.includes(part), `${language}: ${part}`);
    assert.ok(prompt.includes('"contract_version"') && prompt.includes('`brand-schutz`'));
    // The item's own fields are answered by the item, not by an attribute.
    for (const core of ['name', 'menge', 'mengeneinheit']) assert.ok(!prompt.includes(`- \`${core}\` (`), `${language}: ${core} is not offered`);
  }
});

test('the manual prompt lists every product class and asks for one per product', () => {
  // As on staging: some 300 classes, well over the limit for other choice lists.
  const choices = Array.from({ length: 320 }, (_, index) => ({ value: `AB.${String(Math.floor(index / 10)).padStart(2, '0')}.${String(index % 10).padStart(2, '0')}`, label: `Klasse ${index}`, group: `AB.${String(Math.floor(index / 10)).padStart(2, '0')} Gruppe` }));
  const klasse = { slug: 'produktklasse', label: 'Produktklasse', type: 'select' as const, on: 'product' as const, mandatoryProduct: false, mandatoryInstance: false, optionSource: 'product_class', choices };
  const manufacturers = { slug: 'hersteller', label: 'Hersteller', type: 'multiselect' as const, on: 'product' as const, mandatoryProduct: false, mandatoryInstance: false, optionSource: 'manufacturer', choices: choices.map((choice) => ({ value: choice.value, label: `Firma ${choice.label}` })) };
  for (const language of ['de', 'en'] as const) {
    const prompt = buildManualPrompt({ language, auditName: 'A', properties: [klasse, manufacturers], jobs: [] });
    assert.ok(prompt.includes('`AB.31.09` Klasse 319'), `${language}: the last class is listed`);
    assert.ok(prompt.includes('  - AB.00 Gruppe'), `${language}: classes are grouped by parent`);
    assert.ok(!prompt.includes('Firma Klasse 0'), `${language}: a long list of another property stays out`);
    assert.ok(prompt.includes('`produktklasse` für jeden `type_key`') || prompt.includes('`produktklasse` for every `type_key`'), `${language}: every product is classified`);
  }
  // Without the property, no rule asks for it.
  assert.ok(!buildManualPrompt({ language: 'en', auditName: 'A', properties: [manufacturers], jobs: [] }).includes('Classify every product'));
});

test('a pasted answer is found in prose, fences, arrays and several blocks', () => {
  const one = { ...exampleComplete, job_id: 'run-1.doc-a' };
  const two = { ...exampleComplete, job_id: 'run-1.doc-b' };
  const fenced = `Here you go:\n\`\`\`json\n${JSON.stringify(one, null, 2)}\n\`\`\`\nand the second, with a } in a "string {":\n\`\`\`json\n${JSON.stringify({ ...two, warnings: ['a } and {'] })}\n\`\`\`\nDone.`;
  for (const text of [JSON.stringify(one), JSON.stringify([one, two]), fenced]) {
    const answer = parseManualAnswer(text);
    assert.ok(answer.ok);
    for (const result of answer.ok ? answer.results : []) assert.ok(validateExtractResult(result).ok);
  }
  const answer = parseManualAnswer(fenced);
  assert.deepEqual(answer.ok && answer.results.map((r) => r.job_id), ['run-1.doc-a', 'run-1.doc-b']);
});

test('a pasted answer without extractor and version gets them; text without an answer is refused', () => {
  const bare: Record<string, unknown> = { ...exampleComplete, job_id: 'run-1.doc-a' };
  delete bare.extractor;
  delete bare.contract_version;
  const answer = parseManualAnswer(JSON.stringify(bare));
  assert.ok(answer.ok && validateExtractResult(answer.results[0]).ok);
  assert.deepEqual(parseManualAnswer('   '), { ok: false, reason: 'empty' });
  assert.deepEqual(parseManualAnswer('Sorry, I cannot open the links.'), { ok: false, reason: 'no_json' });
  assert.deepEqual(parseManualAnswer('{"hello": 1}'), { ok: false, reason: 'no_json' });
});

test('a manufacturer and a dimension are found although the document names them differently', () => {
  const plain = { mandatoryProduct: false, mandatoryInstance: false } as const;
  const propertySet: AuditPropertySet = {
    id: 'set-4',
    name: 'Potentialanalyse',
    properties: [
      {
        slug: 'hersteller', label: 'Hersteller', type: 'multiselect', on: 'instance', ...plain, optionSource: 'manufacturer',
        choices: [
          { value: 'm-1', label: 'Straehle' },
          { value: 'm-2', label: 'Knauf Gips KG' },
          { value: 'm-3', label: 'Knauf Insulation' },
          { value: 'm-4', label: 'Lindner' },
          { value: 'm-5', label: 'Lindner Group' },
        ],
      },
      { slug: 'oberflaeche', label: 'Oberfläche', type: 'select', on: 'instance', ...plain, choices: [{ value: 'o-1', label: 'Lackiert matt' }] },
      { slug: 'tiefe', label: 'Tiefe/Dicke', type: 'number', on: 'instance', ...plain },
      { slug: 'hoehe', label: 'Höhe/Länge', type: 'number', on: 'instance', ...plain },
    ],
  };
  const position = (id: string, attributes: { key: string; value: string }[]) => ({
    id, type_key: id, name: id, description: null, quantity: 1, unit: 'St', attributes,
    source: { sheet: 'S', row: 1 }, confidence: 0.95, capture: 'structured' as const,
  });
  const result = {
    ...exampleComplete,
    positions: [
      // Umlauts written out, and a thickness under the fixed key instead of the audit's slug.
      position('a', [{ key: 'hersteller', value: 'Strähle' }, { key: 'dicke', value: '100' }, { key: 'Länge', value: '2500' }]),
      // The company named in full; one entry is the start of it.
      position('b', [{ key: 'hersteller', value: 'Strähle Raum-Systeme GmbH' }]),
      // Seventeen Knaufs on staging: a bare "Knauf" names none of them.
      position('c', [{ key: 'hersteller', value: 'Knauf' }]),
      // The start of exactly one entry; and of two entries the longer one that still fits.
      position('d', [{ key: 'hersteller', value: 'Knauf Gips; Lindner Group SE' }]),
      // Only manufacturers are matched by their start. The slug wins over a key that means the same property.
      position('e', [{ key: 'oberflaeche', value: 'Lackiert' }, { key: 'hoehe', value: '2100' }, { key: 'laenge', value: '900' }]),
    ],
  } as Parameters<typeof buildDrafts>[0]['result'];
  const drafts = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet, now: '2026-12-08T12:00:00Z', newId: randomUUID });
  const instance = (id: string) => drafts.find((draft) => draft.item.type === 'INSTANCE' && draft.sources[0].position_id === id);
  const unmapped = (id: string) => instance(id)?.unmapped_attributes.map((a) => `${a.key}:${a.reason}`);
  assert.deepEqual(instance('a')?.item.properties, { hersteller: 'm-1', tiefe: { value: 100 }, hoehe: { value: 2500 } });
  assert.deepEqual(instance('b')?.item.properties, { hersteller: 'm-1' });
  assert.deepEqual(unmapped('c'), ['hersteller:no_choice']);
  assert.deepEqual(instance('d')?.item.properties, { hersteller: ['m-2', 'm-5'] });
  assert.deepEqual(instance('e')?.item.properties, { hoehe: { value: 2100 } });
  assert.deepEqual(unmapped('e'), ['oberflaeche:no_choice', 'laenge:no_property']);

  for (const language of ['de', 'en'] as const) assert.ok(buildManualPrompt({ language, auditName: 'A', properties: [], jobs: [] }).includes('`tiefe` (Tiefe/Dicke)'), language);
});

test('the manual prompt carries the rules that keep the inventory clean', () => {
  for (const language of ['de', 'en'] as const) {
    const prompt = buildManualPrompt({ language, auditName: 'A', properties: [], jobs: [{ jobId: 'r.d', name: 'x.pdf', mediaType: 'application/pdf', url: 'https://f/x' }] });
    for (const part of ['include: false', 'type_key', 'extensions', 'matflow', 'related_refno', 'handwritten', 'partial', 'fabrikat', 'raumnummer', 'geschoss']) assert.ok(prompt.includes(part), `${language}: ${part}`);
  }
});

test('the manual prompt carries the result schema without its descriptions, which repeat the instructions', () => {
  const prompt = buildManualPrompt({ language: 'de', auditName: 'A', properties: [], jobs: [] });
  const block = prompt.split('```json\n')[1]!.split('\n```')[0]!;
  const schema = JSON.parse(block) as { $defs: { position: { properties: Record<string, unknown> } } };
  assert.ok(!block.includes('"description":"'), 'no description texts');
  // The position's long text is a property called `description`; it must survive.
  assert.ok('description' in schema.$defs.position.properties);
  assert.ok(block.includes('"contract_version"') && block.includes('"additionalProperties":false'));
});

test('the spellings the manual prompt promises are the ones the framework maps', () => {
  const promised: [string, string][] = [['St', 'Stück'], ['Stk', 'Stück'], ['Stck', 'Stück'], ['m', 'm'], ['lfm', 'm'], ['lfdm', 'm'], ['m2', 'm²'], ['qm', 'm²'], ['m3', 'm³'], ['cbm', 'm³'], ['kg', 'kg']];
  for (const [written, unit] of promised) assert.equal(mapUnit(written), unit, written);
  for (const unmapped of ['psch', 't', 'l', 'h', 'Satz', 'Anl']) assert.equal(mapUnit(unmapped), null, unmapped);
  const prompt = buildManualPrompt({ language: 'de', auditName: 'A', properties: [], jobs: [] });
  for (const unit of ['`m`', '`m²`', '`m³`', '`kg`', '`Stück`']) assert.ok(prompt.includes(unit), unit);
  // A lump sum for one component is one piece, not a unit the framework cannot map.
  for (const language of ['de', 'en'] as const) assert.ok(buildManualPrompt({ language, auditName: 'A', properties: [], jobs: [] }).includes('`unit: "St"`'), language);
});

test('product Eigenschaften come from all positions; disagreements, reasons and origins are recorded', () => {
  const propertySet: AuditPropertySet = {
    id: 'set-2',
    name: 'Mapping',
    properties: [
      { slug: 'material', label: 'Material', type: 'text', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'hersteller', label: 'Hersteller', type: 'text', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'breite', label: 'Breite', type: 'number', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'raum', label: 'Raum', type: 'select', on: 'instance', mandatoryProduct: false, mandatoryInstance: false, optionSource: 'building_layout_location' },
    ],
  };
  const position = (id: string, attributes: { key: string; value: string }[], unit = 'St') => ({
    id,
    type_key: 'tuer',
    name: 'Tür',
    description: null,
    quantity: 1,
    unit,
    attributes,
    source: { sheet: 'S', row: Number(id.slice(1)) },
    confidence: 0.95,
    capture: 'structured' as const,
  });
  const result = {
    ...exampleComplete,
    positions: [
      position('r1', [{ key: 'Material', value: 'Eiche' }, { key: 'breite', value: 'breit' }]),
      position('r2', [{ key: 'material', value: 'Buche' }, { key: 'Hersteller', value: 'Huga' }, { key: 'raum', value: '0.14' }]),
      position('r3', [{ key: 'material', value: 'Buche' }, { key: 'farbe', value: 'weiß' }], 'Paar'),
    ],
  } as Parameters<typeof buildDrafts>[0]['result'];

  const drafts = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet, now: '2026-11-30T12:00:00Z', newId: randomUUID });
  for (const draft of drafts) {
    const check = validateDraft(draft);
    assert.ok(check.ok, check.ok ? '' : `${draft.item.type}: ${check.problems.join('; ')}`);
  }
  const product = drafts.find((draft) => draft.item.type === 'PRODUCT');
  assert.ok(product);
  // Most positions say Buche; the manufacturer is only on the second position and still lands.
  assert.deepEqual(product.item.properties, { material: 'Buche', hersteller: 'Huga' });
  assert.deepEqual(product.property_origins?.hersteller, { key: 'Hersteller', position_id: 'r2' });
  assert.deepEqual(product.property_conflicts, [
    { slug: 'material', values: [{ value: 'Buche', position_ids: ['r2', 'r3'] }, { value: 'Eiche', position_ids: ['r1'] }] },
  ]);
  assert.ok(product.review_reasons.includes('property_conflict'));
  assert.deepEqual(commitBlockers(product).includes('property_conflict'), false);

  const reasons = (id: string) =>
    drafts.find((draft) => draft.item.type === 'INSTANCE' && draft.sources[0].position_id === id)?.unmapped_attributes.map((a) => `${a.key}:${a.reason}`);
  assert.deepEqual(reasons('r1'), ['breite:value_invalid']);
  assert.deepEqual(reasons('r2'), ['raum:location']);
  assert.deepEqual(reasons('r3'), ['farbe:no_property', 'unit:unit']);
});

test('a select value is stored as its choice: by value or label, refused when it names none', () => {
  const propertySet: AuditPropertySet = {
    id: 'set-3',
    name: 'Klassen',
    properties: [
      {
        slug: 'produktklasse',
        label: 'Produktklasse',
        type: 'select',
        on: 'product',
        mandatoryProduct: false,
        mandatoryInstance: false,
        optionSource: 'product_class',
        choices: [
          { value: 'TU-01', label: 'Innentür', group: 'Türen' },
          { value: 'FE-01', label: 'Fenster', group: 'Fenster' },
        ],
      },
      { slug: 'farbe', label: 'Farbe', type: 'select', on: 'instance', mandatoryProduct: false, mandatoryInstance: false, openChoices: true, choices: [{ value: 'weiss', label: 'Weiß' }] },
      { slug: 'oberflaeche', label: 'Oberfläche', type: 'multiselect', on: 'instance', mandatoryProduct: false, mandatoryInstance: false, choices: [{ value: 'lackiert', label: 'Lackiert' }, { value: 'furniert', label: 'Furniert' }] },
    ],
  };
  const position = (id: string, typeKey: string, attributes: { key: string; value: string }[]) => ({
    id, type_key: typeKey, name: typeKey, description: null, quantity: 1, unit: 'St', attributes,
    source: { sheet: 'S', row: 1 }, confidence: 0.95, capture: 'structured' as const,
  });
  const result = {
    ...exampleComplete,
    positions: [
      position('a', 'tuer', [{ key: 'produktklasse', value: '  innentür ' }, { key: 'farbe', value: 'Weiß' }, { key: 'oberflaeche', value: 'lackiert; Furniert' }]),
      position('b', 'fenster', [{ key: 'produktklasse', value: 'fe-01' }, { key: 'farbe', value: 'Anthrazit' }, { key: 'oberflaeche', value: 'gebürstet' }]),
      position('c', 'treppe', [{ key: 'produktklasse', value: 'Treppe' }]),
    ],
  } as Parameters<typeof buildDrafts>[0]['result'];
  const drafts = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet, now: '2026-11-30T12:00:00Z', newId: randomUUID });
  for (const draft of drafts) {
    const check = validateDraft(draft);
    assert.ok(check.ok, check.ok ? '' : check.problems.join('; '));
  }
  const product = (name: string) => drafts.find((draft) => draft.item.type === 'PRODUCT' && draft.item.name === name);
  const instance = (id: string) => drafts.find((draft) => draft.item.type === 'INSTANCE' && draft.sources[0].position_id === id);
  assert.deepEqual(product('tuer')?.item.properties, { produktklasse: 'TU-01' });
  assert.deepEqual(product('fenster')?.item.properties, { produktklasse: 'FE-01' });
  assert.deepEqual(product('treppe')?.item.properties, {});
  assert.deepEqual(instance('a')?.item.properties, { farbe: 'weiss', oberflaeche: ['lackiert', 'furniert'] });
  // Users may add colours: an unknown one is kept as text. Surfaces may not: refused.
  assert.deepEqual(instance('b')?.item.properties, { farbe: 'Anthrazit' });
  assert.deepEqual(instance('b')?.unmapped_attributes.map((a) => `${a.key}:${a.reason}`), ['oberflaeche:no_choice']);
  assert.deepEqual(instance('c')?.unmapped_attributes.map((a) => `${a.key}:${a.reason}`), ['produktklasse:no_choice']);

  const prompt = buildManualPrompt({ language: 'de', auditName: 'A', properties: propertySet.properties, jobs: [] });
  assert.ok(prompt.includes('- `produktklasse` (Produktklasse, eine Auswahl, Produktebene), Auswahl:\n  - Türen\n    - `TU-01` Innentür'));
  assert.ok(prompt.includes('  - `weiss` Weiß'));
  assert.ok(prompt.includes('genau einen der aufgeführten Werte'));
});

test('the manual prompt gives each link its own block, a short local name and asks for one array', () => {
  const url = 'https://bucket.s3.amazonaws.com/organisations/o/uploads/u/T%C3%BCr-%20und%20Fensterliste%20(final).xlsx?X-Amz-Signature=abc';
  const prompt = buildManualPrompt({
    language: 'de',
    auditName: 'A',
    properties: [],
    jobs: [
      { jobId: 'run-1.doc-1', name: 'Tür- und Fensterliste (final).xlsx', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', url },
      { jobId: 'run-1.doc-2', name: 'Scan', mediaType: 'application/pdf', url: 'https://bucket.s3.amazonaws.com/x?sig=1' },
    ],
  });
  assert.ok(prompt.includes(`   - Lokaler Name: \`dokument-1.xlsx\`\n   - Link:\n     \`\`\`text\n     ${url}\n     \`\`\``));
  assert.ok(prompt.includes(`curl -fsSL -o dokument-1.xlsx '${url}'`));
  assert.ok(prompt.includes('`dokument-2.pdf`'));
  assert.ok(prompt.includes('genau ein ```json-Codeblock mit einem JSON-Array'));
  // The example answer is itself an array, and an array answer is read back as its results.
  const example = /### Beispiel einer Antwort \(ein Dokument\)\n```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? '';
  assert.ok(example.startsWith('['));
  const parsed = parseManualAnswer('```json\n' + example + '\n```');
  assert.ok(parsed.ok && parsed.results.length === 1 && parsed.results[0].job_id === 'run-1.doc-1');
});

test('a person edits Eigenschaften: checked by type and choice, origin dropped, conflict settled', () => {
  const propertySet: AuditPropertySet = {
    id: 'set-4',
    name: 'Edit',
    properties: [
      { slug: 'name', label: 'Name', type: 'text', on: 'product', mandatoryProduct: true, mandatoryInstance: false },
      { slug: 'material', label: 'Material', type: 'text', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'klasse', label: 'Klasse', type: 'select', on: 'product', mandatoryProduct: true, mandatoryInstance: false, choices: [{ value: 'TU-01', label: 'Innentür' }] },
      { slug: 'breite', label: 'Breite', type: 'number', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'demontierbar', label: 'Demontierbar', type: 'boolean', on: 'product', mandatoryProduct: false, mandatoryInstance: false },
      { slug: 'raum', label: 'Raum', type: 'select', on: 'instance', mandatoryProduct: false, mandatoryInstance: false },
    ],
  };
  assert.deepEqual(editableProperties(propertySet, 'PRODUCT').map((p) => p.slug), ['material', 'klasse', 'breite', 'demontierbar']);
  assert.deepEqual(editableProperties(propertySet, 'INSTANCE').map((p) => p.slug), ['raum']);

  const position = (id: string, material: string) => ({
    id, type_key: 'tuer', name: 'Tür', description: null, quantity: 1, unit: 'St', attributes: [{ key: 'material', value: material }, { key: 'breite', value: '1010', numeric: 1010, unit: 'mm' }],
    source: { sheet: 'S', row: 1 }, confidence: 0.95, capture: 'structured' as const,
  });
  const result = { ...exampleComplete, positions: [position('p1', 'Eiche'), position('p2', 'Buche')] } as Parameters<typeof buildDrafts>[0]['result'];
  const product = buildDrafts({ result, auditId: AUDIT_ID, documentId: 'doc-1', runId: 'run-1', propertySet, now: '2026-11-30T12:00:00Z', newId: randomUUID }).find((d) => d.item.type === 'PRODUCT')!;
  assert.ok(product.review_reasons.includes('property_conflict'));
  assert.ok(product.review_reasons.includes('mandatory_missing'));

  assert.deepEqual(applyPropertyEdits(product, { klasse: 'Innentür', raum: 'x', unbekannt: 'y', demontierbar: 'vielleicht' }, propertySet), {
    ok: false,
    invalid: ['klasse', 'raum', 'unbekannt', 'demontierbar'],
  });

  const edited = applyPropertyEdits(product, { material: 'Buche', klasse: 'TU-01', breite: { value: 1010, unit: 'mm' }, demontierbar: 'not_specified' }, propertySet);
  assert.ok(edited.ok);
  const reviewed = withReview(edited.draft, propertySet, false);
  assert.ok(validateDraft(reviewed).ok);
  assert.deepEqual(reviewed.item.properties, { material: 'Buche', breite: { value: 1010, unit: 'mm' }, name: 'Tür', klasse: 'TU-01', demontierbar: 'not_specified' });
  // The changed material lost its origin and settled the conflict; the unchanged width kept its origin.
  assert.equal(reviewed.property_origins?.material, undefined);
  assert.deepEqual(reviewed.property_origins?.breite, { key: 'breite', position_id: 'p1' });
  assert.equal(reviewed.property_conflicts, undefined);
  assert.deepEqual(reviewed.review_reasons, []);

  const cleared = applyPropertyEdits(reviewed, { breite: null }, propertySet);
  assert.ok(cleared.ok && !('breite' in cleared.draft.item.properties));
});

// ---------------------------------------------------------------- catalogue drafts

const CATALOG_IDS = {
  din: '6f0c2a52-6f0e-4f6e-9a55-0d6d2c1c7a10',
  epdA: '0b7f7a1e-3c53-4c0a-8f63-2f0f4a8f2b11',
  epdB: '1c8f7a1e-3c53-4c0a-8f63-2f0f4a8f2b12',
  material: 'b3a9f0d4-52c1-4b7e-9d0a-7f1e6c2d9a12',
  cpx: 'c4a9f0d4-52c1-4b7e-9d0a-7f1e6c2d9a13',
  cpxDefault: 'd5a9f0d4-52c1-4b7e-9d0a-7f1e6c2d9a14',
};

/** A `ProductCreateIN` body as Concore's own editor sends it: refs, positions, nulls. */
const CONCORE_BODY = {
  name: '  Wand, gedämmt ',
  classification: { din_category_id: CATALOG_IDS.din, reference_unit: 'm2', life_span: 50, product_class_id: null },
  circularity: { cpx: { preuse_id: CATALOG_IDS.cpx, separability_id: '', deconstructability_id: null } },
  environmental: {
    graphic_group: 'g-b',
    groups: [
      // Out of order on purpose: position decides.
      { ref: 'g-b', position: 1, rows: [{ ref: 'r-3', position: 0, epd_id: CATALOG_IDS.epdB, material_id: CATALOG_IDS.material, factor: 2 }] },
      {
        ref: 'g-a',
        position: 0,
        rows: [
          { ref: 'r-2', position: 1, epd_id: CATALOG_IDS.epdB, material_id: CATALOG_IDS.material, factor: 0.5, contaminations: [{ compatibility_class: 'S2', contaminant_row_ref: 'r-1', contaminant_label: null }] },
          { ref: 'r-1', position: 0, epd_id: CATALOG_IDS.epdA, material_id: CATALOG_IDS.material, factor: 0.12, contaminations: null },
        ],
      },
    ],
  },
  media: { file_ids: [] },
  properties: { product: { 'lcc:cost': 12.5, empty: '' }, epd: { 'r-1': { 'circularity:bbsr_density': 30 } } },
};

test('the catalogue draft examples satisfy their schema', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const name of ['product', 'component']) {
    const example = JSON.parse(await readFile(new URL(`../../contracts/catalog-draft/examples/${name}.json`, import.meta.url), 'utf8'));
    const validation = validateCatalogDraft(example);
    assert.ok(validation.ok, validation.ok ? '' : `${name}: ${validation.problems.join('; ')}`);
    assert.deepEqual(catalogBlockers(example.product, example.kind), [], name);
    assert.deepEqual(toCatalogProduct(example.product), example.product, name);
  }
});

test('a component draft: layers in order, described layers judged as products', () => {
  const inline = { classification: { din_category_id: CATALOG_IDS.din, reference_unit: 'M3', life_span: 50 }, environmental: { epd_groups: [{ position: 0, rows: [{ position: 0, epd_id: CATALOG_IDS.epdA, material_id: CATALOG_IDS.material, factor: 1 }] }] } };
  // As Concore's own product drafts carry layers: `order`, and the name on the layer.
  const draft = newCatalogDraft({
    product: {
      name: 'Außenwand',
      classification: { reference_unit: 'M2', din_category_id: null },
      layers: [
        { order: 1, unit_conversion: 0.12, thickness: 120, name: 'Mineralwolle 120 mm', product: inline },
        { order: 0, unit_conversion: 0.2, thickness: 200, product_id: CATALOG_IDS.epdB },
      ],
    },
    now: new Date('2026-12-08T10:20:00Z'),
    random: randomUUID(),
  });
  assert.equal(draft.kind, 'COMPONENT');
  const validation = validateCatalogDraft(draft);
  assert.ok(validation.ok, validation.ok ? '' : validation.problems.join('; '));
  assert.doesNotThrow(() => marshall(draft, { removeUndefinedValues: false }));
  assert.deepEqual(draft.product.layers?.map((layer) => [layer.product_id, layer.product?.name, layer.unit_conversion]), [
    [CATALOG_IDS.epdB, undefined, 0.2],
    [undefined, 'Mineralwolle 120 mm', 0.12],
  ]);
  assert.deepEqual(catalogBlockers(draft.product, 'COMPONENT'), []);
  // Judged as a product it is none.
  assert.ok(catalogBlockers(draft.product, 'PRODUCT').some((issue) => issue.path === 'layers' && issue.code === 'not_allowed'));

  assert.throws(() => toComponentBody(draft.product, []), /Layer 1 has no product/);
  const body = toComponentBody(draft.product, [undefined, CATALOG_IDS.epdA]);
  assert.deepEqual(body.classification, { din_category_id: null, reference_unit: 'M2', life_span: null, product_class_id: null });
  assert.deepEqual(body.component_parts.items.map((part) => [part.ref, part.position, part.product_id, part.unit_conversion, part.thickness]), [
    ['part-0', 0, CATALOG_IDS.epdB, 0.2, 200],
    ['part-1', 1, CATALOG_IDS.epdA, 0.12, 120],
  ]);

  const broken = toCatalogProduct({ name: 'Wand', classification: { reference_unit: 'M2' }, layers: [{ unit_conversion: 0 }, { unit_conversion: 1, product_id: CATALOG_IDS.din, product: { name: 'x' } }, { unit_conversion: 1, name: 'Putz', product: { classification: { reference_unit: 'M2' } } }] });
  assert.deepEqual(catalogBlockers(broken, 'COMPONENT').map((issue) => `${issue.path} ${issue.code}`), [
    'layers.0.unit_conversion not_positive',
    'layers.0.product missing',
    'layers.1.product_id ambiguous',
    'layers.2.product.classification.din_category_id missing',
    'layers.2.product.classification.life_span missing',
    'layers.2.product.groups missing',
  ]);
  assert.equal(toDraftPath('component_parts.items[1].unit_conversion'), 'layers.1.unit_conversion');
});

test('a Concore create body → stored shape → the same create body', () => {
  const draft = newCatalogDraft({ product: CONCORE_BODY, now: new Date('2026-12-08T10:15:00Z'), random: randomUUID() });
  const validation = validateCatalogDraft(draft);
  assert.ok(validation.ok, validation.ok ? '' : validation.problems.join('; '));

  // Stored: order instead of positions and refs, no nulls or empties, row properties on the row.
  assert.deepEqual(draft.product, {
    name: 'Wand, gedämmt',
    classification: { din_category_id: CATALOG_IDS.din, reference_unit: 'M2', life_span: 50 },
    cpx: { preuse_id: CATALOG_IDS.cpx },
    groups: [
      {
        rows: [
          { epd_id: CATALOG_IDS.epdA, material_id: CATALOG_IDS.material, factor: 0.12, properties: { 'circularity:bbsr_density': 30 } },
          { epd_id: CATALOG_IDS.epdB, material_id: CATALOG_IDS.material, factor: 0.5, contaminations: [{ compatibility_class: 'S2', contaminant_row_index: 0 }] },
        ],
      },
      { rows: [{ epd_id: CATALOG_IDS.epdB, material_id: CATALOG_IDS.material, factor: 2 }] },
    ],
    graphic_group_index: 1,
    properties: { 'lcc:cost': 12.5 },
  });
  // DynamoDB takes it as it is: marshalling throws on undefined, NaN and Infinity.
  assert.doesNotThrow(() => marshall(draft, { removeUndefinedValues: false }));
  // Storing is idempotent.
  assert.deepEqual(toCatalogProduct(draft.product), draft.product);

  assert.deepEqual(catalogBlockers(draft.product), []);
  const defaults = { preuse_id: CATALOG_IDS.cpxDefault, separability_id: CATALOG_IDS.cpxDefault, deconstructability_id: CATALOG_IDS.cpxDefault, reusability_id: CATALOG_IDS.cpxDefault };
  const { body, cpxDefaulted } = toCreateBody(draft.product, defaults);
  assert.deepEqual(cpxDefaulted, ['separability', 'deconstructability', 'reusability']);
  assert.equal(body.circularity.cpx.preuse_id, CATALOG_IDS.cpx);
  assert.equal(body.circularity.cpx.reusability_id, CATALOG_IDS.cpxDefault);
  assert.deepEqual(body.environmental.groups.map((group) => [group.ref, group.position, group.rows.map((row) => [row.ref, row.position, row.epd_id])]), [
    ['g0', 0, [['g0.r0', 0, CATALOG_IDS.epdA], ['g0.r1', 1, CATALOG_IDS.epdB]]],
    ['g1', 1, [['g1.r0', 0, CATALOG_IDS.epdB]]],
  ]);
  assert.equal(body.environmental.graphic_group, 'g1');
  assert.equal(body.environmental.groups[0]?.rows[1]?.contaminations?.[0]?.contaminant_row_ref, 'g0.r0');
  assert.deepEqual(body.properties, { product: { 'lcc:cost': 12.5 }, epd: { 'g0.r0': { 'circularity:bbsr_density': 30 } } });
  assert.throws(() => toCreateBody(draft.product, {}), /No CPX option/);
});

test('an incomplete catalogue draft is stored and says what is missing', () => {
  const draft = newCatalogDraft({
    product: { name: 'Stahltür', classification: { reference_unit: 'Stück', life_span: 0 }, environmental: { epd_groups: [{ position: 0, rows: [{ position: 0, epd_id: 'kein-id', factor: Number.NaN }] }] } },
    now: new Date('2026-12-08T10:15:00Z'),
    random: randomUUID(),
    sources: [{ kind: 'agent', author: 'assay' }],
  });
  const validation = validateCatalogDraft(draft);
  assert.ok(validation.ok, validation.ok ? '' : validation.problems.join('; '));
  assert.doesNotThrow(() => marshall(draft, { removeUndefinedValues: false }));
  assert.deepEqual(catalogBlockers(draft.product), [
    { path: 'classification.din_category_id', code: 'missing' },
    { path: 'classification.reference_unit', code: 'missing' },
    { path: 'classification.life_span', code: 'not_positive' },
    { path: 'groups.0.rows.0.epd_id', code: 'not_an_id' },
    { path: 'groups.0.rows.0.material_id', code: 'missing' },
    { path: 'groups.0.rows.0.factor', code: 'missing' },
  ]);
  assert.throws(() => toCreateBody(draft.product, {}), /not complete/);
  // An empty draft is a draft too.
  assert.ok(validateCatalogDraft(newCatalogDraft({ product: {}, now: new Date(), random: randomUUID() })).ok);
  assert.equal(toDraftPath('environmental.groups[0].rows[1].epd_id'), 'groups.0.rows.1.epd_id');
  assert.equal(toDraftPath('properties.epd.g0.r1.circularity:bbsr_density'), 'groups.0.rows.1.properties.circularity:bbsr_density');
});

// ---------------------------------------------------------------- synced catalogue

test('the synced catalogue is searched by folded words and diffed by hash', () => {
  const base = { revision: 1, is_public: false, modified_at: '2026-12-01T00:00:00Z' };
  const wool = catalogEntry({ ...base, product_id: 'p1', type: 'PRODUCT', name: 'Mineralwolle-Dämmung 120 mm', reference_unit: 'M2', din: { id: 'd1', number: '335', name: 'Außenwandbekleidungen' }, materials: [{ id: 'm1', name: 'Mineralwolle' }] });
  const door = catalogEntry({ ...base, product_id: 'p2', type: 'PRODUCT', name: 'Stahltür T30', reference_unit: 'PCS', din: { id: 'd2', number: '344', name: 'Innentüren' }, materials: [{ id: 'm2', name: 'Stahl' }] });
  const wall = catalogEntry({ ...base, product_id: 'c1', type: 'COMPONENT', name: 'Außenwand gedämmt', reference_unit: 'M2', din: { id: 'd3', number: '330' }, parts: [{ product_id: 'p1', name: 'Mineralwolle-Dämmung 120 mm' }] });
  const entries = [door, wall, wool];
  const ids = (query: Parameters<typeof searchCatalog>[1]) => searchCatalog(entries, query).map((hit) => hit.entry.product_id);

  assert.equal(fold('Außenwand, gedämmt (120 mm)'), 'aussenwand gedammt 120 mm');
  // In the name beats in a part's name; umlauts and case do not matter.
  assert.deepEqual(ids({ text: 'DAMMUNG mineralwolle' }), ['p1', 'c1']);
  // The middle of a word counts from four letters on.
  assert.deepEqual(ids({ text: 'wolle' }), ['p1', 'c1']);
  assert.deepEqual(ids({ text: 'tur' }), []);
  assert.deepEqual(ids({ text: 'stahl' }), ['p2']);
  assert.deepEqual(ids({ din_number: '33' }), ['c1', 'p1']);
  assert.deepEqual(ids({ type: 'COMPONENT' }), ['c1']);
  assert.deepEqual(ids({ text: 'wand', reference_unit: 'PCS' }), []);
  assert.deepEqual(ids({}), ['c1', 'p1', 'p2']);

  // Scores: bounds leave out entries without the score; a sort puts them last.
  const scored = [
    catalogEntry({ ...base, product_id: 's1', type: 'PRODUCT', name: 'A', scores: { gwp: { total: 12 }, cpx: { score: 0.4 }, bbsr: { rp: 80, zp: -10 } } }),
    catalogEntry({ ...base, product_id: 's2', type: 'PRODUCT', name: 'B', scores: { gwp: { total: -3 }, cpx: { score: 0.9 } } }),
    catalogEntry({ ...base, product_id: 's3', type: 'PRODUCT', name: 'C' }),
  ];
  const scoredIds = (query: Parameters<typeof searchCatalog>[1]) => searchCatalog(scored, query).map((hit) => hit.entry.product_id);
  assert.deepEqual(scoredIds({ sort: 'gwp' }), ['s2', 's1', 's3']);
  assert.deepEqual(scoredIds({ sort: 'cpx' }), ['s2', 's1', 's3']);
  assert.deepEqual(scoredIds({ sort: 'rp' }), ['s1', 's2', 's3']);
  assert.deepEqual(scoredIds({ max_gwp: 0 }), ['s2']);
  assert.deepEqual(scoredIds({ min_cpx: 0.4, min_zp: -20 }), ['s1']);
  assert.notEqual(scored[0]!.hash, catalogEntry({ ...base, product_id: 's1', type: 'PRODUCT', name: 'A' }).hash);

  const renamed = catalogEntry({ ...base, product_id: 'p2', type: 'PRODUCT', name: 'Stahltür T90', reference_unit: 'PCS' });
  assert.deepEqual(catalogDiff(entries, [wool, renamed]), { write: [renamed], remove: ['c1'] });
  assert.doesNotThrow(() => marshall(wall, { removeUndefinedValues: true }));
});

// ---------------------------------------------------------------- take-back, wanted, scoring

const BERLIN = { lat: 52.52, lon: 13.405 };

test('product classes cover the classes below them, and names match as people write them', () => {
  assert.equal(classFit('AB.03', 'AB.03.04'), 'yes');
  assert.equal(classFit('AB.03.04', 'ab-03-04'), 'yes');
  assert.equal(classFit('AB.03.04', 'AB.03'), 'partial');
  assert.equal(classFit('AB.03', 'AB.030'), 'no');
  assert.equal(classFit('AB.03.04', 'AB.03.05'), 'no');
  assert.ok(sameName('SCHÜCO', 'Schüco International KG'));
  assert.ok(sameName('PVC, PVC-U', 'PVC'));
  assert.ok(!sameName('Leicht gebraucht', 'Stark gebraucht'));
  assert.ok(Math.abs(distanceKm(BERLIN, { lat: 53.551, lon: 9.994 }) - 255) < 10);
});

test('the sample records are searchable by text, class and place', () => {
  assert.equal(new Set([...SAMPLE_TAKEBACK, ...SAMPLE_WANTED].map((record) => record.id)).size, SAMPLE_TAKEBACK.length + SAMPLE_WANTED.length);
  // DynamoDB takes them as they are.
  for (const record of [...SAMPLE_TAKEBACK, ...SAMPLE_WANTED]) marshall(record);

  assert.deepEqual(searchTakeback(SAMPLE_TAKEBACK, { text: 'teppich interface' }).map((hit) => hit.system.id), ['tb-carpet-tiles']);
  // The general floor system lists the parent class and so covers linoleum too.
  assert.deepEqual(searchTakeback(SAMPLE_TAKEBACK, { product_class: 'AB.03.05', material: 'Linoleum' }).map((hit) => hit.system.id).sort(), ['tb-floors-general', 'tb-linoleum']);
  const near = searchTakeback(SAMPLE_TAKEBACK, { product_class: 'AB.02.01', near: BERLIN, max_km: 50 });
  assert.deepEqual(near.map((hit) => [hit.system.id, hit.nearest?.location.city]), [['tb-steel-doors', 'Berlin']]);

  assert.deepEqual(searchWanted(SAMPLE_WANTED, { product_class: 'HU.03.02' }).map((hit) => hit.record.id), ['w-sills']);
  assert.deepEqual(searchWanted(SAMPLE_WANTED, { text: 'doppelboden', status: 'open' }).map((hit) => hit.record.id), ['w-raised-floor']);
  assert.equal(searchWanted(SAMPLE_WANTED, { status: 'open', near: BERLIN })[0]?.record.id, 'w-carpet-office');
});

test('an edit replaces what a person may change and keeps the rest', () => {
  const system = SAMPLE_TAKEBACK.find((entry) => entry.id === 'tb-carpet-tiles')!;
  const { id: _id, attributes: _attributes, search: _search, ...fields } = system;
  const edited = editTakebackSystem(system, { ...fields, name: 'Fliesenkreislauf', description: undefined, accepts: { cost: 'free', materials: undefined } });
  assert.equal(edited.id, system.id);
  assert.deepEqual(edited.attributes, system.attributes);
  assert.deepEqual(edited.accepts, { cost: 'free' });
  assert.equal('description' in edited, false);
  assert.doesNotThrow(() => marshall(edited, { removeUndefinedValues: false }));
  assert.deepEqual(searchTakeback([edited], { text: 'fliesenkreislauf' }).length, 1);
  assert.deepEqual(searchTakeback([edited], { text: 'teppichfliesen-rücknahme' }).length, 0);

  const record = SAMPLE_WANTED.find((entry) => entry.id === 'w-sills')!;
  const { id: _wantedId, attributes: _wantedAttributes, created_at: _created, search: _wantedSearch, ...wantedFields } = record;
  const closed = editWantedRecord(record, { ...wantedFields, status: 'closed', max_price: undefined, dimensions: { width: { min: 100, max: undefined } } });
  assert.equal(closed.created_at, record.created_at);
  assert.deepEqual(closed.dimensions, { width: { min: 100 } });
  assert.doesNotThrow(() => marshall(closed, { removeUndefinedValues: false }));
  assert.deepEqual(searchWanted([closed], { status: 'open' }), []);
});

test('an offer finds the take-back systems and wanted records that fit, with reasons', () => {
  const tiles = { name: 'Teppichfliese 50 x 50 cm', product_class: 'AB.03.04', amount: 640, unit: 'm²' as const, manufacturers: ['Interface, Inc.'], condition: 'Leicht gebraucht', year: 2015, dimensions: { width: 500, length: 500 } };
  const takeback = matchTakeback(tiles, SAMPLE_TAKEBACK, new Date('2026-12-08'));
  assert.deepEqual(takeback.map((match) => match.system.id), ['tb-carpet-tiles', 'tb-floors-general']);
  assert.deepEqual(takeback[0]?.reasons.map((reason) => `${reason.criterion}:${reason.fit}`), ['class:yes', 'manufacturer:yes', 'condition:yes', 'amount:yes', 'distance:unknown']);
  // Another maker's tiles: the own-products system is out, the general one stays.
  assert.deepEqual(matchTakeback({ ...tiles, manufacturers: ['Desso'] }, SAMPLE_TAKEBACK).map((match) => match.system.id), ['tb-floors-general']);
  // With a place, the nearest location is named and judged against the pickup radius.
  const placed = matchTakeback({ ...tiles, location: BERLIN }, SAMPLE_TAKEBACK)[0];
  assert.equal(placed?.nearest?.location.city, 'Leipzig');
  assert.equal(placed?.reasons.at(-1)?.fit, 'yes');

  const wanted = matchWanted(tiles, SAMPLE_WANTED);
  assert.deepEqual(wanted.map((match) => [match.record.id, match.coverage]), [['w-carpet-small', 1], ['w-carpet-office', 0.711]]);
  // 84 m² are below the office's smallest lot; tiles of another size are out as well.
  assert.deepEqual(matchWanted({ ...tiles, amount: 84 }, SAMPLE_WANTED).map((match) => match.record.id), ['w-carpet-small']);
  assert.deepEqual(matchWanted({ ...tiles, dimensions: { width: 600, length: 600 } }, SAMPLE_WANTED).map((match) => match.record.id), ['w-carpet-small']);
  // A requirement the offer contradicts rules a record out: steel doors are not wanted in wood.
  assert.ok(!matchWanted({ name: 'Tür', product_class: 'AB.02.01', amount: 4, unit: 'Stück', material: 'Holz' }, SAMPLE_WANTED).some((match) => match.record.id === 'w-steel-doors'));
  assert.deepEqual(matchTakeback({ ...tiles, amount: 120 }, SAMPLE_TAKEBACK).map((match) => match.system.id), ['tb-floors-general']);
  // Without a product class nothing matches: the class is the join.
  assert.deepEqual([matchTakeback({ name: 'Wand W1' }, SAMPLE_TAKEBACK), matchWanted({ name: 'Wand W1' }, SAMPLE_WANTED)], [[], []]);
  // Closed and reserved records never match.
  assert.deepEqual(matchWanted({ name: 'Fensterbank', product_class: 'HU.03.02', amount: 48.6, unit: 'm', material: 'Aluminium' }, SAMPLE_WANTED), []);
});

test('a draft is scored from vetoes, routes valued in EUR, and the environment potential', () => {
  const draft = (type: 'PRODUCT' | 'INSTANCE', properties: Record<string, unknown>, confidence = 1) =>
    ({ item: { type, name: 'Innentür Holz T30', amount: 24, unit: 'Stück', properties }, sources: [{ confidence }], edited_by_user: false }) as unknown as Parameters<typeof offerOfDraft>[0];
  const offer = offerOfDraft(
    draft('PRODUCT', { produktklasse: 'AB.02.01', breite: { value: 1010, unit: 'mm' }, 'hoehe-laenge': { value: 2.135, unit: 'm' }, 'tiefe-dicke': '42', material: 'mat-1', hersteller: ['JELD-WEN'] }, 0.7),
    [draft('INSTANCE', { gebrauchszustand: 'Leicht gebraucht', einbaujahr: '1998' }), draft('INSTANCE', { gebrauchszustand: 'Leicht gebraucht', schadstoffbelastung: 'not_specified' }), draft('INSTANCE', { gebrauchszustand: 'Beschädigt' })],
    // The material is stored as an id; its name comes from the run's choices.
    { label: (slug, value) => (slug === 'material' && value === 'mat-1' ? 'Holz allgemein' : value) },
  );
  assert.deepEqual(offer.dimensions, { width: 1010, height: 2135, depth: 42, length: 2135 });
  assert.deepEqual([offer.product_class, offer.material, offer.condition, offer.year, offer.manufacturers, offer.confidence], ['AB.02.01', 'Holz allgemein', 'Leicht gebraucht', 1998, ['JELD-WEN'], 0.7]);
  assert.deepEqual(offer.properties?.gebrauchszustand, ['Leicht gebraucht', 'Beschädigt']);

  const entry = (id: string, name: string, unit: string, gwp: number, cpx: number) =>
    catalogEntry({ product_id: id, revision: 1, type: 'PRODUCT', name, reference_unit: unit, is_public: true, modified_at: '2026-12-01T00:00:00Z', scores: { gwp: { unit: 'kg CO₂e', total: gwp * 1.2, a1_a3: gwp }, cpx: { score: cpx } } });
  const catalog = [entry('p-door', 'Innentür Holz Röhrenspan', 'PCS', 60, 0.6), entry('p-door-m2', 'Innentür Holz', 'M2', 30, 0.5), entry('p-wall', 'Holzständerwand', 'M2', 20, 0.7), entry('p-ceiling', 'Decke Stahlbeton oberseitig gedämmt verputzt Innentür', 'PCS', 900, 0.2)];
  const now = new Date('2026-12-08');
  const data = { catalog, takeback: SAMPLE_TAKEBACK, wanted: SAMPLE_WANTED };

  const score = scoreOffer(offer, data, now);
  // The reference in the draft's unit wins, so its GWP can be multiplied with the amount.
  assert.deepEqual([score.reference_product?.product_id, score.reference?.source, score.gwp_avoided, score.reference?.cpx], ['p-door', 'name', 1440, 0.6]);
  // The school wants 12 of the 24 doors at up to 180 €: 2160 € + 72 € CO₂ (0.72 t at 100 €/t). Costs are not counted yet.
  const best = score.routes[0]!;
  assert.deepEqual([best.kind, best.id, best.quantity, best.lot_share, best.revenue, best.net, best.score], ['wanted', 'w-inner-doors', 12, 0.5, 2160, 2232, 1]);
  assert.deepEqual([score.basis, score.total], ['route', 1]);
  // The manufacturer charges 8 € a door (192 €), more than the CO₂ is worth (144 €): that take-back scores 0.
  const takeback = score.routes.find((route) => route.kind === 'takeback')!;
  assert.deepEqual([takeback.id, takeback.quantity, takeback.revenue, takeback.net, takeback.score], ['tb-wood-doors', 24, -192, -48, 0]);
  // Confidence: the extraction (0.7) and the unanswered pollutant question (0.5) limit it.
  assert.deepEqual(
    score.confidence.reasons.map((reason) => reason.code),
    ['veto_unanswered', 'reference', 'extraction', 'open_criteria'],
  );
  assert.deepEqual([score.confidence.value, score.confidence.level], [0.5, 'medium']);

  // Vetoes: a pollutant on any instance excludes the draft; a suspicion marks it to be checked.
  const polluted = scoreOffer({ ...offer, properties: { ...offer.properties, schadstoffbelastung: ['true'] } }, data, now);
  assert.deepEqual([polluted.total, polluted.excluded.map((hit) => hit.property)], [0, ['schadstoffbelastung']]);
  const suspected = scoreOffer({ ...offer, properties: { ...offer.properties, 'offenkundiger-schadstoffverdacht': ['true'], schadstoffbelastung: ['false'] } }, data, now);
  assert.deepEqual([suspected.total, suspected.checks.map((hit) => hit.property), suspected.confidence.reasons.some((reason) => reason.code === 'veto_unanswered')], [1, ['offenkundiger-schadstoffverdacht'], false]);

  // Without a taker the environment potential counts, capped (at 50 % by default).
  const classless = scoreOffer({ ...offer, product_class: undefined }, data, now);
  assert.deepEqual([classless.matches.product_class, classless.routes, classless.basis, classless.total], [undefined, [], 'potential', classless.potential]);
  assert.equal(classless.potential, Number((classless.environment! * 0.5).toFixed(3)));
  assert.ok(classless.confidence.reasons.some((reason) => reason.code === 'no_class'));
  // Without a reference only routes count; with nothing at all there is no score.
  const bare = scoreOffer(offer, { catalog: [], takeback: [], wanted: SAMPLE_WANTED }, now);
  assert.deepEqual([bare.environment, bare.basis, bare.routes[0]?.co2_value], [undefined, 'route', 0]);
  assert.equal(scoreOffer(offer, { catalog: [], takeback: [], wanted: [] }, now).total, undefined);

  // Other settings: the inputs alone give the same score as scoring with the data.
  const inputs = scoreInputsOf(offer, matchOffer(offer, data, DEFAULT_SCORING_SETTINGS.matching, now));
  const variants = [
    DEFAULT_SCORING_SETTINGS,
    normalizeScoringSettings({ routes: { co2_price_eur_t: 0, full_value_eur: 100_000, potential_cap: 1 }, environment: { full_gwp_kg: 500, cpx_weight: 0 }, matching: { criteria: { class: 0, condition: 9 } } }),
    normalizeScoringSettings({ matching: { min_reference_match: 0.7 }, vetoes: [] }),
    normalizeScoringSettings({ routes: { co2_price_eur_t: 250, potential_cap: 0 } }),
  ];
  for (const settings of variants) {
    const { matches: _matches, reference_product: _product, takeback: _takeback, wanted: _wanted, ...full } = scoreOffer(offer, { ...data, settings }, now);
    assert.deepEqual(scoreFromInputs(inputs, settings), full);
  }
  // A higher CO₂ price raises a route's value: at 250 €/t the take-back pays off.
  assert.equal(scoreFromInputs(inputs, variants[3]).routes.find((route) => route.kind === 'takeback')?.net, 168);
  const pricier = scoreFromInputs(inputs, normalizeScoringSettings({ routes: { co2_price_eur_t: 250 } }));
  assert.equal(pricier.routes.find((route) => route.id === 'w-inner-doors')?.co2_value, 180);

  // Stored settings are completed and moved to the nearest step (the GWP and EUR on a log scale); settings no longer used are dropped.
  assert.equal(normalizeScoringSettings({ matching: { min_reference_match: -1 } }).matching.min_reference_match, 0.3);
  // Settings stored before matching had its own group keep their threshold and criteria.
  assert.deepEqual(normalizeScoringSettings({ environment: { min_reference_match: 0.7 }, criteria: { class: 1 } }).matching, { min_reference_match: 0.7, criteria: { ...DEFAULT_SCORING_SETTINGS.matching.criteria, class: 1 } });
  assert.deepEqual(
    [
      normalizeScoringSettings({ environment: { full_gwp_kg: 500 } }).environment.full_gwp_kg,
      normalizeScoringSettings({ environment: { full_gwp_kg: 40_000 } }).environment.full_gwp_kg,
      normalizeScoringSettings({ matching: { criteria: { class: 1.4 } } }).matching.criteria.class,
      normalizeScoringSettings({ routes: { co2_price_eur_t: 80, full_value_eur: 4000, transport_per_lot_eur: 150 } }).routes,
    ],
    [1_000, 100_000, 1, { ...DEFAULT_SCORING_SETTINGS.routes, co2_price_eur_t: 100, full_value_eur: 10_000 }],
  );
  // Settings stored before vetoes keep the default rules; broken rules are dropped.
  assert.deepEqual(normalizeScoringSettings({ parts: { wanted: 2 } }).vetoes, DEFAULT_SCORING_SETTINGS.vetoes);
  assert.deepEqual(normalizeScoringSettings({ vetoes: [{ property: 'asbest', value: 'true', effect: 'exclude' }, { property: '', value: 'x', effect: 'check' }, { property: 'a', value: 'b', effect: 'maybe' }] }).vetoes, [{ property: 'asbest', value: 'true', effect: 'exclude' }]);
  assert.deepEqual(normalizeScoringSettings(undefined), DEFAULT_SCORING_SETTINGS);
  // A rule names a slug, or a word in one: the property that is just that word first, else the shortest, whatever the order.
  assert.deepEqual([vetoProperty({ property: 'schadstoffverdacht' }, ['name', 'offenkundiger-schadstoffverdacht']), vetoProperty({ property: 'asbest' }, ['name'])], ['offenkundiger-schadstoffverdacht', undefined]);
  for (const slugs of [['schadstoffbelastung-art', 'schadstoffbelastung'], ['schadstoffbelastung', 'schadstoffbelastung-art']]) {
    assert.equal(vetoProperty({ property: 'schadstoffbelastung' }, slugs), 'schadstoffbelastung');
  }
  assert.equal(vetoProperty({ property: 'schadstoff' }, ['schadstoffbelastung-vorhanden', 'schadstoffbelastung']), 'schadstoffbelastung');
  // A rule is unanswered only where the audit has its property: an audit without it says nothing.
  const rules = DEFAULT_SCORING_SETTINGS.vetoes;
  assert.deepEqual(vetoesOf({}, rules, ['name']).unanswered, []);
  assert.deepEqual(vetoesOf({}, rules, ['name', 'schadstoffbelastung']).unanswered.map((rule) => rule.property), ['schadstoffbelastung']);

  // A word found only inside a longer one is no reference: a wall is not a wall-hung boiler.
  const boiler = entry('p-boiler', 'Öl-Brennwertgerät < 20 kW (Wandgerät)', 'PCS', 400, 0);
  const wall = entry('p-wall-brick', 'Wand Mauerwerk', 'PCS', 120, 0.3);
  assert.equal(findReferenceByName({ name: 'Wand W1', unit: 'Stück' }, [boiler]), undefined);
  assert.equal(findReferenceByName({ name: 'Wand W1', unit: 'Stück' }, [boiler, wall])?.entry.product_id, 'p-wall-brick');
  // Half credit for a fragment: one whole word and one fragment out of two words each.
  assert.equal(nameMatch({ name: 'Innentür Holz' }, entry('p-frame', 'Innentür Holzrahmen', 'PCS', 1, 0)), 0.75);
  // The threshold comes before the unit: a weak name in the draft's unit does not hide a good one in another.
  const weakSameUnit = entry('p-weak', 'Innentür Holz Stahlzarge Brandschutz T30 zweiflügelig', 'PCS', 1, 0);
  const goodOtherUnit = entry('p-good', 'Innentür Holz', 'M2', 1, 0);
  assert.equal(findReferenceByName({ name: 'Innentür Holz', unit: 'Stück' }, [weakSameUnit, goodOtherUnit], 0.7)?.entry.product_id, 'p-good');
  assert.equal(findReferenceByName({ name: 'Innentür Holz', unit: 'Stück' }, [weakSameUnit, goodOtherUnit], 0.3)?.entry.product_id, 'p-weak');

  // Class first: a product of the draft's class (or one above it) is the reference whatever its name, before any found by name.
  const partition = catalogEntry({ ...entry('p-partition', 'Glastrennwandsystem Aluminium', 'M2', 50, 0.8), product_class: { id: 'c-1', code: 'AB.01' } });
  const byClass = findReferenceByClass({ name: 'Wand W1', product_class: 'AB.01.02', unit: 'm²' }, [wall, partition]);
  assert.deepEqual([byClass?.entry.product_id, byClass?.source, byClass?.same_unit], ['p-partition', 'class', true]);
  assert.equal(findReferenceByClass({ name: 'Wand W1', product_class: 'TW.02.01' }, [wall, partition]), undefined);
  const classMatches = matchOffer({ name: 'Wand W1', product_class: 'AB.01.02', unit: 'm²' }, { catalog: [wall, partition], takeback: [], wanted: [] });
  assert.deepEqual([classMatches.reference?.entry.product_id, classMatches.by_threshold], ['p-partition', []]);
  const classInputs = scoreInputsOf({ name: 'Wand W1', product_class: 'AB.01.02', unit: 'm²', amount: 10 }, classMatches);
  // Found by class, the reference is the same at every threshold and does not lower the confidence.
  for (const min of [0.3, 0.7]) assert.equal(scoreFromInputs(classInputs, normalizeScoringSettings({ matching: { min_reference_match: min } })).gwp_avoided, 500);
  assert.ok(!scoreFromInputs(classInputs).confidence.reasons.some((reason) => reason.code === 'reference'));

  // A person's choice: the chosen product is the reference whatever its name.
  const chosen = scoreOffer({ name: 'Wand W1', amount: 2, unit: 'Stück' }, { catalog: [boiler, wall], takeback: [], wanted: [] }, now, { reference_id: 'p-boiler' });
  assert.deepEqual([chosen.reference_product?.product_id, chosen.reference?.source, chosen.reference?.match, chosen.gwp_avoided], ['p-boiler', 'chosen', 1, 800]);
  const gone = scoreOffer({ name: 'Wand W1' }, { catalog: [boiler], takeback: [], wanted: [] }, now, { reference_id: 'p-gone' });
  assert.deepEqual([gone.reference, gone.matches.chosen_missing], [undefined, true]);
  const strict = normalizeScoringSettings({ matching: { min_reference_match: 0.7 } });
  const chosenOffer = { name: 'Wand W1', amount: 2, unit: 'Stück' as const };
  const chosenInputs = scoreInputsOf(chosenOffer, matchOffer(chosenOffer, { catalog: [boiler, wall], takeback: [], wanted: [] }, DEFAULT_SCORING_SETTINGS.matching, now, { reference_id: 'p-boiler' }));
  assert.equal(scoreFromInputs(chosenInputs, strict).environment, scoreOffer(chosenOffer, { catalog: [boiler, wall], takeback: [], wanted: [], settings: strict }, now, { reference_id: 'p-boiler' }).environment);
  // The product class is the draft's own property.
  const classed = offerOfDraft(draft('PRODUCT', { produktklasse: 'AB.02.01' }), []);
  assert.equal(classed.product_class, 'AB.02.01');
  assert.equal(scoreOffer({ ...classed, unit: 'Stück' }, { catalog: [], takeback: SAMPLE_TAKEBACK, wanted: SAMPLE_WANTED }, now).matches.product_class, 'AB.02.01');
  // A system partition wall (the re-analysed offer's class) finds the partition-wall dealer and the office refit.
  const wallMatches = matchOffer({ name: 'Wand W1', product_class: 'AB.01.02', amount: 1, unit: 'Stück' }, { catalog: [], takeback: SAMPLE_TAKEBACK, wanted: SAMPLE_WANTED }, DEFAULT_SCORING_SETTINGS.matching, now);
  assert.deepEqual([wallMatches.takeback.map((match) => match.system.id), wallMatches.wanted.map((match) => match.record.id)], [['tb-partition-walls'], ['w-system-walls']]);
});
