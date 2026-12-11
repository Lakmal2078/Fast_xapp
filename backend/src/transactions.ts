import { Hono, type Context } from 'hono';
import type { Env } from './index';
import { readBoundedJson } from './bounded-json';
import { registerFcmToken } from './fcm-notifier';

export type Bindings = { Bindings: Env; Variables: { customer: string } };
export const customerApi = new Hono<Bindings>();
export async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

customerApi.use('*', async (c, next) => {
  if (c.req.path === '/api/status' || c.req.path === '/api/agent-status') return next();
  c.header('Cache-Control', 'private, no-store');
  if (!c.env.DB) return c.json({ error: 'Storage unavailable' }, 503);
  const token = /^Bearer ([a-f0-9]{64})$/.exec(c.req.header('Authorization') ?? '')?.[1];
  const keyHash = token ? await digest(token) : undefined;
  let customer = keyHash && await c.env.DB.prepare(
    'SELECT customer_id FROM customer_credentials WHERE key_hash = ?'
  ).bind(keyHash).first<string>('customer_id');
  if (!customer && keyHash && c.env.PROVISIONING_ENABLED === 'true') {
    customer = await c.env.DB.prepare(
      'SELECT customer_id FROM provisioned_customer_credentials WHERE key_hash=? AND expires_at>? AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM auth_epoch_state WHERE id=1 AND frozen=0)'
    ).bind(keyHash,Date.now()).first<string>('customer_id');
  }
  if (!customer) return c.json({ error: 'Sign in required' }, 401);
  c.set('customer', customer);
  await next();
});

customerApi.get('/session', c => c.json({ customerId: c.get('customer') }));
const fields = 'id, reference, type, status, amount, playerId, paymentMethod, rejectionReason, timestamp';

customerApi.get('/transactions', c => {
  c.header('Link','</api/transactions/page>; rel="successor-version"');
  return c.json({error:'Transaction history moved',endpoint:'/api/transactions/page'},410);
});
customerApi.get('/transactions/page', async c => {
  const rawLimit = c.req.query('limit') ?? '50';
  const after = c.req.query('after');
  if (!/^[1-9][0-9]{0,2}$/.test(rawLimit) || Number(rawLimit) > 100)
    return c.json({error:'Invalid page size'},400);
  const limit = Number(rawLimit);
  let cursor: {timestamp:number; id:number} | undefined;
  if (after !== undefined) {
    const match = /^(0|[1-9][0-9]{0,15}):([1-9][0-9]{0,15})$/.exec(after);
    if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2])))
      return c.json({error:'Invalid cursor'},400);
    cursor = {timestamp:Number(match[1]),id:Number(match[2])};
  }
  const db = c.env.DB!, owner = c.get('customer');
  const sql = `SELECT ${fields} FROM transactions WHERE customer_id = ?` +
    (cursor ? ' AND (timestamp < ? OR (timestamp = ? AND id < ?))' : '') +
    ' ORDER BY timestamp DESC, id DESC LIMIT ?';
  const statement = db.prepare(sql);
  const {results} = await (cursor
    ? statement.bind(owner,cursor.timestamp,cursor.timestamp,cursor.id,limit+1)
    : statement.bind(owner,limit+1)).all<{id:number; timestamp:number}>();
  const items = results.slice(0,limit);
  const last = items.at(-1);
  const nextCursor = results.length > limit && last ? `${last.timestamp}:${last.id}` : null;
  return c.json({items,nextCursor});
});

customerApi.get('/transactions/:ref', async c => {
  const result = await c.env.DB!.prepare(
    `SELECT ${fields} FROM transactions WHERE customer_id = ? AND reference = ?`
  ).bind(c.get('customer'), c.req.param('ref').trim().toUpperCase()).first();
  return result ? c.json(result) : c.json({ error: 'Request not found' }, 404);
});

