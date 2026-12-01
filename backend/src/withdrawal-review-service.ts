// Private service composition only. No public route, credentials or deployment.
// A trusted operator workflow may call this function after explicit approval.
import { createGoogleJwksSource, verifyFirebaseIdToken, isTokenStillValid, type JwksSource } from './firebase-id-token';
import { createGcpKmsDecrypter, createD1DecryptionAuditSink, type GcpKmsConfig } from './gcp-kms-adapter';
import { createProtectedKeyUnwrapper, type ProtectedKeyRecord } from './protected-key-adapter';
import { decryptWithdrawalForAdmin, type StoredWithdrawalEnvelope } from './withdrawal-decryption';
import { createD1RateLimiter } from './distributed-rate-limiter';
import { MAX_WITHDRAWAL_RETENTION_MS, withdrawalExpiresAt } from './withdrawal-retention';
import { emitPrivateReviewSignal, type PrivateReviewSignal, type PrivateReviewSignalSink } from './operational-alerts';

type Field = {stringValue?: string; booleanValue?: boolean; integerValue?: string; timestampValue?: string};
type Document = {name: string; fields: Record<string, Field>};
const id = /^[A-Za-z0-9_-]{1,128}$/;
const identifier = /^[A-Za-z0-9_-]{1,128}$/;
const value = (d: Document, key: string) => d.fields[key];
const text = (d: Document, key: string) => value(d,key)?.stringValue ?? '';
const integer = (d: Document, key: string) => {
  const v = value(d,key)?.integerValue;
  return typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
};
const timestamp = (d: Document, key: string) => Date.parse(value(d,key)?.timestampValue ?? '');

export interface WithdrawalReviewConfig {
  projectId: string;
  databaseId: string;
  firestoreAccessToken: () => Promise<string>;
  webApiKey: string;
  kms: GcpKmsConfig;
  /** Independent deployment allowlist: keyId -> immutable KMS version. */
  allowedVersions: Readonly<Record<string,string>>;
  /** Explicitly approved retention, capped at 24 hours in this implementation. */
  retentionMs: number;
  /** Separate protected D1 audit and rate-limit database; requires migrations 005 and 007. */
  auditDb: D1Database;
  jwks?: JwksSource;
  clock?: () => number;
  signalSink?: PrivateReviewSignalSink;
}

