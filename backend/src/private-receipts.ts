import { Hono } from 'hono';
import { createGoogleJwksSource, verifyFirebaseIdToken } from './firebase-id-token';
import { consumeReceiptUploadQuota } from './receipt-quota';
import { preparePrivateReceipt, type ReceiptProcessor } from './receipt-preparation';
import { isBoundedBaselineJpeg } from './jpeg-preflight';
import { attestStoredReceipt, type TrustedFirestoreBindings } from './trusted-firestore';

export interface ReceiptBindings extends TrustedFirestoreBindings {
  RECEIPTS?: R2Bucket;
  RECEIPT_PROCESSOR?: ReceiptProcessor;
  DB?: D1Database;
  RECEIPTS_ENABLED?: string;
  FIREBASE_PROJECT_ID?: string;
  FIRESTORE_DATABASE_ID?: string;
}

const maxBytes = 255000;
const id = /^[A-Za-z0-9_-]{1,128}$/;
const hashPattern = /^[a-f0-9]{64}$/;

type Fields = Record<string, { stringValue?: string; booleanValue?: boolean; integerValue?: string }>;

export function firebaseBearer(header: string | undefined, project: string): string | null {
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header ?? '');
  if (!match || match[1].length > 8192) return null;
  // Reject obviously wrong-project tokens before signature verification.
  try {
    const raw = match[1].split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(raw));
    return claims.aud === project && claims.iss === 'https://securetoken.google.com/' + project
      ? match[1] : null;
  } catch { return null; }
}

type ReceiptIdentity = { token: string; uid: string };

export type ReceiptEnv<T extends ReceiptBindings = ReceiptBindings> = {
  Bindings: T;
  Variables: { receiptIdentity?: ReceiptIdentity };
};

const receiptJwks = createGoogleJwksSource();

export async function verifyReceiptBearer(header: string | undefined, projectId: string): Promise<ReceiptIdentity | null> {
  const token = firebaseBearer(header, projectId);
  if (!token) return null;
  const identity = await verifyFirebaseIdToken(token, {projectId, jwks:receiptJwks});
  return identity ? {token, uid:identity.uid} : null;
}

export async function firestoreFields(env: ReceiptBindings, token: string, path: string): Promise<Fields | null> {
  const response = await fetch(
    'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID!) +
    '/databases/' + encodeURIComponent(env.FIRESTORE_DATABASE_ID!) + '/documents/' + path,
    {headers:{Authorization:'Bearer ' + token,'Cache-Control':'no-store'}, redirect:'error'}
  );
  if (!response.ok) return null;
  const body = await response.json<{fields?: Fields}>();
  return body.fields ?? null;
}

async function digest(bytes: Uint8Array): Promise<string> {
  const input = new Uint8Array(bytes);
  const hash = await crypto.subtle.digest('SHA-256', input.buffer);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join('');
}

