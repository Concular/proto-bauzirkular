// Fetch the Concular API V2 (Concore) OpenAPI document and prune it to the tags listed in
// `concore.config.json`, plus every component those operations reference (transitively).
// The result is written to `openapi/concore.json` and committed, so codegen is offline and
// spec changes show up as reviewable diffs.
//
// Source, in order of precedence:
//   OPENAPI_SPEC_SOURCE   a URL or a local file path
//   CONCORE_API_BASE_URL  → `${CONCORE_API_BASE_URL}/api/v2/openapi.json` (public, no auth needed)
//
// Run through `npm run api:fetch` (loads .env.local) or `npm run api:update` (fetch + generate).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUTPUT = resolve(ROOT, 'openapi/concore.json');
// Words that start an operation name in Concore's route functions (see shortenOperationIds).
const VERBS = new Set(
  ('list get create new edit update patch put post delete remove add replace set submit accept reject cancel ' +
    'archive unarchive restore release publish unpublish assign unassign retract allocate progress hand take ' +
    'bulk trigger upload check connect disconnect revoke propose apply autocreate moderate upsert freeze ' +
    'preview subscribe share query').split(' '),
);
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

const config = JSON.parse(readFileSync(resolve(ROOT, 'concore.config.json'), 'utf8'));
const tags = new Set(config.tags ?? []);
if (tags.size === 0) fail('concore.config.json has no "tags". Add at least one, e.g. ["Marketplace"].');

const baseUrl = process.env.CONCORE_API_BASE_URL?.trim().replace(/\/+$/, '');
const source = process.env.OPENAPI_SPEC_SOURCE ?? (baseUrl ? `${baseUrl}/api/v2/openapi.json` : '');
if (!source) {
  fail('Set CONCORE_API_BASE_URL in .env.local (or OPENAPI_SPEC_SOURCE to a URL or file). There is no default host.');
}

const spec = await loadSpec(source);

// 1. Keep only operations carrying one of the configured tags.
const paths = {};
let operationCount = 0;
for (const [path, item] of Object.entries(spec.paths ?? {})) {
  const kept = {};
  for (const [key, value] of Object.entries(item)) {
    if (!HTTP_METHODS.includes(key)) continue;
    if ((value.tags ?? []).some((tag) => tags.has(tag))) {
      kept[key] = value;
      operationCount += 1;
    }
  }
  if (Object.keys(kept).length > 0) {
    // Path-level fields (parameters, summary…) only matter when an operation survives.
    for (const [key, value] of Object.entries(item)) if (!HTTP_METHODS.includes(key)) kept[key] = value;
    paths[path] = kept;
  }
}

const availableTags = new Set(
  Object.values(spec.paths ?? {}).flatMap((item) =>
    Object.entries(item).flatMap(([key, op]) => (HTTP_METHODS.includes(key) ? (op.tags ?? []) : [])),
  ),
);
const unknown = [...tags].filter((tag) => !availableTags.has(tag));
if (unknown.length > 0) {
  fail(`Unknown tag(s) in concore.config.json: ${unknown.join(', ')}.\nAvailable tags: ${[...availableTags].sort().join(', ')}`);
}

// 2. Shorten operation ids. Concore's ids are the Django route function's full module path
//    (`api_unified_v2_modules_marketplace_routers_platform_products_list_platform_products`),
//    which hey-api would turn into unusable SDK names. Each id becomes the SHORTEST trailing
//    run of words (at least two) that no other kept operation's id also ends with:
//    `…_list_platform_products` → `list_platform_products` → SDK `listPlatformProducts`.
//    Adding tags can lengthen a name when it becomes ambiguous; the generated SDK shows it.
shortenOperationIds(paths);

// 3. Collect every `#/components/<section>/<name>` reachable from the kept operations.
const components = spec.components ?? {};
const keptComponents = {};
const queue = [paths];
const seen = new Set();
while (queue.length > 0) {
  const node = queue.pop();
  if (Array.isArray(node)) {
    queue.push(...node);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string' && value.startsWith('#/components/')) {
        if (seen.has(value)) continue;
        seen.add(value);
        const [, , section, name] = value.split('/');
        const target = components[section]?.[name];
        if (!target) continue;
        (keptComponents[section] ??= {})[name] = target;
        queue.push(target);
      } else {
        queue.push(value);
      }
    }
  }
}
// Security schemes are referenced by name, not by $ref: keep them all.
if (components.securitySchemes) keptComponents.securitySchemes = components.securitySchemes;

const pruned = {
  ...spec,
  paths,
  components: keptComponents,
  tags: (spec.tags ?? []).filter((tag) => tags.has(tag.name)),
};

writeFileSync(OUTPUT, `${JSON.stringify(pruned, null, 2)}\n`);
const schemaCount = Object.keys(keptComponents.schemas ?? {}).length;
console.log(
  `[api:fetch] ${source}\n[api:fetch] tags ${[...tags].join(', ')} → ${operationCount} operations, ${schemaCount} schemas → openapi/concore.json`,
);

function shortenOperationIds(keptPaths) {
  const operations = Object.values(keptPaths).flatMap((item) =>
    Object.entries(item)
      .filter(([key, op]) => HTTP_METHODS.includes(key) && typeof op.operationId === 'string')
      .map(([, op]) => op),
  );
  const PREFIX = /^api_unified_v\d+_modules_([a-z0-9]+?)_routers_/;
  const modules = operations.map((op) => op.operationId.match(PREFIX)?.[1] ?? null);
  const words = operations.map((op) => op.operationId.replace(PREFIX, '').split('_'));
  const endsWith = (list, suffix) =>
    list.length >= suffix.length && suffix.every((word, i) => list[list.length - suffix.length + i] === word);

  operations.forEach((op, index) => {
    const own = words[index];
    let length = Math.min(2, own.length);
    while (length < own.length) {
      const suffix = own.slice(-length);
      const clash = words.some((other, j) => j !== index && endsWith(other, suffix));
      if (!clash) break;
      length += 1;
    }
    // Two modules with the same route function (`building/routers/crud.py: crud_get` and
    // `organisation/routers/crud.py: crud_get`) are identical once the module prefix is gone.
    // Put the module back in front: `building_crud_get` → SDK `buildingCrudGet`.
    const identical = words.some((other, j) => j !== index && other.length === own.length && endsWith(other, own));
    if (identical && modules[index]) {
      const named = [modules[index], ...own].filter((word, i, all) => word !== all[i - 1]);
      op.operationId = named.join('_');
      return;
    }
    // Prefer a name that starts with its verb (`take_on_purchase_requests` → `bulk_take_on…`
    // stays readable, `on_purchase_requests` does not). Longer suffixes stay unique.
    const verbAt = own.findLastIndex((word, i) => i <= own.length - length && VERBS.has(word));
    if (verbAt !== -1) length = own.length - verbAt;
    op.operationId = own.slice(-length).join('_');
  });

  const names = operations.map((op) => op.operationId);
  const duplicates = names.filter((name, i) => names.indexOf(name) !== i);
  if (duplicates.length > 0) fail(`Duplicate operation ids after shortening: ${[...new Set(duplicates)].join(', ')}`);
}

async function loadSpec(from) {
  if (/^https?:\/\//.test(from)) {
    const res = await fetch(from, { headers: { Accept: 'application/json' } });
    if (!res.ok) fail(`Could not fetch the OpenAPI document from ${from} (HTTP ${res.status}).`);
    return res.json();
  }
  return JSON.parse(readFileSync(resolve(ROOT, from), 'utf8'));
}

function fail(message) {
  console.error(`[api:fetch] ${message}`);
  process.exit(1);
}
