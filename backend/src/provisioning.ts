import { Hono, type Context } from 'hono';
import { firebaseBearer, firestoreFields, type ReceiptBindings } from './private-receipts';
import { createGoogleJwksSource, isTokenStillValid, verifyFirebaseIdToken } from './firebase-id-token';
import { digest } from './transactions';

export interface ProvisionBindings extends ReceiptBindings {
  FIREBASE_WEB_API_KEY?: string;
  DB?: D1Database;
  PROVISIONING_ENABLED?: string;
}
type B = {Bindings: ProvisionBindings};
const uidPattern = /^[A-Za-z0-9_-]{1,128}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const minute = 60_000;
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join('');

// One shared key cache per isolate; unknown kids trigger a bounded forced refresh.
const googleJwks = createGoogleJwksSource();

async function verifiedActor(c: Context<B>, admin: boolean): Promise<string | null> {
  const token = firebaseBearer(c.req.header('Authorization'), c.env.FIREBASE_PROJECT_ID!);
  if (!token) return null;
  try {
    // Identity comes only from a locally verified ID token (signature, aud, iss, lifetime, freshness).
    const identity = await verifyFirebaseIdToken(token, {
      projectId: c.env.FIREBASE_PROJECT_ID!,
      jwks: googleJwks,
      maxAuthAgeSeconds: admin ? 900 : undefined,
    });
    if (!identity || !uidPattern.test(identity.uid)) return null;
    if (!await isTokenStillValid(token, identity.uid, identity.authTime, { apiKey: c.env.FIREBASE_WEB_API_KEY ?? '' })) return null;
    const uid = identity.uid;
    // Firestore still gates the role: admins/{uid} or users/{uid} must exist for this owner.
    const fields = await firestoreFields(c.env,token,(admin ? 'admins/' : 'users/')+uid);
    if (fields === null || (!admin && fields.userId?.stringValue !== uid)) return null;
    return uid;
  } catch { return null; }
}

// Both stores must explicitly permit issuance. Missing/malformed policy and read errors deny.
async function issuanceOpen(c: Context<B>): Promise<boolean> {
  const token = firebaseBearer(c.req.header('Authorization'), c.env.FIREBASE_PROJECT_ID!);
  if (!token) return false;
  const policy = await firestoreFields(c.env, token, 'staging_config/revocation');
  if (policy?.issuanceFrozen?.booleanValue !== false) return false;
  const epoch = await c.env.DB!.prepare('SELECT frozen FROM auth_epoch_state WHERE id=1').first<{frozen:number}>();
  return epoch?.frozen === 0;
}

async function smallJson(c: Context<B>): Promise<Record<string,unknown> | null> {
  if (c.req.header('Content-Type')?.split(';')[0] !== 'application/json') return null;
  const reader = c.req.raw.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(2048);
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (length+value.length > buffer.length) { await reader.cancel(); return null; }
      buffer.set(value,length); length += value.length;
    }
    const body = JSON.parse(new TextDecoder().decode(buffer.subarray(0,length)));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
  finally { buffer.fill(0); reader.releaseLock(); }
}

export const provisioningApi = new Hono<B>();
provisioningApi.onError((_error,c) => c.json({error:'Service unavailable'},503));
provisioningApi.use('*',async (c,next) => {
  c.header('Cache-Control','private, no-store');
  if (c.env.PROVISIONING_ENABLED !== 'true' || !c.env.DB || !c.env.FIREBASE_PROJECT_ID ||
      !c.env.FIRESTORE_DATABASE_ID) return c.json({error:'Unavailable'},503);
  try { await next(); } catch { return c.json({error:'Provisioning unavailable'},503); }
});

