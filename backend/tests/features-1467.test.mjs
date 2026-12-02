import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { registerFcmToken, getFcmTokensForOwner, buildFcmNotificationPayload } from '../src/fcm-notifier.ts';
import { computeLiveAgentStatus } from '../src/agent-status.ts';

function loadTs(entryPoint) {
  const built = buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: 'neutral',
    format: 'esm'
  }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(built).toString('base64'));
}

const { default: worker } = await loadTs('src/index.ts');

function createD1SqliteMock() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id TEXT,
      reference TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      amount INTEGER NOT NULL,
      playerId TEXT NOT NULL,
      timestamp INTEGER NOT NULL
    );
    CREATE TABLE customer_credentials (
      customer_id TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE
    );
    CREATE TABLE fcm_tokens (
      owner_uid TEXT NOT NULL,
      token TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'android',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner_uid, token)
    );
    CREATE TABLE agent_status (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      is_online INTEGER NOT NULL DEFAULT 1,
      estimated_minutes INTEGER NOT NULL DEFAULT 8,
      active_agents INTEGER NOT NULL DEFAULT 2,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO agent_status (id, is_online, estimated_minutes, active_agents, updated_at)
    VALUES (1, 1, 6, 2, 1000);
    CREATE TABLE receipt_attestations (
      owner_uid TEXT NOT NULL,
      transaction_ref TEXT NOT NULL,
      receipt_sha256 TEXT NOT NULL
    );
  `);

  function wrapStatement(sql, params = []) {
    return {
      bind(...args) {
        return wrapStatement(sql, args);
      },
      async run() {
        sqlite.prepare(sql).run(...params);
        return { success: true };
      },
      async first(col) {
        const row = sqlite.prepare(sql).get(...params);
        if (!row) return null;
        return col ? row[col] : row;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      }
    };
  }

  return {
    sqlite,
    prepare(sql) {
      return wrapStatement(sql);
    }
  };
}

test('fcm-notifier: registers, updates, and formats FCM notification payloads', async () => {
  const db = createD1SqliteMock();
  await registerFcmToken(db, 'user-1', 'fcm-token-abc-123456', 'android', 1000);
  await registerFcmToken(db, 'user-1', 'fcm-token-abc-123456', 'android', 2000);

  const tokens = await getFcmTokensForOwner(db, 'user-1');
  assert.deepEqual(tokens, ['fcm-token-abc-123456']);

  const payload = buildFcmNotificationPayload('TXN-1234', 'COMPLETED', 'DEPOSIT', 15000, tokens[0]);
  assert.equal(payload.message.token, 'fcm-token-abc-123456');
  assert.equal(payload.message.notification.title, 'Completed: TXN-1234');
  assert.equal(payload.message.data.status, 'COMPLETED');
  assert.equal(payload.message.data.amount, '15000');
});

test('agent-status: computes estimated minutes based on queue depth and online state', async () => {
  const db = createD1SqliteMock();
  const empty = await computeLiveAgentStatus(db, 5000);
  assert.equal(empty.online, true);
  assert.equal(empty.queueDepth, 0);
  assert.equal(empty.estimatedMinutes, 6);

  db.sqlite.prepare(
    "INSERT INTO transactions (customer_id, reference, type, status, amount, playerId, timestamp) VALUES (?, ?, 'DEPOSIT', 'PENDING', 5000, '12345', 100)"
  ).run('u1', 'TXN-A');
  db.sqlite.prepare(
    "INSERT INTO transactions (customer_id, reference, type, status, amount, playerId, timestamp) VALUES (?, ?, 'WITHDRAWAL', 'PROCESSING', 10000, '12345', 200)"
  ).run('u2', 'TXN-B');

  const busy = await computeLiveAgentStatus(db, 6000);
  assert.equal(busy.queueDepth, 2);
  assert.equal(busy.estimatedMinutes, 8);

  db.sqlite.prepare('UPDATE agent_status SET is_online = 0 WHERE id = 1').run();
  const offline = await computeLiveAgentStatus(db, 7000);
  assert.equal(offline.online, false);
  assert.ok(offline.estimatedMinutes >= 30);
});

test('worker routes: GET /api/agent-status and POST /api/notifications/token', async () => {
  const db = createD1SqliteMock();
  const tokenPlain = 'a'.repeat(64);
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenPlain));
  const keyHash = Array.from(new Uint8Array(hashBuf), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO customer_credentials (customer_id, key_hash) VALUES (?, ?)').run('cust-1', keyHash);

  const statusRes = await worker.request('http://localhost/api/agent-status', {}, { DB: db });
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.equal(statusBody.online, true);
  assert.equal(statusBody.estimatedMinutes, 6);

  const badFcm = await worker.request('http://localhost/api/notifications/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenPlain}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'short' })
  }, { DB: db });
  assert.equal(badFcm.status, 400);

  const goodFcm = await worker.request('http://localhost/api/notifications/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenPlain}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'fcm_device_token_1234567890', platform: 'android' })
  }, { DB: db });
  assert.equal(goodFcm.status, 200);
  const savedTokens = await getFcmTokensForOwner(db, 'cust-1');
  assert.deepEqual(savedTokens, ['fcm_device_token_1234567890']);
});

test('worker route: /api/slips/verify-ocr detects duplicate receipt SHA-256', async () => {
  const db = createD1SqliteMock();
  const tokenPlain = 'b'.repeat(64);
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenPlain));
  const keyHash = Array.from(new Uint8Array(hashBuf), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO customer_credentials (customer_id, key_hash) VALUES (?, ?)').run('cust-2', keyHash);

  // Minimal valid JPEG bytes: FF D8 ... FF D9
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const slipHashBuf = await crypto.subtle.digest('SHA-256', jpegBytes);
  const slipSha256 = Array.from(new Uint8Array(slipHashBuf), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare(
    'INSERT INTO receipt_attestations (owner_uid, transaction_ref, receipt_sha256) VALUES (?, ?, ?)'
  ).run('cust-2', 'TXN-PREVIOUS-001', slipSha256);

  const base64Jpeg = btoa(String.fromCharCode(...jpegBytes));
  const res = await worker.request('http://localhost/api/slips/verify-ocr', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenPlain}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_base64: base64Jpeg })
  }, { DB: db });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.duplicate_warning.detected, true);
  assert.equal(body.duplicate_warning.existing_reference, 'TXN-PREVIOUS-001');
  assert.equal(body.receipt_sha256, slipSha256);
});
