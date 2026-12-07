// Vendor Bamboo UI (Concular's design system, github.com/Concular/bamboo-ui) into src/bamboo/.
//
// Bamboo is a private reference repo without a build or package, so prototypes get a copy:
// components, icons, types, generated tokens, every *.guidelines.yaml and Bamboo's AI rules
// (CLAUDE.md → src/bamboo/GUIDELINES.md). Storybook stories and build scripts stay behind.
// src/bamboo/ is replaced as a whole on every run: never edit it by hand, change Bamboo instead.
//
// Source, in order of precedence:
//   BAMBOO_UI_PATH  a local checkout (default: ../bamboo-ui next to this repo)
//   BAMBOO_UI_REF   a git ref (branch, tag or SHA) to clone from git@github.com:Concular/bamboo-ui.git
//
//   npm run bamboo:sync
//   BAMBOO_UI_REF=main npm run bamboo:sync
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const TARGET = join(ROOT, 'src', 'bamboo');
const REPO = 'git@github.com:Concular/bamboo-ui.git';

// Files that need React's client runtime get `'use client'`, so Server Components can render
// the rest. Plain presentational components stay server-compatible.
const CLIENT_ONLY =
  /\buse(State|Effect|LayoutEffect|Ref|Memo|Callback|Id|Context|Reducer|Transition|SyncExternalStore|ImperativeHandle|DeferredValue|Optimistic|ActionState)\b|createContext|from '@headlessui\/react'|from '@floating-ui\/react'|from '@tanstack\/react-(table|virtual)'/;

let source;
let cleanup = () => {};
if (process.env.BAMBOO_UI_REF) {
  const dir = mkdtempSync(join(tmpdir(), 'bamboo-ui-'));
  cleanup = () => rmSync(dir, { recursive: true, force: true });
  console.log(`[bamboo:sync] cloning ${REPO} @ ${process.env.BAMBOO_UI_REF}`);
  execFileSync('git', ['clone', '--quiet', '--filter=blob:none', '--no-checkout', REPO, dir], { stdio: 'inherit' });
  execFileSync('git', ['-C', dir, 'checkout', '--quiet', process.env.BAMBOO_UI_REF], { stdio: 'inherit' });
  source = dir;
} else {
  source = resolve(ROOT, process.env.BAMBOO_UI_PATH ?? '../bamboo-ui');
}

try {
  if (!existsSync(join(source, 'src', 'components', 'index.ts'))) {
    throw new Error(
      `No Bamboo UI checkout at ${source}. Clone ${REPO} next to this repo, or set BAMBOO_UI_PATH / BAMBOO_UI_REF.`,
    );
  }
  const tokens = join(source, 'src', 'styles', 'tokens.css');
  if (!existsSync(tokens)) {
    throw new Error(`${tokens} is missing. Run \`yarn tokens\` in the Bamboo checkout first.`);
  }

  rmSync(TARGET, { recursive: true, force: true });

  const keep = (file) => {
    const rel = relative(join(source, 'src'), file).split(sep).join('/');
    if (statSync(file).isDirectory()) return !rel.startsWith('icons/svg');
    if (/\.stories\.tsx?$/.test(rel) || rel.endsWith('.mdx')) return false;
    if (rel.startsWith('foundations/')) return rel.endsWith('.guidelines.yaml');
    return true;
  };
  for (const dir of ['components', 'icons', 'types', 'styles', 'foundations']) {
    const from = join(source, 'src', dir);
    if (existsSync(from)) cpSync(from, join(TARGET, dir), { recursive: true, filter: keep });
  }
  cpSync(join(source, 'CLAUDE.md'), join(TARGET, 'GUIDELINES.md'));

  let clientFiles = 0;
  for (const file of walk(TARGET)) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = readFileSync(file, 'utf8');
    if (CLIENT_ONLY.test(code) && !/^['"]use client['"]/.test(code)) {
      writeFileSync(file, `'use client'\n\n${code}`);
      clientFiles += 1;
    }
  }

  const version = gitRevision(source);
  writeFileSync(
    join(TARGET, 'README.md'),
    [
      '# Bamboo UI (vendored)',
      '',
      'Copied from [Concular/bamboo-ui](https://github.com/Concular/bamboo-ui) by `npm run bamboo:sync`.',
      '**Do not edit files in this folder**: the next sync replaces them. Change Bamboo, then sync.',
      '',
      `- Bamboo commit: \`${version}\``,
      `- Synced: ${new Date().toISOString().slice(0, 10)}`,
      '- Usage rules for screens: [GUIDELINES.md](./GUIDELINES.md) and each component\'s `*.guidelines.yaml`',
      '',
    ].join('\n'),
  );

  const components = readdirSync(join(TARGET, 'components')).filter((name) =>
    statSync(join(TARGET, 'components', name)).isDirectory(),
  );
  console.log(
    `[bamboo:sync] ${components.length} components from ${version} → src/bamboo (${clientFiles} files marked 'use client')`,
  );
} catch (error) {
  console.error(`[bamboo:sync] ${error.message}`);
  process.exitCode = 1;
} finally {
  cleanup();
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

function gitRevision(dir) {
  try {
    const run = (...args) =>
      execFileSync('git', ['-c', `safe.directory=${dir.split(sep).join('/')}`, '-C', dir, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    const sha = run('rev-parse', '--short', 'HEAD');
    const dirty = run('status', '--porcelain') ? ' (with uncommitted changes)' : '';
    return `${sha}${dirty}`;
  } catch {
    return 'unknown (not a git checkout)';
  }
}