function bounded(value: unknown, max: number, min = 1): value is string {
  return typeof value === 'string' && value.trim().length >= min && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
}
async function submitDeposit(c: Context<Bindings>) {
  const requestKey = c.req.header('Idempotency-Key');
  if (!requestKey || !/^[a-f0-9-]{36}$/i.test(requestKey)) return c.json({ error: 'Request key required' }, 400);
  const parsed = await readBoundedJson(c.req.raw,4096);
  if (parsed.ok === false) return c.json({error:'Invalid request body'},parsed.status);
  const body = parsed.value;
  if (Object.keys(body).some(key=>!['amount','playerId','paymentMethod','receiptKey'].includes(key)) ||
      typeof body.amount !== 'number' || !Number.isSafeInteger(body.amount) || body.amount < 1000 || body.amount > 500000 ||
      !bounded(body.playerId, 64, 4)) return c.json({ error: 'Invalid amount or player ID' }, 400);
  const paymentMethod = body.paymentMethod ?? 'Bank transfer';
  const receiptKey = body.receiptKey ?? '';
  if (!bounded(paymentMethod, 64) || !bounded(receiptKey, 128, 0)) {
    return c.json({ error: 'Invalid deposit details' }, 400);
  }
  // Keep the historical deposit request hash layout compatible with prior retries.
  const values = [
    'DEPOSIT', body.amount, body.playerId.trim(),
    paymentMethod.trim(),
    null, null, null, null, receiptKey.trim() || null
  ];
  const owner = c.get('customer');
  const hash = await digest(JSON.stringify(values));
  const reference = 'TXN-' + crypto.randomUUID().toUpperCase();
  // A single conditional insert and read in a D1 transaction also handles concurrent retries.
  const db = c.env.DB!;
  const [, read] = await db.batch<Record<string, unknown> & { request_hash: string; reference: string }>([
    db.prepare(`INSERT INTO transactions
      (customer_id, request_key, request_hash, reference, timestamp, type, amount, playerId,
       paymentMethod, bank, accountNumber, securityCode, contactNumber, receiptKey)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE id=1)
        OR EXISTS (SELECT 1 FROM app_settings WHERE id=1
          AND typeof(minTransaction)='integer' AND typeof(maxTransaction)='integer'
          AND minTransaction>=1000 AND maxTransaction<=500000 AND minTransaction<=maxTransaction
          AND ? BETWEEN minTransaction AND maxTransaction)
      ON CONFLICT(customer_id, request_key) DO NOTHING`)
      .bind(owner, requestKey, hash, reference, Date.now(), ...values, body.amount),
    db.prepare(`SELECT ${fields}, request_hash FROM transactions WHERE customer_id = ? AND request_key = ?`)
      .bind(owner, requestKey)
  ]);
  const row = read.results[0];
  if (!row) return c.json({ error: 'Amount outside current transaction limits or limits unavailable' }, 400);
  if (row.request_hash !== hash) return c.json({ error: 'Request key already used for different details' }, 409);
  const { request_hash, ...transaction } = row;
  return c.json(transaction, row.reference === reference ? 201 : 200);
}
customerApi.post('/deposits', submitDeposit);
// This secondary API has no authorized encrypted withdrawal storage/decryption flow.
// Preserve legacy reads, but never accept new plaintext withdrawal requests.
customerApi.post('/withdrawals', c => c.json({ error: 'Withdrawal service unavailable' }, 503));
customerApi.get('/agent-accounts', async c => c.json((await c.env.DB!.prepare(
  'SELECT id, label, accountNumber, method, isActive FROM agent_accounts WHERE isActive = 1'
).all()).results));
customerApi.get('/settings', async c => c.json(await c.env.DB!.prepare(
  'SELECT whatsappNumber, minTransaction, maxTransaction, promoCode FROM app_settings WHERE id = 1'
).first()));
// Notifications are local until the backend has owner-scoped notification records.
customerApi.get('/notifications', c => c.json([]));
customerApi.post('/notifications/token', async c => {
  const parsed = await readBoundedJson(c.req.raw, 2048);
  if (parsed.ok === false) return c.json({ error: 'Invalid request body' }, parsed.status);
  const body = parsed.value;
  if (!body || typeof body.token !== 'string' || !bounded(body.token, 512, 16)) {
    return c.json({ error: 'Invalid FCM token' }, 400);
  }
  const platform = typeof body.platform === 'string' && bounded(body.platform, 32, 2)
    ? body.platform.trim()
    : 'android';
  await registerFcmToken(c.env.DB!, c.get('customer'), body.token.trim(), platform);
  return c.json({ ok: true });
});
