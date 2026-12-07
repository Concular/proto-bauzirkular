import { NextResponse, type NextRequest } from 'next/server';
import { getAuth0 } from '@/server/auth/auth0';

/**
 * Next.js middleware: runs before every request.
 *
 * With `CONCORE_AUTH=auth0`:
 * - mounts Auth0's routes (`/auth/login`, `/auth/logout`, `/auth/callback`) and rolls the session;
 * - sends visitors without a session to the login, returning them to the page they asked for
 *   (an optimistic check; the real one is that Concore refuses calls without a valid token);
 * - refreshes an expiring token here, where the refreshed session can be saved, so Server
 *   Components always find a valid one.
 * With the API key it does nothing.
 */
export async function middleware(request: NextRequest) {
  const auth0 = getAuth0();
  if (!auth0) return NextResponse.next();

  const response = await auth0.middleware(request);
  if (request.nextUrl.pathname.startsWith('/auth/')) return response;

  const session = await auth0.getSession(request);
  if (!session) {
    const login = new URL('/auth/login', request.nextUrl.origin);
    login.searchParams.set('returnTo', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }

  try {
    await auth0.getAccessToken(request, response);
  } catch {
    // No refresh token, or the refresh failed: the page shows "sign in again" when Concore says 401.
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:png|jpg|svg|ico|webp)$).*)'],
};
