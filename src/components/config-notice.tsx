import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { AlertBox } from '@bamboo/components';
import { auth0ConfigProblems } from '@/server/auth/config';
import { concoreConfigProblems } from '@/server/concore';

/**
 * Shown at the top of every page while the Concore (or, with CONCORE_AUTH=auth0, the Auth0)
 * env variables are missing or invalid.
 * Names variables only, never values. Renders nothing once the prototype is configured.
 */
export async function ConfigNotice() {
  // Read the env at request time, not at build time: otherwise a build without secrets
  // would bake the warning into static pages.
  await connection();
  const problems = [...concoreConfigProblems(), ...auth0ConfigProblems()];
  if (problems.length === 0) return null;
  const t = await getTranslations('config');
  return (
    <div className="p-inset">
      <AlertBox
        type="warning"
        headline={t('headline')}
        description={t('description', { problems: problems.join('. ') })}
      />
    </div>
  );
}
