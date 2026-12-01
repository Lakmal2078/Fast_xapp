import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createTestFirebaseSigner, validClaims, uidOf } from './fixtures/firebase-test-tokens.mjs';

function loadTsModule(entryPoint) {
  const built = buildSync({ entryPoints: [entryPoint], bundle: true, write: false, platform: 'neutral', format: 'esm' }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(built).toString('base64'));
}
const { createFirestoreRevocationAdapter } = await loadTsModule('src/firestore-revocation-adapter.ts');
const { revokeStagingTester } = await loadTsModule('src/staging-tester-revocation.ts');

const PROJECT = 'prime-rainfall-481300-s8';
const trusted = createTestFirebaseSigner();
const forger = createTestFirebaseSigner();

// Controlled accounts:lookup responder (synthetic); default = live, enabled account.
let lookupStatus = 200;
let lookupUsers = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
    if (lookupStatus !== 200) return new Response(null, { status: lookupStatus });
    const idToken = JSON.parse(init.body).idToken;
    return Response.json({ users: lookupUsers ? lookupUsers(idToken) : [{ localId: uidOf(idToken), validSince: '0' }] });
  }
  return realFetch(url, init);
};

function harness() {
  const counters = { accessToken: 0, batch: 0 };
  const adapter = createFirestoreRevocationAdapter({
    projectId: PROJECT,
    accessTokenProvider: async () => { counters.accessToken += 1; return 'synthetic-sa-token'; },
    db: {
      prepare(sql) { return { bind(...args) { return { sql, args }; } }; },
      async batch(statements) { counters.batch += 1; return statements.map(() => ({ success: true })); },
    },
    jwks: async () => [trusted.jwk],
    webApiKey: 'synthetic-web-key',
  });
  return { adapter, counters, close: () => {} };
}

test('forged token signed by an untrusted key is rejected before any privileged call', async () => {
  const { adapter, counters, close } = harness();
  try {
    const forged = forger.sign(validClaims(PROJECT, 'ADMIN_UID'), { kidOverride: trusted.kid });
    await assert.rejects(revokeStagingTester(forged, 'TARGET_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
    assert.equal(counters.batch, 0);
  } finally { close(); }
});

test('bare admin UID string (impersonation attempt) is rejected before any privileged call', async () => {
  const { adapter, counters, close } = harness();
  try {
    await assert.rejects(revokeStagingTester('ADMIN_UID', 'TARGET_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
  } finally { close(); }
});

test('token minted for another Firebase project is rejected', async () => {
  const { adapter, counters, close } = harness();
  try {
    const foreign = trusted.sign(validClaims('some-other-project', 'ADMIN_UID'));
    await assert.rejects(revokeStagingTester(foreign, 'TARGET_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
  } finally { close(); }
});

test('stale sign-in (auth_time older than 15 minutes) is rejected for admin actions', async () => {
  const { adapter, counters, close } = harness();
  try {
    const t = Math.floor(Date.now() / 1000);
    const stale = trusted.sign({ ...validClaims(PROJECT, 'ADMIN_UID'), auth_time: t - 1200, iat: t - 1200, exp: t + 2400 });
    await assert.rejects(revokeStagingTester(stale, 'TARGET_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
  } finally { close(); }
});

test('self-revocation is rejected even with a genuinely verified token', async () => {
  const { adapter, counters, close } = harness();
  try {
    const token = trusted.sign(validClaims(PROJECT, 'ADMIN_UID'));
    await assert.rejects(revokeStagingTester(token, 'ADMIN_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
  } finally { close(); }
});

test('adapter verifyActorToken yields the proven uid only for a valid, fresh, trusted token', async () => {
  const { adapter, close } = harness();
  try {
    assert.equal(await adapter.verifyActorToken(trusted.sign(validClaims(PROJECT, 'ADMIN_UID'))), 'ADMIN_UID');
    assert.equal(await adapter.verifyActorToken(forger.sign(validClaims(PROJECT, 'ADMIN_UID'))), null);
    assert.equal(await adapter.verifyActorToken('ADMIN_UID'), null);
  } finally { close(); }
});

test('token issued before the account validSince (revoked session) is rejected', async () => {
  const { adapter, counters } = harness();
  try {
    const token = trusted.sign(validClaims(PROJECT, 'ADMIN_UID'));
    lookupUsers = (t) => [{ localId: uidOf(t), validSince: String(Math.floor(Date.now() / 1000) + 10) }];
    assert.equal(await adapter.verifyActorToken(token), null);
    await assert.rejects(revokeStagingTester(token, 'TARGET_UID', adapter), /Revocation unavailable/);
    assert.equal(counters.accessToken, 0);
  } finally { lookupUsers = null; }
});

test('disabled admin account is rejected even with a valid signature', async () => {
  const { adapter } = harness();
  try {
    lookupUsers = (t) => [{ localId: uidOf(t), validSince: '0', disabled: true }];
    assert.equal(await adapter.verifyActorToken(trusted.sign(validClaims(PROJECT, 'ADMIN_UID'))), null);
  } finally { lookupUsers = null; }
});

test('lookup returning a different localId is rejected', async () => {
  const { adapter } = harness();
  try {
    lookupUsers = () => [{ localId: 'SOMEONE_ELSE', validSince: '0' }];
    assert.equal(await adapter.verifyActorToken(trusted.sign(validClaims(PROJECT, 'ADMIN_UID'))), null);
  } finally { lookupUsers = null; }
});

test('identity lookup outage fails closed', async () => {
  const { adapter } = harness();
  try {
    lookupStatus = 503;
    assert.equal(await adapter.verifyActorToken(trusted.sign(validClaims(PROJECT, 'ADMIN_UID'))), null);
  } finally { lookupStatus = 200; }
});

test('live, enabled, signed admin token passes every check', async () => {
  const { adapter } = harness();
  assert.equal(await adapter.verifyActorToken(trusted.sign(validClaims(PROJECT, 'ADMIN_UID'))), 'ADMIN_UID');
});


test('refreshed token cannot bypass session revocation when auth_time predates validSince', async () => {
  const { adapter } = harness();
  const now = Math.floor(Date.now() / 1000);
  const token = trusted.sign({...validClaims(PROJECT, 'ADMIN_UID'), auth_time: now - 120, iat: now});
  try {
    lookupUsers = t => [{localId:uidOf(t),validSince:String(now-60)}];
    assert.equal(await adapter.verifyActorToken(token), null);
    lookupUsers = t => [{localId:uidOf(t),validSince:String(now-120)}];
    assert.equal(await adapter.verifyActorToken(token), 'ADMIN_UID');
    for (const validSince of [undefined, '', '-1', '1e3', 'abc']) {
      lookupUsers = t => [{localId:uidOf(t),validSince}];
      assert.equal(await adapter.verifyActorToken(token), null);
    }
  } finally { lookupUsers = null; }
});
