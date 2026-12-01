import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

function loadTsModule(entryPoint) {
  const built = buildSync({ entryPoints: [entryPoint], bundle: true, write: false, platform: 'neutral', format: 'esm' }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(built).toString('base64'));
}
const { createFirestoreRevocationAdapter } = await loadTsModule('src/firestore-revocation-adapter.ts');
const { revokeStagingTester } = await loadTsModule('src/staging-tester-revocation.ts');
import { createTestFirebaseSigner, validClaims, identityLookupResponse } from './fixtures/firebase-test-tokens.mjs';

function makeSqliteD1(sqlite) {
  return {
    prepare(sql) {
      return { bind(...args) { return { sql, args }; } };
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(({ sql, args }) => {
          const info = sqlite.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(info.changes) } };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function makeDocsStore(initialDocs) {
  const docs = new Map(Object.entries(initialDocs));
  const project = 'demo-revocation';
  const root = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  return { docs, project, root };
}

test('firestore revocation adapter verifies admin, commits atomic disable, and revokes D1 credentials', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys=ON');
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/002_staging_provisioning.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    sqlite.prepare(
      'INSERT INTO provision_grants(grant_id,token_hash,customer_id,issued_by,issued_at,expires_at) VALUES (?,?,?,?,?,?)'
    ).run('g1', 'hash-g1', 'TARGET_UID', 'ADMIN_UID', 1, 9999999999);
    sqlite.prepare(
      'INSERT INTO provisioned_customer_credentials(key_hash,customer_id,created_at,expires_at,grant_id) VALUES (?,?,?,?,?)'
    ).run('cred-g1', 'TARGET_UID', 1, 9999999999, 'g1');

    const docs = new Map([
      ['staging_testers/ADMIN_UID', { fields: { enabled: { booleanValue: true } } }],
      ['admins/ADMIN_UID', { fields: { role: { stringValue: 'admin' } } }],
      ['staging_config/revocation', { fields: { issuanceFrozen: { booleanValue: true } } }],
      ['staging_testers/TARGET_UID', { fields: { enabled: { booleanValue: true } } }],
      ['receipt_uploaders/TARGET_UID', { fields: { enabled: { booleanValue: true } } }],
      ['admins/TARGET_UID', { fields: { role: { stringValue: 'admin' } } }],
      ['withdrawal_reviewers/TARGET_UID', { fields: { enabled: { booleanValue: true } } }],
    ]);

    const project = 'demo-revocation';
    const root = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;

    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      if (url.startsWith('https://identitytoolkit.googleapis.com/')) return identityLookupResponse(opts);
      assert.equal(opts.headers.Authorization, 'Bearer synthetic-sa-token');
      if (url === `${root}:commit`) {
        const body = JSON.parse(opts.body);
        assert.equal(body.writes.length, 4);
        assert.ok(body.writes.some(w => w.delete?.endsWith("/withdrawal_reviewers/TARGET_UID")));
        docs.set('staging_testers/TARGET_UID', { fields: { enabled: { booleanValue: false } } });
        docs.set('receipt_uploaders/TARGET_UID', { fields: { enabled: { booleanValue: false } } });
        docs.delete('admins/TARGET_UID');
        docs.delete('withdrawal_reviewers/TARGET_UID');
        return Response.json({ writeResults: [{}, {}, {}, {}] });
      }
      assert.ok(url.startsWith(`${root}/`));
      const docPath = url.slice(`${root}/`.length);
      const found = docs.get(docPath);
      if (!found) return new Response(null, { status: 404 });
      return Response.json(found);
    });

    const signer = createTestFirebaseSigner();
    const d1Adapter = makeSqliteD1(sqlite);

    const deps = createFirestoreRevocationAdapter({
      projectId: project,
      accessTokenProvider: async () => 'synthetic-sa-token',
      webApiKey: 'synthetic-web-key',
      db: d1Adapter,
      jwks: async () => [signer.jwk],
    });

    assert.equal(await deps.authorizedAdmin('ADMIN_UID'), true);
    assert.equal(await deps.authorizedAdmin('TARGET_UID'), true);
    assert.equal(await deps.authorizedAdmin('UNKNOWN_UID'), false);

    await revokeStagingTester(signer.sign(validClaims(project, 'ADMIN_UID')), 'TARGET_UID', deps);

    assert.equal(await deps.testerAndRolesDisabled('TARGET_UID'), true);
    assert.equal(await deps.authorizedAdmin('TARGET_UID'), false);
    docs.set('withdrawal_reviewers/TARGET_UID', {fields:{enabled:{booleanValue:true}}});
    assert.equal(await deps.testerAndRolesDisabled('TARGET_UID'), false);
    docs.delete('withdrawal_reviewers/TARGET_UID');
    const revokedGrant = sqlite.prepare('SELECT revoked_at FROM provision_grants WHERE grant_id=?').get('g1');
    const revokedCred = sqlite.prepare('SELECT revoked_at FROM provisioned_customer_credentials WHERE key_hash=?').get('cred-g1');
    assert.ok(revokedGrant.revoked_at !== null);
    assert.ok(revokedCred.revoked_at !== null);
  } finally {
    sqlite.close();
  }
});

test('authorizedAdmin rejects UID with mismatched uid field in tester doc', async (t) => {
  const { docs, project, root } = makeDocsStore({
    'staging_testers/ALICE': { fields: { enabled: { booleanValue: true }, uid: { stringValue: 'BOB' } } },
    'admins/ALICE': { fields: { role: { stringValue: 'admin' } } },
  });

  t.mock.method(globalThis, 'fetch', async (url) => {
    const docPath = url.slice(`${root}/`.length);
    const found = docs[docPath] ?? docs.get?.(docPath);
    if (!found) return new Response(null, { status: 404 });
    return Response.json(found);
  });

  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys=ON');
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/002_staging_provisioning.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    const deps = createFirestoreRevocationAdapter({
      projectId: project,
      accessTokenProvider: async () => 'synthetic-sa-token',
      webApiKey: 'synthetic-web-key',
      db: makeSqliteD1(sqlite),
    });
    // uid field mismatch: ALICE's staging_testers doc has uid:BOB => rejected
    assert.equal(await deps.authorizedAdmin('ALICE'), false);
  } finally {
    sqlite.close(); }
});

test('issuanceFrozen returns false when Firestore read fails', async (t) => {
  const project = 'demo-revocation';
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));

  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys=ON');
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/002_staging_provisioning.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    const deps = createFirestoreRevocationAdapter({
      projectId: project,
      accessTokenProvider: async () => 'synthetic-sa-token',
      webApiKey: 'synthetic-web-key',
      db: makeSqliteD1(sqlite),
    });
    // Firestore error must fail-closed (return false, not throw)
    assert.equal(await deps.issuanceFrozen(), false);
  } finally { sqlite.close(); }
});

test('revokeStagingTester prevents actor === target self-revocation', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys=ON');
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/001_customer_ownership.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/002_staging_provisioning.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/006_atomic_settlement_and_outbox.sql', 'utf8'));
    const deps = {
      db: makeSqliteD1(sqlite),
      async authorizedAdmin() { return true; },
      async issuanceFrozen() { return true; },
      async disableTesterAndRoles() {},
      async testerAndRolesDisabled() { return true; },
    };
    await assert.rejects(
      () => revokeStagingTester('synthetic-token-same', 'SAME_UID', { ...deps, async verifyActorToken() { return 'SAME_UID'; } }),
      /Revocation unavailable/
    );
  } finally { sqlite.close(); }
});