async function boundedBody(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array | null> {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return bytes;
}

export const receiptApi = new Hono<ReceiptEnv>();
receiptApi.onError((_error,c) => c.json({error:'Service unavailable'},503));
receiptApi.use('*', async (c,next) => {
  c.header('Cache-Control','private, no-store');
  c.header('X-Content-Type-Options','nosniff');
  if (c.env.RECEIPTS_ENABLED !== 'true' || !c.env.RECEIPTS ||
      !c.env.FIREBASE_PROJECT_ID || !c.env.FIRESTORE_DATABASE_ID) return c.json({error:'Unavailable'},503);
  try { await next(); } catch { return c.json({error:'Receipt service unavailable'},503); }
});

receiptApi.put('/:uid/:tx', async c => {
  const {uid,tx} = c.req.param();
  if (!id.test(uid) || !id.test(tx)) return c.json({error:'Invalid reference'},400);
  const identity = c.get('receiptIdentity') ??
    await verifyReceiptBearer(c.req.header('Authorization'),c.env.FIREBASE_PROJECT_ID!);
  if (!identity) return c.json({error:'Sign in required'},401);
  const {token} = identity;
  if (identity.uid !== uid) return c.json({error:'Access denied'},403);
  // Owner-only Firestore rule and a server-provisioned uploader grant.
  const grant = await firestoreFields(c.env,token,'receipt_uploaders/'+uid);
  if (grant?.enabled?.booleanValue !== true) return c.json({error:'Access denied'},403);
  const mime = c.req.header('Content-Type');
  if (mime !== 'image/jpeg') return c.json({error:'Unsupported media'},415);
  if (!c.env.DB || !c.env.FIRESTORE_TOKEN_BROKER || !c.env.RECEIPT_PROCESSOR) return c.json({error:'Upload service unavailable'},503);
  if (!await consumeReceiptUploadQuota(c.env.DB,uid)) {
    return c.json({error:'Upload limit reached'},429);
  }
  const input = await boundedBody(c.req.raw.body);
  if (!input || !isBoundedBaselineJpeg(input))
    return c.json({error:'Invalid image'},400);
  const inputSha256 = await digest(input);
  const claimedHash = c.req.header('X-Receipt-Input-SHA256');
  if (claimedHash !== undefined && claimedHash !== inputSha256)
    return c.json({error:'Receipt input digest mismatch'},400);
  const storagePath = 'receipts/'+uid+'/'+tx+'/slip.jpg';
  const bucket = c.env.RECEIPTS!;
  if (!await bucket.head(storagePath)) {
    const prepared = await preparePrivateReceipt(input,c.env.RECEIPT_PROCESSOR);
    await bucket.put(storagePath,prepared.bytes,{
      onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/jpeg'},
      customMetadata:{sha256:prepared.sha256,inputSha256,preparation:'v1'}
    });
  }
  // Always verify the winning object, including concurrent create and retry.
  const object = await bucket.get(storagePath);
  const sha256 = object?.customMetadata?.sha256 ?? '';
  if (!object || object.customMetadata?.preparation !== 'v1' ||
      object.customMetadata?.inputSha256 !== inputSha256 || !hashPattern.test(sha256))
    return c.json({error:'Receipt conflict'},409);
  const stored = await boundedBody(object.body);
  if (!stored || stored.length !== object.size || !isBoundedBaselineJpeg(stored) || await digest(stored) !== sha256)
    return c.json({error:'Receipt conflict'},409);
  const currentGrant = await firestoreFields(c.env,token,'receipt_uploaders/'+uid);
  if (currentGrant?.enabled?.booleanValue !== true) return c.json({error:'Access denied'},403);
  await attestStoredReceipt(c.env,uid,tx,storagePath,sha256,stored.length);
  return c.json({storagePath,sizeBytes:stored.length,sha256,inputSha256});
});

receiptApi.get('/:uid/:tx', async c => {
  const {uid,tx} = c.req.param();
  if (!id.test(uid) || !id.test(tx)) return c.json({error:'Invalid reference'},400);
  const identity = c.get('receiptIdentity') ??
    await verifyReceiptBearer(c.req.header('Authorization'),c.env.FIREBASE_PROJECT_ID!);
  if (!identity) return c.json({error:'Sign in required'},401);
  const {token} = identity;
  // Firestore evaluates current transaction owner or UID-based admin membership.
  const fields = await firestoreFields(c.env,token,'transactions/'+tx);
  const storagePath = 'receipts/'+uid+'/'+tx+'/slip.jpg';
  const size = Number(fields?.receiptSizeBytes?.integerValue);
  const hash = fields?.receiptSha256?.stringValue ?? '';
  if (fields?.userId?.stringValue !== uid || fields?.receiptStoragePath?.stringValue !== storagePath ||
      fields?.receiptMimeType?.stringValue !== 'image/jpeg' ||
      !Number.isSafeInteger(size) || size < 4 || size > maxBytes || !hashPattern.test(hash))
    return c.json({error:'Receipt unavailable'},404);
  const object = await c.env.RECEIPTS!.get(storagePath);
  if (!object || object.size !== size || object.customMetadata?.sha256 !== hash)
    return c.json({error:'Receipt unavailable'},404);
  // Recompute the content digest before returning any bytes, not just the stored
  // custom metadata. Buffering is bounded by the validated maximum receipt size.
  const bytes = await boundedBody(object.body);
  if (!bytes || bytes.length !== size || await digest(bytes) !== hash)
    return c.json({error:'Receipt unavailable'},404);
  // Check current authorization and immutable metadata again after the object read.
  const latest = await firestoreFields(c.env,token,'transactions/'+tx);
  if (latest?.userId?.stringValue !== uid || latest?.receiptStoragePath?.stringValue !== storagePath ||
      latest?.receiptMimeType?.stringValue !== 'image/jpeg' ||
      latest?.receiptSizeBytes?.integerValue !== fields?.receiptSizeBytes?.integerValue ||
      latest?.receiptSha256?.stringValue !== hash)
    return c.json({error:'Receipt unavailable'},404);
  return new Response(new Uint8Array(bytes).buffer,{headers:{
    'Content-Type':'image/jpeg','Content-Length':String(size),
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'
  }});
});
