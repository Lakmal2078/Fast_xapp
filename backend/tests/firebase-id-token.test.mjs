import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyFirebaseIdToken, createGoogleJwksSource } from '../src/firebase-id-token.ts';
import { createTestFirebaseSigner, validClaims, FIREBASE_JWKS_URL } from './fixtures/firebase-test-tokens.mjs';

const PROJECT = 'prime-rainfall-481300-s8';
const NOW = 1_700_000_000_000;
const signer = createTestFirebaseSigner();
const forger = createTestFirebaseSigner();
const opts = (extra = {}) => ({ projectId: PROJECT, jwks: async () => [signer.jwk], now: () => NOW, ...extra });
const claims = (overrides = {}) => ({ ...validClaims(PROJECT, 'ADMIN_UID', NOW), ...overrides });

test('valid RS256 token yields the cryptographically proven uid', async () => {
  const id = await verifyFirebaseIdToken(signer.sign(claims()), opts());
  assert.deepEqual(id, { uid: 'ADMIN_UID', authTime: Math.floor(NOW / 1000), issuedAt: Math.floor(NOW / 1000) });
});

test('tampered payload with original signature is rejected', async () => {
  const token = signer.sign(claims());
  const [h, , s] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify(claims({ sub: 'VICTIM_UID', user_id: 'VICTIM_UID' }))).toString('base64url');
  assert.equal(await verifyFirebaseIdToken(`${h}.${forgedPayload}.${s}`, opts()), null);
});

test('token signed by an untrusted key under a trusted kid is rejected (forged identity)', async () => {
  const forged = forger.sign(claims({ sub: 'ADMIN_UID', user_id: 'ADMIN_UID' }), { kidOverride: signer.kid });
  assert.equal(await verifyFirebaseIdToken(forged, opts()), null);
});

test('wrong audience and wrong issuer are rejected', async () => {
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ aud: 'other-project' })), opts()), null);
  assert.equal(
    await verifyFirebaseIdToken(signer.sign(claims({ iss: 'https://securetoken.google.com/other-project' })), opts()),
    null
  );
});

test('algorithm confusion (HS256 or none header) is rejected', async () => {
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims(), { header: { alg: 'HS256' } }), opts()), null);
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', kid: signer.kid })).toString('base64url')}.` +
    `${Buffer.from(JSON.stringify(claims())).toString('base64url')}.`;
  assert.equal(await verifyFirebaseIdToken(none, opts()), null);
});

test('expired tokens and tokens issued far in the future are rejected', async () => {
  const t = Math.floor(NOW / 1000);
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ exp: t - 1 })), opts()), null);
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ iat: t + 3600, exp: t + 7200, auth_time: t + 3600 })), opts()), null);
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ exp: t + 86400 })), opts()), null);
});

test('anonymous and provider-less tokens are rejected', async () => {
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ firebase: { sign_in_provider: 'anonymous' } })), opts()), null);
  assert.equal(await verifyFirebaseIdToken(signer.sign(claims({ firebase: undefined })), opts()), null);
});

test('stale interactive sign-in beyond maxAuthAgeSeconds is rejected; fresh one is accepted', async () => {
  const t = Math.floor(NOW / 1000);
  const stale = signer.sign(claims({ auth_time: t - 1000, iat: t - 1000, exp: t + 2600 }));
  assert.equal(await verifyFirebaseIdToken(stale, opts({ maxAuthAgeSeconds: 900 })), null);
  const fresh = signer.sign(claims({ auth_time: t - 60 }));
  assert.ok(await verifyFirebaseIdToken(fresh, opts({ maxAuthAgeSeconds: 900 })));
});

test('unknown kid forces exactly one refresh and then fails closed', async () => {
  let forced = 0;
  const jwks = async (force) => { if (force) forced += 1; return [signer.jwk]; };
  const unknown = forger.sign(claims(), { kidOverride: 'not-trusted-kid' });
  assert.equal(await verifyFirebaseIdToken(unknown, opts({ jwks })), null);
  assert.equal(forced, 1);
});

test('malformed, oversized and non-string inputs return null without throwing', async () => {
  for (const bad of [undefined, 42, '', 'a.b', 'not a jwt!!', 'x'.repeat(9000), 'eyJhbGciOiJSUzI1NiJ9.!!!.sig']) {
    assert.equal(await verifyFirebaseIdToken(bad, opts()), null);
  }
});

test('JWKS source caches keys, bounds forced refresh, and throws on fetch failure', async (t) => {
  let now = NOW;
  let calls = 0;
  let fail = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, FIREBASE_JWKS_URL);
    assert.equal(init.redirect, 'error');
    calls += 1;
    if (fail) return new Response(null, { status: 503 });
    return Response.json(signer.jwks());
  });
  const source = createGoogleJwksSource({ now: () => now });

  assert.equal((await source(false)).length, 1);
  assert.equal(calls, 1);
  await source(false);
  assert.equal(calls, 1, 'cache hit within TTL must not refetch');

  await source(true);
  assert.equal(calls, 1, 'forced refresh inside 30 s window must be rate-limited');
  now += 31_000;
  await source(true);
  assert.equal(calls, 2, 'forced refresh after window refetches');

  now += 3_600_001;
  fail = true;
  await assert.rejects(source(false), /JWKS unavailable/);
});
