import 'server-only';
import { cache } from 'react';
import { getAuth0 } from '@/server/auth/auth0';
import { selectedOrganisationId } from '@/server/auth/session';
import { getMyOrganisations, readConcoreConfig, unwrap } from '@/server/concore';

/**
 * The signed-in user and the organisations they can act for. `null` in API-key mode or
 * without a session. Cached per request, so the layout and pages can both ask.
 */
export type Account = {
  user: { id: string; name: string; email: string; pictureUrl: string | undefined };
  organisations: { id: string; name: string }[];
  /** The organisation Concore calls use (`X-Organisation`). */
  activeOrganisationId: string | undefined;
};

export const getAccount = cache(async (): Promise<Account | null> => {
  const auth0 = getAuth0();
  if (!auth0) return null;
  const session = await auth0.getSession();
  if (!session) return null;

  const fallbackUser = {
    id: session.user.sub,
    name: session.user.name ?? session.user.email ?? session.user.sub,
    email: session.user.email ?? '',
    pictureUrl: session.user.picture ?? undefined,
  };

  let mine;
  try {
    mine = await unwrap('getMyOrganisations', getMyOrganisations());
  } catch {
    // Concore unreachable or the token refused: still show who is signed in.
    return { user: fallbackUser, organisations: [], activeOrganisationId: undefined };
  }

  const organisations = mine.organisations
    .filter((organisation) => organisation.is_active)
    .map((organisation) => ({ id: organisation.id, name: organisation.name }));
  // Same precedence as concoreFetch: the user's pick, else CONCORE_ORGANISATION_ID. With neither,
  // no X-Organisation is sent and Concore uses the user's own active organisation.
  const config = readConcoreConfig();
  const candidates = [await selectedOrganisationId(), config.ok ? config.config.organisationId : undefined];
  const active = candidates.find((id) => id && organisations.some((o) => o.id === id));
  const name = [mine.user.first_name, mine.user.last_name].filter(Boolean).join(' ');
  return {
    user: {
      id: mine.user.id,
      name: name || fallbackUser.name,
      email: mine.user.email || fallbackUser.email,
      pictureUrl: mine.user.avatar_url ?? fallbackUser.pictureUrl,
    },
    organisations,
    activeOrganisationId: active,
  };
});
