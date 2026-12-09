import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTeamDomain, resetAccessKeyCache, verifyAccessJwt } from '../lib/access-jwt.ts';

const teamDomain = 'https://marvel-team.cloudflareaccess.com';
const audience = 'aud-tag-123';
const config = { teamDomain, audience };
const now = Date.UTC(2026, 11, 9, 12, 0, 0);
const seconds = Math.floor(now / 1000);
const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

const generate = () =>
  crypto.subtle.generateKey(
    { ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify'],
  );
const signer = await generate();
const stranger = await generate();
const publicJwk = {
  ...(await crypto.subtle.exportKey('jwk', signer.publicKey)),
  kid: 'key-1',
  alg: 'RS256',
  use: 'sig',
};

const encode = (value) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
async function sign(claims, { kid = 'key-1', key = signer.privateKey, alg = 'RS256' } = {}) {
  const body = encode({ alg, kid, typ: 'JWT' }) + '.' + encode(claims);
  const signature = await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(body));
  return body + '.' + Buffer.from(signature).toString('base64url');
}
const claims = (extra = {}) => ({
  aud: [audience],
  email: 'friend@example.com',
  sub: 'user-uuid-1',
  iss: teamDomain,
  iat: seconds - 10,
  nbf: seconds - 10,
  exp: seconds + 3600,
  type: 'app',
  ...extra,
});
function certs() {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return Response.json({ keys: [publicJwk] });
  };
  return { calls, fetchImpl };
}
const verify = (token, fetchImpl, at = now) =>
  verifyAccessJwt(token, config, { fetchImpl, now: at });

test('team domain accepts only a Cloudflare Access https origin', () => {
  assert.equal(normalizeTeamDomain('marvel-team.cloudflareaccess.com'), teamDomain);
  assert.equal(normalizeTeamDomain(' https://marvel-team.cloudflareaccess.com/ '), teamDomain);
  for (const bad of [
    '',
    'http://marvel-team.cloudflareaccess.com',
    'https://evil.example.com',
    'https://cloudflareaccess.com.evil.example',
    'https://marvel-team.cloudflareaccess.com/path',
    'https://user@marvel-team.cloudflareaccess.com',
  ])
    assert.equal(normalizeTeamDomain(bad), null, bad);
});

test('a valid Access token yields the signed-in identity from the team certificates', async () => {
  resetAccessKeyCache();
  const { calls, fetchImpl } = certs();
  assert.deepEqual(await verify(await sign(claims()), fetchImpl), {
    sub: 'user-uuid-1',
    email: 'friend@example.com',
  });
  assert.deepEqual(calls, [teamDomain + '/cdn-cgi/access/certs']);
  await verify(await sign(claims()), fetchImpl);
  assert.equal(calls.length, 1, 'certificates are cached');
  assert.ok(await verify(await sign(claims({ aud: audience })), fetchImpl), 'string aud');
});

test('tokens for another app, issuer, time window or without an email are rejected', async () => {
  resetAccessKeyCache();
  const { fetchImpl } = certs();
  const rejected = [
    claims({ aud: ['other-app'] }),
    claims({ iss: 'https://other-team.cloudflareaccess.com' }),
    claims({ exp: seconds - 120 }),
    claims({ exp: undefined }),
    claims({ nbf: seconds + 600 }),
    claims({ email: undefined, common_name: 'service-token' }),
    claims({ sub: '' }),
  ];
  for (const payload of rejected) assert.equal(await verify(await sign(payload), fetchImpl), null);
  assert.ok(await verify(await sign(claims({ exp: seconds - 30 })), fetchImpl), 'clock skew');
});

test('forged, tampered and malformed tokens are rejected', async () => {
  resetAccessKeyCache();
  const { fetchImpl } = certs();
  const valid = await sign(claims());
  const [header, , signature] = valid.split('.');
  const tampered = [header, encode(claims({ email: 'owner@example.com' })), signature].join('.');
  for (const token of [
    tampered,
    await sign(claims(), { key: stranger.privateKey }),
    await sign(claims(), { alg: 'HS256' }),
    await sign(claims(), { alg: 'none' }),
    valid.split('.').slice(0, 2).join('.'),
    'not-a-token',
    valid + '.extra',
    '!!!.' + valid.split('.').slice(1).join('.'),
  ])
    assert.equal(await verify(token, fetchImpl), null);
});

test('unknown key ids refresh certificates at most once per minute', async () => {
  resetAccessKeyCache();
  const { calls, fetchImpl } = certs();
  await verify(await sign(claims()), fetchImpl);
  const unknown = await sign(claims(), { kid: 'rotated-key' });
  assert.equal(await verify(unknown, fetchImpl, now + 1000), null);
  assert.equal(await verify(unknown, fetchImpl, now + 2000), null);
  assert.equal(calls.length, 1, 'recent fetch is reused for unknown kids');
  assert.equal(await verify(unknown, fetchImpl, now + 61_000), null);
  assert.equal(calls.length, 2, 'refreshes after the interval');
});

test('certificate download failures surface as errors for the caller to deny access', async () => {
  resetAccessKeyCache();
  const failing = async () => new Response('unavailable', { status: 503 });
  await assert.rejects(verify(await sign(claims()), failing), /503/);
});
