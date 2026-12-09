// Verifies the Cloudflare Access application token sent in `Cf-Access-Jwt-Assertion`.
// https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
// The plain `Cf-Access-Authenticated-User-Email` header is never trusted on its own:
// a request that reaches the Worker without passing Access could set it freely.

export interface AccessConfig {
  /** Origin of the Zero Trust team, e.g. `https://myteam.cloudflareaccess.com`. */
  teamDomain: string;
  /** Application Audience (AUD) tag of the Access application. */
  audience: string;
}
export interface AccessIdentity {
  /** Stable per email address within the Cloudflare account. */
  sub: string;
  email: string;
}
interface VerifyOptions {
  fetchImpl?: typeof fetch;
  now?: number;
}
type KeyCache = { url: string; keys: Map<string, CryptoKey>; fetchedAt: number };

const KEY_TTL_MS = 60 * 60 * 1000;
const FORCED_REFRESH_INTERVAL_MS = 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;
let cache: KeyCache | null = null;

/** Accepts `myteam.cloudflareaccess.com` or its https origin; rejects anything else. */
export function normalizeTeamDomain(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed);
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash) return null;
    if (url.username || url.password || url.port) return null;
    if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function resetAccessKeyCache() {
  cache = null;
}

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) throw new Error('Invalid base64url segment');
  const base64 = part
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(part.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeSegment(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid token segment');
  return value as Record<string, unknown>;
}

async function signingKeys(
  teamDomain: string,
  fetchImpl: typeof fetch,
  now: number,
  force: boolean,
): Promise<Map<string, CryptoKey>> {
  const url = teamDomain + '/cdn-cgi/access/certs';
  if (cache?.url === url) {
    const age = now - cache.fetchedAt;
    // Unknown key IDs trigger at most one refresh per interval so forged tokens cannot
    // turn every request into a certificate download.
    if (age < (force ? FORCED_REFRESH_INTERVAL_MS : KEY_TTL_MS)) return cache.keys;
  }
  const response = await fetchImpl(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Access certificate request failed (${response.status})`);
  const body = (await response.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    const { kid, ...material } = jwk;
    keys.set(
      kid,
      await crypto.subtle.importKey(
        'jwk',
        material,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      ),
    );
  }
  cache = { url, keys, fetchedAt: now };
  return keys;
}

/**
 * Returns the identity for a valid token, `null` for an invalid one. Throws only when the
 * signing keys cannot be fetched; callers should treat that as unauthenticated.
 */
export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  { fetchImpl = fetch, now = Date.now() }: VerifyOptions = {},
): Promise<AccessIdentity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: Record<string, unknown>, payload: Record<string, unknown>;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    header = decodeSegment(parts[0]);
    payload = decodeSegment(parts[1]);
    signature = base64UrlBytes(parts[2]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  let key = (await signingKeys(config.teamDomain, fetchImpl, now, false)).get(header.kid);
  if (!key) key = (await signingKeys(config.teamDomain, fetchImpl, now, true)).get(header.kid);
  if (!key) return null;
  const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) return null;

  const seconds = now / 1000;
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (payload.iss !== config.teamDomain || !audiences.includes(config.audience)) return null;
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_SECONDS <= seconds) return null;
  if (typeof payload.nbf === 'number' && payload.nbf - CLOCK_SKEW_SECONDS > seconds) return null;
  // Service tokens carry no email; only people signing in are app users.
  if (typeof payload.sub !== 'string' || !payload.sub) return null;
  if (typeof payload.email !== 'string' || !payload.email) return null;
  return { sub: payload.sub, email: payload.email };
}
