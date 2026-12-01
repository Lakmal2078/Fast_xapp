// Internal adapter boundary. No network route, credentials or provider selection.
export interface ProtectedKeyRecord {
  keyId: string;
  providerKeyVersion: string;
  state: 'ACTIVE' | 'DECRYPT_ONLY' | 'REVOKED';
  modulusBits: 2048 | 3072 | 4096;
  decryptUntil: number;
}
export interface ProtectedKeyDependencies {
  lookup(keyId: string): Promise<ProtectedKeyRecord | null>;
  // Implement with authenticated provider SDK and a pinned immutable key version.
  // RSA-OAEP SHA-256 and MGF1 SHA-256, never downgrade or export private material.
  decrypt(version: string, algorithm: 'RSA_OAEP_SHA256', ciphertext: Uint8Array): Promise<Uint8Array>;
  now(): number;
  // Independently approved immutable versions, not values supplied by the registry.
  allowedVersions: Readonly<Record<string,string>>;
}
const validId = /^[A-Za-z0-9_-]{1,128}$/;
export function createProtectedKeyUnwrapper(deps: ProtectedKeyDependencies) {
  const allowed = new Map(Object.entries(deps.allowedVersions ?? {}));
  for (const [keyId,version] of allowed) {
    if (!validId.test(keyId) || typeof version !== 'string' || !version.trim() ||
        version.length > 512 || /[\s\x00-\x1f\x7f]/.test(version))
      throw new Error('Invalid protected key configuration');
  }
  return async (keyId: string, wrapped: Uint8Array): Promise<Uint8Array> => {
    if (!validId.test(keyId)) throw new Error('Key unavailable');
    let clear: Uint8Array | undefined;
    try {
      const record = await deps.lookup(keyId);
      const usable = (r: ProtectedKeyRecord | null): r is ProtectedKeyRecord =>
        !!r && r.keyId === keyId && ['ACTIVE','DECRYPT_ONLY'].includes(r.state) &&
        [2048,3072,4096].includes(r.modulusBits) && r.modulusBits / 8 === wrapped.length &&
        typeof r.providerKeyVersion === 'string' && r.providerKeyVersion.length > 0 &&
        r.providerKeyVersion.length <= 512 && allowed.get(keyId) === r.providerKeyVersion && Number.isSafeInteger(r.decryptUntil) &&
        r.decryptUntil > deps.now();
      if (!usable(record)) throw new Error('Key unavailable');
      const pinned = {...record};
      clear = await deps.decrypt(pinned.providerKeyVersion,'RSA_OAEP_SHA256',new Uint8Array(wrapped));
      const latest = await deps.lookup(keyId);
      if (!usable(latest) || latest.providerKeyVersion !== pinned.providerKeyVersion ||
          latest.modulusBits !== pinned.modulusBits || clear.length !== 32)
        throw new Error('Key unavailable');
      const result = new Uint8Array(clear);
      return result;
    } catch {
      throw new Error('Key unavailable');
    } finally { clear?.fill(0); }
  };
}
