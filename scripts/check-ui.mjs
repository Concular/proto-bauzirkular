// Keeps prototype UI on Bamboo: tokens only, Bamboo components and icons only.
// Mirrors the rules in src/bamboo/GUIDELINES.md that a regex can check. Vendored and
// generated code is skipped. A line can opt out with `// check-ui-ignore` and a reason.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const SKIP = [join(SRC, 'bamboo'), join(SRC, 'server', 'concore', 'generated')];

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white';
const RULES = [
  { pattern: /#[0-9a-fA-F]{3,8}\b/, message: 'raw hex color (use a token class, e.g. text-fg-subtle)' },
  { pattern: /\b(rgb|rgba|hsl|hsla|oklch)\(/, message: 'raw color function (use a token class)' },
  {
    pattern: new RegExp(`\\b(bg|text|border|ring|outline|fill|stroke|from|to|via|divide|shadow)-(${PALETTE})(-\\d{2,3})?\\b`),
    message: 'Tailwind default color (Bamboo removes them; use a token class)',
  },
  { pattern: /\b[a-z-]+-\[[^\]]+\]/, message: 'arbitrary Tailwind value in brackets (use a spacing/size token)' },
  {
    pattern: /from ['"](lucide-react|react-icons[^'"]*|@heroicons\/[^'"]+|@tabler\/icons-react)['"]/,
    message: 'icon import outside Bamboo (use @bamboo/icons)',
  },
  {
    pattern: /from ['"](@radix-ui\/[^'"]+|@headlessui\/react|@mui\/[^'"]+|antd|@chakra-ui\/[^'"]+)['"]/,
    message: 'UI library outside Bamboo (use @bamboo/components)',
  },
];

const problems = [];
for (const file of walk(SRC)) {
  if (!/\.(tsx|ts|css)$/.test(file) || SKIP.some((dir) => file.startsWith(dir))) continue;
  const rel = relative(ROOT, file).split(sep).join('/');
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (line.includes('check-ui-ignore')) return;
      for (const rule of RULES) {
        if (rule.pattern.test(line)) problems.push(`${rel}:${index + 1}  ${rule.message}\n      ${line.trim()}`);
      }
    });
}

if (problems.length > 0) {
  console.error(`[check:ui] ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('[check:ui] ok');

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}
