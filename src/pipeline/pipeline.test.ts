/**
 * The pipeline core without AWS or Concore: a file goes through the reference extractor, the
 * result must satisfy the extract contract, and the drafts built from it must satisfy the draft
 * schema. Run with `npm run test:pipeline`.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { type ExtractJob, validateDraft, validateExtractJob, validateExtractResult } from './contracts';
import { type AuditPropertySet, answerableProperties, applyPropertyEdits, buildDrafts, commitBlockers, editableProperties, withReview } from './drafts';
import { runReferenceExtractor } from './extract';
import { parseResultKey, resultKey } from './ingest';
import { mapUnit } from './units';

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

test('the manual prompt carries the rules that keep the inventory clean', () => {
  for (const language of ['de', 'en'] as const) {
    const prompt = buildManualPrompt({ language, auditName: 'A', properties: [], jobs: [{ jobId: 'r.d', name: 'x.pdf', mediaType: 'application/pdf', url: 'https://f/x' }] });
    for (const part of ['include: false', 'type_key', 'extensions', 'matflow', 'related_refno', 'handwritten', 'partial', 'fabrikat']) assert.ok(prompt.includes(part), `${language}: ${part}`);
  }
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