export function createWithdrawalReviewService(config: WithdrawalReviewConfig) {
  if (!identifier.test(config.projectId) ||
      !(identifier.test(config.databaseId) || config.databaseId === '(default)') ||
      !config.webApiKey || !Number.isSafeInteger(config.retentionMs) ||
      config.retentionMs < 1 || config.retentionMs > MAX_WITHDRAWAL_RETENTION_MS ||
      !config.auditDb || Object.keys(config.allowedVersions ?? {}).length === 0)
    throw new Error('Invalid withdrawal review configuration');
  const clock = config.clock ?? Date.now;
  const jwks = config.jwks ?? createGoogleJwksSource();
  const root = 'projects/'+config.projectId+'/databases/'+config.databaseId+'/documents';
  const base = 'https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(config.projectId)+
    '/databases/'+encodeURIComponent(config.databaseId)+'/documents';
  const retentionMs = config.retentionMs;
  const sink = config.signalSink;
  const signal = (code: PrivateReviewSignal) => emitPrivateReviewSignal(sink,code);
  const auditSink = createD1DecryptionAuditSink(config.auditDb, clock);
  const audit: typeof auditSink = async event => {
    try { await auditSink(event); } catch (error) { signal('AUDIT_FAILURE'); throw error; }
  };
  const pinnedVersions = Object.freeze({...config.allowedVersions});
  const kmsDecrypt = createGcpKmsDecrypter(config.kms);
  const limiter = createD1RateLimiter(config.auditDb,{clock});

  async function read(path: string): Promise<Document | null> {
    const token = await config.firestoreAccessToken();
    if (!token || /\s/.test(token) || token.length > 8192) throw new Error('Review unavailable');
    const res = await fetch(base+'/'+path,{method:'GET',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Cache-Control':'no-store'},
      signal:AbortSignal.timeout(5000)});
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Review unavailable');
    const raw = await res.text();
    if (raw.length > 32768) throw new Error('Review unavailable');
    const doc = JSON.parse(raw) as Document;
    if (doc.name !== root+'/'+path || !doc.fields || typeof doc.fields !== 'object')
      throw new Error('Review unavailable');
    return doc;
  }

  async function readEnvelope(tx: string): Promise<StoredWithdrawalEnvelope | null> {
    if (!id.test(tx)) return null;
    const [parent, envelope] = await Promise.all([read('transactions/'+tx),read('transactions/'+tx+'/private/withdrawal')]);
    if (!parent || !envelope || text(parent,'type') !== 'WITHDRAWAL' ||
        value(parent,'encryptedWithdrawal')?.booleanValue !== true ||
        !['PENDING','PROCESSING'].includes(text(parent,'status'))) return null;
    const ownerUid = text(parent,'userId'), created = timestamp(parent,'createdAt');
    if (!id.test(ownerUid) || !Number.isSafeInteger(created) || created > clock() ||
        timestamp(envelope,'createdAt') !== created) return null;
    const version = integer(envelope,'version'), keyId = text(envelope,'keyId');
    const wrappedKey = text(envelope,'wrappedKey'), nonce = text(envelope,'nonce'), ciphertext = text(envelope,'ciphertext');
    const expiresAt = withdrawalExpiresAt(created,retentionMs,clock());
    if (version !== 1 || typeof keyId !== 'string' || !id.test(keyId) ||
        typeof wrappedKey !== 'string' || typeof nonce !== 'string' || typeof ciphertext !== 'string' ||
        !/^[A-Za-z0-9_-]{342,683}$/.test(wrappedKey) ||
        !/^[A-Za-z0-9_-]{16}$/.test(nonce) ||
        !/^[A-Za-z0-9_-]{23,706}$/.test(ciphertext) ||
        expiresAt === null || clock() >= expiresAt) return null;
    return {ownerUid,transactionId:tx,version,keyId,wrappedKey,nonce,ciphertext,expiresAt};
  }

  const unwrap = createProtectedKeyUnwrapper({
    allowedVersions:pinnedVersions,now:clock,
    async decrypt(version,algorithm,wrappedKey) {
      try { return await kmsDecrypt(version,algorithm,wrappedKey); }
      catch (error) { signal('KMS_FAILURE'); throw error; }
    },
    async lookup(keyId): Promise<ProtectedKeyRecord | null> {
      if (!id.test(keyId)) return null;
      const doc = await read('withdrawal_key_versions/'+keyId);
      if (!doc || text(doc,'keyId') !== keyId) return null;
      const state = text(doc,'state'), modulusBits = integer(doc,'modulusBits');
      if ((state !== 'ACTIVE' && state !== 'DECRYPT_ONLY') ||
          (modulusBits !== 2048 && modulusBits !== 3072 && modulusBits !== 4096)) return null;
      return {keyId,state,modulusBits,providerKeyVersion:text(doc,'providerKeyVersion'),
        decryptUntil:timestamp(doc,'decryptUntil')};
    }
  });

  // Only a trusted server-side consumer may receive the mutable buffer.
  // Never return plaintext in HTTP JSON, logs, Firestore, or Android.
  return async function review(idToken: string, transactionId: string,
      consume: (secret: Uint8Array, signal: AbortSignal) => Promise<void>,
      cancellation?: AbortSignal): Promise<void> {
    let secret: Uint8Array | undefined;
    const lease = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let actorUid: string | undefined;
    let active = true;
    const revoke = () => { secret?.fill(0); lease.abort(); };
    const cancelled = new Promise<never>((_,reject) => {
      lease.signal.addEventListener('abort',() => reject(new Error('Review cancelled')),{once:true});
    });
    // Cancellation may happen before plaintext exists or the race is attached.
    void cancelled.catch(() => {});
    cancellation?.addEventListener('abort',revoke,{once:true});
    if (cancellation?.aborted) revoke();
    const reviewed: { envelope?: StoredWithdrawalEnvelope | null } = {};
    try {
      lease.signal.throwIfAborted();
      if (!id.test(transactionId) || typeof consume !== 'function') throw new Error();
      const identity = await verifyFirebaseIdToken(idToken,{projectId:config.projectId,jwks,now:clock,maxAuthAgeSeconds:900});
      if (!identity) { signal('REVIEW_DENIED'); throw new Error(); }
      actorUid = identity.uid;
      const authorized = async (uid: string) => {
        if (typeof uid !== 'string' || !id.test(uid) || uid !== identity.uid || !Number.isFinite(identity.authTime) ||
            !await isTokenStillValid(idToken,uid,identity.authTime,{
              apiKey:config.webApiKey,
              fetchImpl:(request,init)=>fetch(request,{...init,signal:AbortSignal.timeout(5000)})
            }) ||
            clock()/1000-identity.authTime > 900) return false;
        const [admin, reviewer] = await Promise.all([read('admins/'+uid),read('withdrawal_reviewers/'+uid)]);
        const adminDisabled = admin && value(admin,'disabled');
        return !lease.signal.aborted && !!admin && text(admin,'role') === 'admin' &&
          (!adminDisabled || adminDisabled.booleanValue === false) && !!reviewer &&
          value(reviewer,'enabled')?.booleanValue === true;
      };
      if (!await authorized(identity.uid)) {
        signal('REVIEW_DENIED');
        await audit({actorUid:identity.uid,transactionId,outcome:'DENIED'}); throw new Error();
      }
      if (!(await limiter.checkRateLimit('withdrawal-review:'+identity.uid,identity.uid,5)).allowed) {
        signal('RATE_LIMIT_DENIED');
        await audit({actorUid:identity.uid,transactionId,outcome:'DENIED'}); throw new Error();
      }
      secret = await decryptWithdrawalForAdmin(identity.uid,transactionId,{
        isAuthorizedAdmin:authorized,
        readEnvelope:async tx => (reviewed.envelope = await readEnvelope(tx)),
        unwrapDataKey:unwrap,audit
      },clock(),clock);
      const original = reviewed.envelope;
      if (!original) throw new Error();
      const recheck = async () => {
        lease.signal.throwIfAborted();
        const [latest,member,key] = await Promise.all([
          readEnvelope(transactionId), authorized(identity.uid),
          read('withdrawal_key_versions/'+original.keyId)
        ]);
        if (!latest || !member || !key ||
            text(key,'keyId') !== original.keyId ||
            text(key,'providerKeyVersion') !== pinnedVersions[original.keyId] ||
            !['ACTIVE','DECRYPT_ONLY'].includes(text(key,'state')) ||
            !(timestamp(key,'decryptUntil') > clock()) ||
            (Object.keys(original) as (keyof StoredWithdrawalEnvelope)[]).some(k => original[k] !== latest[k]) ||
            clock() >= original.expiresAt) throw new Error();
        lease.signal.throwIfAborted();
      };
      await recheck();
      const monitor = () => {
        if (!active || lease.signal.aborted) return;
        timer = setTimeout(() => {
          void recheck().then(monitor,revoke);
        }, Math.max(0,Math.min(1000,original.expiresAt-clock())));
      };
      deadline = setTimeout(revoke,Math.max(0,original.expiresAt-clock()));
      monitor();
      await Promise.race([consume(secret,lease.signal),cancelled]);
      await recheck();
    } catch {
      if (secret && actorUid) {
        revoke();
        try { await audit({actorUid,transactionId,outcome:'FAILED'}); } catch { /* audit failure already signalled */ }
      }
      signal('REVIEW_ABORTED');
      throw new Error('Withdrawal review unavailable');
    } finally {
      active = false;
      clearTimeout(timer);
      clearTimeout(deadline);
      cancellation?.removeEventListener('abort',revoke);
      revoke();
    }
  };
}

// Unmounted private operator composition: the trusted consumer is bound once,
// not supplied by an HTTP caller. Its implementation and runtime must be
// independently approved; a callback cannot technically prevent copying.
export function createPrivateWithdrawalOperator(
  config: WithdrawalReviewConfig,
  trustedConsumer: (transactionId: string, secret: Uint8Array, signal: AbortSignal) => Promise<void>
) {
  if (typeof trustedConsumer !== 'function') throw new Error('Invalid private consumer');
  const review = createWithdrawalReviewService(config);
  return async (idToken: string, transactionId: string, cancellation?: AbortSignal): Promise<void> => {
    await review(idToken, transactionId, (secret,signal) => trustedConsumer(transactionId, secret, signal), cancellation);
  };
}
