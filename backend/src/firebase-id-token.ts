// Local Firebase ID token verification (Task 7).
// Verifies the RS256 signature against Google's securetoken JWKS and enforces
// issuer, audience, subject, lifetime, auth freshness and provider checks.
// Fails closed: every defect returns null and never reveals which check failed.

export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface Jwk {
  kty?: string;
  kid?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
}

/** Returns trusted RSA keys; forceRefresh bypasses the cache (used once for unknown kid). */
export type JwksSource = (forceRefresh: boolean) => Promise<Jwk[]>;

export interface VerifyOptions {
  projectId: string;
  jwks: JwksSource;
  now?: () => number;
  /** Max seconds since the user's last interactive sign-in (auth_time). Omit for no bound. */
  maxAuthAgeSeconds?: number;
}

export interface VerifiedIdentity {
  uid: string;
  authTime: number;
  issuedAt: number;
}

const MAX_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SECONDS = 60;
const MAX_LIFETIME_SECONDS = 3600;
const MIN_FORCED_REFRESH_MS = 30_000;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const UID_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;
const KID_SHAPE = /^[A-Za-z0-9_.-]{1,256}$/;

function base64UrlToBytes(segment: string): Uint8Array {
  const pad = (4 - (segment.length % 4)) % 4;
  const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function decodeJsonObject(segment: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function importRsaVerifyKey(jwk: Jwk): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
}

/**
 * Returns the cryptographically authenticated uid, or null for any invalid token.
 * The uid is taken only from a verified token; caller-supplied identifiers are never trusted.
 */
export async function verifyFirebaseIdToken(
  token: unknown,
  options: VerifyOptions
): Promise<VerifiedIdentity | null> {
  try {
    if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH || !TOKEN_SHAPE.test(token)) {
      return null;
    }
    const [headerSegment, payloadSegment, signatureSegment] = token.split('.');
    const header = decodeJsonObject(headerSegment);
    const claims = decodeJsonObject(payloadSegment);
    if (!header || !claims) return null;
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !KID_SHAPE.test(header.kid)) {
      return null;
    }

    const nowSeconds = Math.floor((options.now ?? Date.now)() / 1000);
    if (claims.aud !== options.projectId) return null;
    if (claims.iss !== `https://securetoken.google.com/${options.projectId}`) return null;

    const uid = claims.sub;
    if (typeof uid !== 'string' || !UID_SHAPE.test(uid)) return null;
    if (claims.user_id !== undefined && claims.user_id !== uid) return null;

    const iat = claims.iat;
    const exp = claims.exp;
    const authTime = claims.auth_time;
    if (typeof iat !== 'number' || typeof exp !== 'number' || typeof authTime !== 'number') return null;
    if (!Number.isFinite(iat) || !Number.isFinite(exp) || !Number.isFinite(authTime)) return null;
    if (iat > nowSeconds + CLOCK_SKEW_SECONDS) return null;
    if (exp <= nowSeconds || exp - iat > MAX_LIFETIME_SECONDS + CLOCK_SKEW_SECONDS) return null;
    if (authTime > nowSeconds + CLOCK_SKEW_SECONDS || authTime > iat + CLOCK_SKEW_SECONDS) return null;
    if (options.maxAuthAgeSeconds !== undefined && nowSeconds - authTime > options.maxAuthAgeSeconds) {
      return null;
    }

    const firebase = claims.firebase;
    if (!firebase || typeof firebase !== 'object') return null;
    const provider = (firebase as Record<string, unknown>).sign_in_provider;
    if (typeof provider !== 'string' || provider === 'anonymous') return null;

    let jwk = (await options.jwks(false)).find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) {
      jwk = (await options.jwks(true)).find((k) => k.kid === header.kid && k.kty === 'RSA');
    }
    if (!jwk) return null;

    const verified = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      await importRsaVerifyKey(jwk),
      base64UrlToBytes(signatureSegment),
      new TextEncoder().encode(`${headerSegment}.${payloadSegment}`)
    );
    return verified ? { uid, authTime, issuedAt: iat } : null;
  } catch {
    return null;
  }
}

/**
 * Caches Google's securetoken keys for one hour. A forced refresh (unknown kid) is allowed
 * at most once per 30 seconds, so forged kids cannot cause a fetch storm.
 * Fetch failures throw; verifyFirebaseIdToken turns them into a null (fail-closed) result.
 */
export function createGoogleJwksSource(
  options: { ttlMs?: number; now?: () => number } = {}
): JwksSource {
  const ttlMs = options.ttlMs ?? 60 * 60 * 1000;
  const now = options.now ?? Date.now;
  let cached: { keys: Jwk[]; expiresAt: number } | null = null;
  let lastFetchAt = 0;

  return async (forceRefresh: boolean): Promise<Jwk[]> => {
    if (cached && cached.expiresAt > now()) {
      if (!forceRefresh || now() - lastFetchAt < MIN_FORCED_REFRESH_MS) return cached.keys;
    }
    lastFetchAt = now();
    const response = await fetch(FIREBASE_JWKS_URL, {
      method: 'GET',
      redirect: 'error',
      headers: { 'Cache-Control': 'no-store' },
    });
    if (!response.ok) throw new Error('JWKS unavailable');
    const body = await response.json<{ keys?: Jwk[] }>();
    const keys = Array.isArray(body.keys) ? body.keys.filter((k) => k && k.kty === 'RSA') : [];
    cached = { keys, expiresAt: now() + ttlMs };
    return keys;
  };
}

/**
 * Live revocation check via Identity Toolkit accounts:lookup. Rejects disabled accounts,
 * sessions authenticated before the account's validSince (revoked sessions), and any localId mismatch.
 * Any lookup failure returns false (fail-closed).
 */
export async function isTokenStillValid(
  idToken: string,
  uid: string,
  authTime: number,
  options: { apiKey: string; fetchImpl?: typeof fetch }
): Promise<boolean> {
  try {
    if (!options.apiKey) return false;
    const response = await (options.fetchImpl ?? fetch)(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(options.apiKey)}`,
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!response.ok) return false;
    const body = await response.json<{ users?: Array<{ localId?: string; validSince?: string; disabled?: boolean }> }>();
    if (!Array.isArray(body.users) || body.users.length !== 1) return false;
    const user = body.users[0];
    if (!user || user.localId !== uid || (user.disabled !== undefined && user.disabled !== false)) return false;
    // Match Admin SDK session semantics: refreshing an ID token does not reset auth_time.
    if (typeof user.validSince !== 'string' || !/^\d+$/.test(user.validSince)) return false;
    const validSince = Number(user.validSince);
    return Number.isSafeInteger(validSince) && Number.isSafeInteger(authTime) && authTime >= validSince;
  } catch {
    return false;
  }
}
