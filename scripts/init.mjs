// First-run setup for a new prototype: `npm run init`.
//
// Asks for the project name, the Concore environment and credentials, and which API tags the
// prototype needs; writes .env.local and concore.config.json, renames the package, and
// regenerates the SDK. Secrets go only into .env.local (git-ignored) and are never printed.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';

const ROOT = resolve(import.meta.dirname, '..');
const ENV_FILE = resolve(ROOT, '.env.local');
const ENVIRONMENTS = {
  staging: 'https://concore.staging.concular.com',
  production: 'https://concore.prod.concular.com',
  local: 'http://localhost:8000',
};

const rl = createInterface({ input, output });
const ask = async (question, fallback = '') => {
  const answer = (await rl.question(fallback ? `${question} [${fallback}]: ` : `${question}: `)).trim();
  return answer || fallback;
};
const confirm = async (question, fallback = true) => {
  const answer = (await ask(`${question} (${fallback ? 'Y/n' : 'y/N'})`)).toLowerCase();
  return answer ? answer.startsWith('y') : fallback;
};

try {
  console.log('\nSet up this prototype. Press Enter to keep the value in [brackets].\n');

  const pkgPath = resolve(ROOT, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const name = await ask('Project name (lowercase, dashes)', pkg.name);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`"${name}" is not a valid package name.`);

  const writeEnv = !existsSync(ENV_FILE) || (await confirm('.env.local exists. Overwrite it?', false));
  let baseUrl;
  if (writeEnv) {
    const env = await ask(`Concore environment (${Object.keys(ENVIRONMENTS).join(' / ')} / a URL)`, 'staging');
    baseUrl = ENVIRONMENTS[env] ?? env.replace(/\/+$/, '');
    if (!/^https?:\/\//.test(baseUrl)) throw new Error(`"${env}" is neither a known environment nor a URL.`);
    if (env === 'production') console.log('  Note: production data. Prefer staging while prototyping.');

    const apiKey = await ask('Organisation-bound V2 API key (leave empty to fill in later)');
    const organisationId = await ask('Organisation id (leave empty to fill in later)');
    const shop = await ask('Shop code for X-Shop (optional)');

    writeFileSync(
      ENV_FILE,
      [
        '# Written by `npm run init`. Server-only settings; see .env.example for what each one does.',
        `CONCORE_API_BASE_URL=${baseUrl}`,
        `CONCORE_API_KEY=${apiKey}`,
        `CONCORE_ORGANISATION_ID=${organisationId}`,
        shop ? `CONCORE_SHOP=${shop}` : '# CONCORE_SHOP=',
        '',
      ].join('\n'),
    );
    console.log(`  Wrote .env.local${apiKey && organisationId ? '' : ' (fill in the empty values before npm run dev)'}.`);
  }

  const configPath = resolve(ROOT, 'concore.config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const tags = (await ask('API tags to generate the SDK for, comma-separated', config.tags.join(', ')))
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
  writeFileSync(configPath, `${JSON.stringify({ ...config, tags }, null, 2)}\n`);

  pkg.name = name;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  if (await confirm('Fetch the API spec and regenerate the SDK now?')) {
    execSync('npm run api:update', { cwd: ROOT, stdio: 'inherit' });
  }

  console.log('\nDone. Next: npm run dev → http://localhost:3000\n');
} catch (error) {
  console.error(`\n[init] ${error.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
