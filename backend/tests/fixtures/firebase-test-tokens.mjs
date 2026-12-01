// Synthetic Firebase ID token signer for tests only. Generates an ephemeral RSA key pair;
// never a real Google key, never a production credential.
import { generateKeyPairSync, createSign } from 'node:crypto';

const b64url = (input) => Buffer.from(input).toString('base64url');

export function createTestFirebaseSigner(kid = `test-kid-${Math.random().toString(36).slice(2)}`) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return {
    kid,
    jwk,
    jwks: () => ({ keys: [jwk] }),
    /** Signs an RS256 JWT. `key` may be another signer's private key to forge tokens. */
    sign(claims, { header = {}, key = privateKey, kidOverride } = {}) {
      const h = b64url(JSON.stringify({ alg: 'RS256', kid: kidOverride ?? kid, typ: 'JWT', ...header }));
      const p = b64url(JSON.stringify(claims));
      const signer = createSign('RSA-SHA256');
      signer.update(`${h}.${p}`);
      signer.end();
      return `${h}.${p}.${signer.sign(key).toString('base64url')}`;
    },
  };
}

export function validClaims(project, uid, nowMs = Date.now()) {
  const t = Math.floor(nowMs / 1000);
  return {
    aud: project,
    iss: `https://securetoken.google.com/${project}`,
    sub: uid,
    user_id: uid,
    iat: t,
    exp: t + 3600,
    auth_time: t,
    firebase: { sign_in_provider: 'password' },
  };
}

export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/** Synthetic helpers: read the uid claim of a test token, and answer accounts:lookup for it. */
export function uidOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub;
}
export function identityLookupResponse(init) {
  const idToken = JSON.parse(init.body).idToken;
  return Response.json({ users: [{ localId: uidOf(idToken), validSince: '0' }] });
}
