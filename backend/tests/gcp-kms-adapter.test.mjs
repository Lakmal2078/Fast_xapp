import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createGcpKmsDecrypter, createD1DecryptionAuditSink, crc32c } from '../src/gcp-kms-adapter.ts';
import { createProtectedKeyUnwrapper } from '../src/protected-key-adapter.ts';

// Synthetic fixtures only: no live key, no live KMS call.
const keyPrefix = 'projects/prime-rainfall-481300-s8/locations/asia-south1/keyRings/fastcash/cryptoKeys/withdrawal';
const pinnedVersion = `${keyPrefix}/cryptoKeyVersions/1`;
// RSA_DECRYPT_OAEP_3072_SHA256 => 3072-bit modulus => 384-byte ciphertext.
const wrapped = new Uint8Array(384).fill(0x11);
const dek = new Uint8Array(32).fill(0xab);

// A realistic KMS asymmetricDecrypt response for the synthetic DEK.
function kmsResponse(overrides = {}) {
  return {
    plaintext: Buffer.from(dek).toString('base64'),
    plaintextCrc32c: crc32c(dek),
    verifiedCiphertextCrc32c: true,
    ...overrides,
  };
}

function makeDecrypt(overrides = {}) {
  return createGcpKmsDecrypter({
    expectedKeyPrefix: keyPrefix,
    accessTokenProvider: async () => 'kms-token',
    ...overrides,
  });
}

test('crc32c matches the CRC-32C (Castagnoli) standard check value', () => {
  assert.equal(crc32c(new TextEncoder().encode('123456789')), '3808858755');
});

test('GCP KMS decrypter pins version, sends ciphertext CRC32C, and returns a verified 32-byte DEK', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls += 1;
    assert.equal(url, `https://cloudkms.googleapis.com/v1/${pinnedVersion}:asymmetricDecrypt`);
    assert.equal(opts.method, 'POST');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer kms-token');
    const body = JSON.parse(opts.body);
    assert.equal(body.ciphertext, Buffer.from(wrapped).toString('base64'));
    assert.equal(body.ciphertextCrc32c, crc32c(wrapped));
    return Response.json(kmsResponse());
  });

  const decrypt = makeDecrypt();
  const unwrap = createProtectedKeyUnwrapper({
    allowedVersions: { wk_v1: pinnedVersion },
    now: () => 1000,
    lookup: async (keyId) =>
      keyId === 'wk_v1'
        ? { keyId: 'wk_v1', providerKeyVersion: pinnedVersion, state: 'ACTIVE', modulusBits: 3072, decryptUntil: 2000 }
        : null,
    decrypt,
  });

  const result = await unwrap('wk_v1', wrapped);
  assert.deepEqual(result, dek);
  assert.equal(calls, 1);

  await assert.rejects(
    decrypt('projects/other-project/locations/us/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1', 'RSA_OAEP_SHA256', wrapped),
    /Untrusted KMS key version/
  );
});

test('GCP KMS decrypter rejects an unsupported algorithm and wrong ciphertext size before any network call', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; return Response.json(kmsResponse()); });
  const decrypt = makeDecrypt();

  await assert.rejects(decrypt(pinnedVersion, 'RSA_OAEP_SHA1', wrapped), /Unsupported KMS algorithm/);
  await assert.rejects(decrypt(pinnedVersion, 'RSA_OAEP_SHA256', new Uint8Array(128)), /Invalid wrapped key size/);
  assert.equal(calls, 0);
});

test('GCP KMS decrypter fails closed when the access token is missing', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; return Response.json(kmsResponse()); });
  const decrypt = makeDecrypt({ accessTokenProvider: async () => '' });
  await assert.rejects(decrypt(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /Missing KMS access token/);
  assert.equal(calls, 0);
});

test('GCP KMS decrypter rejects a missing ciphertext integrity acknowledgement', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(kmsResponse({ verifiedCiphertextCrc32c: false })));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /KMS ciphertext integrity check failed/);
});

test('GCP KMS decrypter rejects a plaintext CRC32C mismatch', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(kmsResponse({ plaintextCrc32c: '1' })));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /KMS plaintext CRC32C mismatch/);
});

test('GCP KMS decrypter rejects a DEK that is not exactly 32 bytes', async (t) => {
  const short = new Uint8Array(31).fill(0xab);
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(kmsResponse({
      plaintext: Buffer.from(short).toString('base64'),
      plaintextCrc32c: crc32c(short),
    })));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /Invalid DEK length/);
});

test('GCP KMS decrypter rejects malformed base64 plaintext', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(kmsResponse({ plaintext: 'not*base64!' })));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /Invalid base64 encoding/);
});

test('GCP KMS decrypter rejects non-2xx responses without leaking the body', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('PERMISSION_DENIED: secret detail', { status: 403 }));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), (err) => {
    assert.equal(err.message, 'KMS decrypt failed');
    assert.ok(!err.message.includes('secret detail'));
    return true;
  });
});

test('GCP KMS decrypter rejects oversized responses', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('x'.repeat(5000), { status: 200 }));
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /KMS response oversized/);
});

test('GCP KMS decrypter rejects a missing plaintext or CRC32C field', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    const body = kmsResponse();
    delete body.plaintextCrc32c;
    return Response.json(body);
  });
  await assert.rejects(makeDecrypt()(pinnedVersion, 'RSA_OAEP_SHA256', wrapped), /Missing KMS plaintext or CRC32C/);
});

test('D1 decryption audit sink persists audit rows without plaintext', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('schema.sql', 'utf8'));
    sqlite.exec(readFileSync('migrations/005_audit_and_settlement.sql', 'utf8'));

    const d1 = {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                const info = sqlite.prepare(sql).run(...args);
                return { success: true, meta: { changes: Number(info.changes) } };
              },
            };
          },
        };
      },
    };

    const audit = createD1DecryptionAuditSink(d1, () => 1700000000000);
    await audit({ actorUid: 'ADMIN_1', transactionId: 'TX_1', outcome: 'ATTEMPT' });
    await audit({ actorUid: 'ADMIN_1', transactionId: 'TX_1', outcome: 'SUCCESS' });

    const rows = sqlite.prepare('SELECT actor_uid, transaction_id, outcome, created_at FROM withdrawal_decryption_audit ORDER BY rowid').all();
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => ({ actor_uid: r.actor_uid, transaction_id: r.transaction_id, outcome: r.outcome, created_at: r.created_at })),
      [
        { actor_uid: 'ADMIN_1', transaction_id: 'TX_1', outcome: 'ATTEMPT', created_at: 1700000000000 },
        { actor_uid: 'ADMIN_1', transaction_id: 'TX_1', outcome: 'SUCCESS', created_at: 1700000000000 },
      ]
    );
  } finally {
    sqlite.close();
  }
});
