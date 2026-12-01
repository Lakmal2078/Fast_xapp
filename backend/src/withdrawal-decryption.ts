// Trusted service contract only: deliberately not mounted on the public Worker.
// The adapters must use current named-database RBAC, durable audit storage and
// protected key management. No private keys or plaintext in Firestore/Worker logs.
export interface StoredWithdrawalEnvelope {
  ownerUid: string;
  transactionId: string;
  version: number;
  keyId: string;
  wrappedKey: string;
  nonce: string;
  ciphertext: string;
  expiresAt: number;
}
export interface WithdrawalDecryptionDependencies {
  isAuthorizedAdmin(actorUid: string): Promise<boolean>;
  readEnvelope(transactionId: string): Promise<StoredWithdrawalEnvelope | null>;
  unwrapDataKey(keyId: string, wrappedKey: Uint8Array): Promise<Uint8Array>;
  audit(event: {actorUid: string; transactionId: string; outcome: 'ATTEMPT'|'SUCCESS'|'DENIED'|'FAILED'}): Promise<void>;
}
const id = /^[A-Za-z0-9_-]{1,128}$/;
const decode = (value: string, max: number) => {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > max) throw new Error('Invalid envelope');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
};
export async function decryptWithdrawalForAdmin(
  actorUid: string, transactionId: string, deps: WithdrawalDecryptionDependencies, now = Date.now(), clock: () => number = Date.now
): Promise<Uint8Array> {
  if (!id.test(actorUid) || !id.test(transactionId)) throw new Error('Access denied');
  const audit = (outcome: 'ATTEMPT'|'SUCCESS'|'DENIED'|'FAILED') =>
    deps.audit({actorUid,transactionId,outcome});
  if (!await deps.isAuthorizedAdmin(actorUid)) {
    await audit('DENIED');
    throw new Error('Access denied');
  }
  await audit('ATTEMPT');
  let dataKey: Uint8Array | undefined;
  let plaintext: Uint8Array | undefined;
  try {
    const record = await deps.readEnvelope(transactionId);
    if (!record || record.transactionId !== transactionId || !id.test(record.ownerUid) ||
        !id.test(record.keyId) || record.version !== 1 || !Number.isSafeInteger(record.expiresAt) ||
        record.expiresAt <= now) throw new Error('Unavailable');
    const nonce = decode(record.nonce,16);
    const ciphertext = decode(record.ciphertext,706);
    const wrapped = decode(record.wrappedKey,683);
    if (nonce.length !== 12 || ciphertext.length < 17 || wrapped.length < 256) throw new Error('Invalid envelope');
    dataKey = await deps.unwrapDataKey(record.keyId,wrapped);
    if (dataKey.length !== 32) throw new Error('Invalid data key');
    const key = await crypto.subtle.importKey('raw',new Uint8Array(dataKey).buffer,'AES-GCM',false,['decrypt']);
    const aad = new TextEncoder().encode('fastcash-withdrawal-v1\n'+record.keyId+'\n'+record.ownerUid+'\n'+transactionId);
    plaintext = new Uint8Array(await crypto.subtle.decrypt(
      {name:'AES-GCM',iv:nonce,additionalData:aad,tagLength:128},key,ciphertext));
    if (plaintext.length > 512) throw new Error('Invalid plaintext');
    // Recheck membership before releasing data and require a successful audit.
    if (!await deps.isAuthorizedAdmin(actorUid) || record.expiresAt <= clock())
      throw new Error('Access denied');
    await audit('SUCCESS');
    if (record.expiresAt <= clock()) throw new Error('Unavailable');
    const result = plaintext;
    plaintext = undefined; // caller must clear its buffer after authorized use
    return result;
  } catch {
    await audit('FAILED');
    throw new Error('Withdrawal review unavailable');
  } finally {
    dataKey?.fill(0);
    plaintext?.fill(0);
  }
}