provisioningApi.post('/issue',async c => {
  const admin = await verifiedActor(c,true);
  if (!admin) return c.json({error:'Access denied'},403);
  const target = (await smallJson(c))?.customerId;
  if (typeof target !== 'string' || !uidPattern.test(target)) return c.json({error:'Invalid request'},400);
  if (!await issuanceOpen(c)) return c.json({error:'Issuance frozen'},403);
  const now = Date.now(), expiresAt = now+10*minute, grantId=crypto.randomUUID();
  const token = randomToken();
  const db = c.env.DB!;
  const [write] = await db.batch([
    db.prepare(`INSERT INTO provision_grants
      (grant_id, token_hash, customer_id, issued_by, issued_at, expires_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE
      (SELECT COUNT(*) FROM provision_grants WHERE issued_by=? AND issued_at>=?) < 5
      AND EXISTS (SELECT 1 FROM auth_epoch_state WHERE id=1 AND frozen=0)`)
      .bind(grantId,await digest(token),target,admin,now,expiresAt,admin,now-minute),
    db.prepare(`INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at)
      SELECT ?, ?, ?, 'ISSUED', ? FROM provision_grants WHERE grant_id=?`)
      .bind(crypto.randomUUID(),admin,target,now,grantId)
  ]);
  if (!write.meta.changes) return c.json({error:'Rate limit'},429);
  return c.json({grantId,provisioningToken:token,expiresAt},201);
});

provisioningApi.post('/redeem',async c => {
  const customer = await verifiedActor(c,false);
  if (!customer) return c.json({error:'Access denied'},403);
  if (!await issuanceOpen(c)) return c.json({error:'Issuance frozen'},403);
  const token = (await smallJson(c))?.provisioningToken;
  if (typeof token !== 'string' || !tokenPattern.test(token)) return c.json({error:'Invalid request'},400);
  const now=Date.now(), db=c.env.DB!;
  const attempt=await db.prepare(`INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at)
    SELECT ?, ?, ?, 'ATTEMPT', ? WHERE
    (SELECT COUNT(*) FROM provision_events WHERE actor_uid=? AND event_type='ATTEMPT' AND created_at>=?) < 5`)
    .bind(crypto.randomUUID(),customer,customer,now,customer,now-minute).run();
  if (!attempt.meta.changes) return c.json({error:'Rate limit'},429);
  const credential=randomToken(), expiresAt=now+24*60*minute, claimId=crypto.randomUUID();
  const [claim] = await db.batch([
    db.prepare(`UPDATE provision_grants SET used_at=?, claim_id=? WHERE token_hash=? AND customer_id=?
      AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?
      AND EXISTS (SELECT 1 FROM auth_epoch_state WHERE id=1 AND frozen=0)`)
      .bind(now,claimId,await digest(token),customer,now),
    db.prepare(`INSERT INTO provisioned_customer_credentials(key_hash,customer_id,created_at,expires_at,grant_id)
      SELECT ?, customer_id, ?, ?, grant_id FROM provision_grants WHERE claim_id=?`)
      .bind(await digest(credential),now,expiresAt,claimId),
    db.prepare(`INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at)
      SELECT ?, ?, ?, 'REDEEMED', ? FROM provision_grants WHERE claim_id=?`)
      .bind(crypto.randomUUID(),customer,customer,now,claimId)
  ]);
  if (!claim.meta.changes) return c.json({error:'Grant unavailable'},403);
  return c.json({customerCredential:credential,expiresAt},201);
});

provisioningApi.post('/revoke',async c => {
  const admin=await verifiedActor(c,true);
  if (!admin) return c.json({error:'Access denied'},403);
  const target=(await smallJson(c))?.customerId;
  if (typeof target !== 'string' || !uidPattern.test(target)) return c.json({error:'Invalid request'},400);
  const now=Date.now(), db=c.env.DB!;
  await db.batch([
    db.prepare('UPDATE provision_grants SET revoked_at=? WHERE customer_id=? AND revoked_at IS NULL').bind(now,target),
    db.prepare('UPDATE provisioned_customer_credentials SET revoked_at=? WHERE customer_id=? AND revoked_at IS NULL').bind(now,target),
    db.prepare("INSERT INTO provision_events VALUES (?, ?, ?, 'REVOKED', ?)").bind(crypto.randomUUID(),admin,target,now)
  ]);
  return c.json({revoked:true});
});
