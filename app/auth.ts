import { env } from 'cloudflare:workers';
import { headers } from 'next/headers';
import { normalizeTeamDomain, verifyAccessJwt } from '../lib/access-jwt';

export interface AppUser {
  userId: string;
  email: string;
}

// Set only by scripts/dev-auth-plugin.ts on the Vite dev server, which strips any
// client-supplied copy first. Production builds drop this branch entirely.
const DEV_USER_HEADER = 'x-dev-user';
const DEV_USER_NAME = /^[a-z0-9_-]{1,32}$/;
const ACCESS_TOKEN_HEADER = 'cf-access-jwt-assertion';

export async function getUser(): Promise<AppUser | null> {
  const requestHeaders = await headers();
  if (import.meta.env.DEV) {
    const name = requestHeaders.get(DEV_USER_HEADER);
    return name && DEV_USER_NAME.test(name)
      ? { userId: 'dev:' + name, email: name + '@dev.local' }
      : null;
  }

  const token = requestHeaders.get(ACCESS_TOKEN_HEADER);
  if (!token) return null;
  const teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN ?? '');
  const audience = env.ACCESS_AUD?.trim();
  if (!teamDomain || !audience) {
    console.error('Cloudflare Access is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD.');
    return null;
  }
  try {
    const identity = await verifyAccessJwt(token, { teamDomain, audience });
    return identity && { userId: 'access:' + identity.sub, email: identity.email };
  } catch (error) {
    console.error(
      'Cloudflare Access verification failed',
      error instanceof Error ? error.message : 'unknown',
    );
    return null;
  }
}

export const devUsers = ['alice', 'bob', 'carol'];

export function devSignInPath(name: string, returnTo: string) {
  return `/dev/signin?as=${encodeURIComponent(name)}&return_to=${encodeURIComponent(returnTo)}`;
}

export function signOutPath() {
  return import.meta.env.DEV ? '/dev/signout?return_to=/' : '/cdn-cgi/access/logout';
}
