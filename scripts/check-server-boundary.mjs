// Keeps the Concore API key and server code out of the browser bundle.
//
//  1. Every module in src/server/ starts with `import 'server-only'`, except server
//     functions in src/server/actions/, which start with `'use server'`, and the Drizzle
//     schema (src/server/db/schema.ts), which drizzle-kit loads outside Next.js.
//  2. A 'use client' file may import from src/server/ only types (`import type`) and
//     server functions (src/server/actions/*).
//
// `server-only` already breaks the build when a client bundle pulls in server code; this
// check says where and why, and also catches a missing directive before it matters.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const SKIP = [join(SRC, 'bamboo'), join(SRC, 'server', 'concore', 'generated')];
// drizzle-kit loads the table definitions outside Next.js, where `server-only` throws. The file
// holds no secrets and no connection; rule 2 still keeps client components from importing it.
const NO_SERVER_ONLY = ['src/server/db/schema.ts'];

const problems = [];
for (const file of walk(SRC)) {
  if (!/\.(ts|tsx)$/.test(file) || SKIP.some((dir) => file.startsWith(dir))) continue;
  const rel = relative(ROOT, file).split(sep).join('/');
  const code = readFileSync(file, 'utf8');
  const firstStatement = code.replace(/^(\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, '');

  if (rel.startsWith('src/server/actions/')) {
    if (!/^['"]use server['"]/.test(firstStatement)) problems.push(`${rel}: server functions must start with 'use server'`);
  } else if (NO_SERVER_ONLY.includes(rel)) {
    if (/^import ['"]server-only['"]/m.test(code)) problems.push(`${rel}: must not import 'server-only' (drizzle-kit loads it)`);
  } else if (rel.startsWith('src/server/')) {
    if (!/^import ['"]server-only['"]/.test(firstStatement)) problems.push(`${rel}: must start with import 'server-only'`);
  }

  if (/^['"]use client['"]/.test(firstStatement)) {
    for (const match of code.matchAll(/^import\s+(type\s+)?[^'"]*?from\s+['"](@\/server\/[^'"]+)['"]/gm)) {
      const [, typeOnly, path] = match;
      if (typeOnly || path.startsWith('@/server/actions/')) continue;
      problems.push(`${rel}: client component imports ${path} (use \`import type\`, or call a server function)`);
    }
  }
}

if (problems.length > 0) {
  console.error(`[check:boundary] ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('[check:boundary] ok');

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}
