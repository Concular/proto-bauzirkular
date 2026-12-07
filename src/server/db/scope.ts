import 'server-only';
import { readConcoreConfig } from '@/server/concore';
import { getAccount } from '@/server/queries/account';

/**
 * Who a row belongs to. Every table has a `scope` column and every query filters on it, so one
 * organisation never sees another's data.
 *
 * - Signed in (auth0): the organisation picked in the header, else the user's own id.
 * - API key: the organisation of CONCORE_ORGANISATION_ID.
 * - Neither (Concore not configured yet): one shared local scope, so the example still works.
 */
export type DataScope = { scope: string; authorName: string | undefined };

export async function currentScope(): Promise<DataScope> {
  const account = await getAccount();
  if (account) {
    return {
      scope: account.activeOrganisationId ? `org:${account.activeOrganisationId}` : `user:${account.user.id}`,
      authorName: account.user.name,
    };
  }
  const config = readConcoreConfig();
  const organisationId = config.ok ? config.config.organisationId : undefined;
  return { scope: organisationId ? `org:${organisationId}` : 'local', authorName: undefined };
}
