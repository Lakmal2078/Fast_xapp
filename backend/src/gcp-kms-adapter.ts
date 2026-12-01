import type { ProtectedKeyDependencies } from './protected-key-adapter';
import type { WithdrawalDecryptionDependencies } from './withdrawal-decryption';

export interface GcpKmsConfig {
  /** Expected resource prefix, e.g. projects/prime-rainfall-481300-s8/locations/asia-south1/keyRings/fastcash/cryptoKeys/withdrawal */
  expectedKeyPrefix: string;
  accessTokenProvider: () => Promise<string>;
  /** Expected RSA modulus size in bits (defaults to 3072 for RSA_DECRYPT_OAEP_3072_SHA256). */
  expectedModulusBits?: 2048 | 3072 | 4096;
  /** Network timeout in milliseconds (defaults to 5000 ms). */
  timeoutMs?: number;
}

const KMS_VERSION_PATTERN =
  /^projects\/[a-z0-9-]{4,64}\/locations\/[a-z0-9-]{2,32}\/keyRings\/[A-Za-z0-9_-]{1,63}\/cryptoKeys\/[A-Za-z0-9_-]{1,63}\/cryptoKeyVersions\/[A-Za-z0-9_-]{1,63}$/;

const MAX_KMS_RESPONSE_BYTES = 4096;

// Castagnoli (CRC32C) lookup table for Google Cloud KMS integrity verification.
const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32c(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32C_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(10);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(encoded: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error('Invalid base64 encoding');
  }
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Creates a Google Cloud KMS asymmetricDecrypt function compatible with ProtectedKeyDependencies.decrypt.
 * Enforces pinned CryptoKeyVersion, RSA modulus size, CRC32C ciphertext/plaintext integrity, and bounded timeouts.
 * Note: JavaScript strings (such as JSON response fields) are immutable and cannot be zeroized in-place;
 * all mutable Uint8Array DEK buffers are zeroized in finally blocks.
 */
export function createGcpKmsDecrypter(
  config: GcpKmsConfig
): ProtectedKeyDependencies['decrypt'] {
  if (!config.expectedKeyPrefix || !config.expectedKeyPrefix.startsWith('projects/')) {
    throw new Error('Invalid GCP KMS key prefix');
  }
  const expectedModulusBits = config.expectedModulusBits ?? 3072;
  const expectedWrappedBytes = expectedModulusBits / 8;
  const timeoutMs = config.timeoutMs ?? 5000;
  const normalizedPrefix = config.expectedKeyPrefix.replace(/\/+$/, '') + '/cryptoKeyVersions/';

  return async (
    version: string,
    algorithm: 'RSA_OAEP_SHA256',
    ciphertext: Uint8Array
  ): Promise<Uint8Array> => {
    if (algorithm !== 'RSA_OAEP_SHA256') {
      throw new Error('Unsupported KMS algorithm');
    }
    if (!KMS_VERSION_PATTERN.test(version) || !version.startsWith(normalizedPrefix)) {
      throw new Error('Untrusted KMS key version');
    }
    if (!(ciphertext instanceof Uint8Array) || ciphertext.length !== expectedWrappedBytes) {
      throw new Error('Invalid wrapped key size');
    }

    const token = await config.accessTokenProvider();
    if (!token) throw new Error('Missing KMS access token');

    const ciphertextCrc32c = crc32c(ciphertext);
    const response = await fetch(
      `https://cloudkms.googleapis.com/v1/${version}:asymmetricDecrypt`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
        body: JSON.stringify({
          ciphertext: toBase64(ciphertext),
          ciphertextCrc32c,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!response.ok) {
      throw new Error('KMS decrypt failed');
    }

    const rawText = await response.text();
    if (rawText.length > MAX_KMS_RESPONSE_BYTES) {
      throw new Error('KMS response oversized');
    }

    const payload = JSON.parse(rawText) as {
      plaintext?: string;
      plaintextCrc32c?: string;
      verifiedCiphertextCrc32c?: boolean;
    };

    if (payload.verifiedCiphertextCrc32c !== true) {
      throw new Error('KMS ciphertext integrity check failed');
    }
    if (typeof payload.plaintext !== 'string' || !payload.plaintext || typeof payload.plaintextCrc32c !== 'string') {
      throw new Error('Missing KMS plaintext or CRC32C');
    }

    let decoded: Uint8Array | undefined;
    try {
      decoded = fromBase64(payload.plaintext);
      if (decoded.length !== 32) {
        throw new Error('Invalid DEK length');
      }
      if (crc32c(decoded) !== payload.plaintextCrc32c) {
        throw new Error('KMS plaintext CRC32C mismatch');
      }
      return new Uint8Array(decoded);
    } finally {
      decoded?.fill(0);
    }
  };
}

/**
 * Durable D1 audit sink for withdrawal decryption attempts (ATTEMPT/SUCCESS/DENIED/FAILED).
 * Never persists plaintext codes or key material.
 */
export function createD1DecryptionAuditSink(
  db: D1Database,
  clock: () => number = Date.now
): WithdrawalDecryptionDependencies['audit'] {
  return async (event) => {
    const result = await db
      .prepare(
        'INSERT INTO withdrawal_decryption_audit(audit_id, actor_uid, transaction_id, outcome, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(crypto.randomUUID(), event.actorUid, event.transactionId, event.outcome, clock())
      .run();
    if (!result.success) {
      throw new Error('Decryption audit write failed');
    }
  };
}
