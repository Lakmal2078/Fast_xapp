import type { TesterRevocationDependencies } from './staging-tester-revocation';
import { createGoogleJwksSource, isTokenStillValid, verifyFirebaseIdToken, type JwksSource } from './firebase-id-token';

// Admin privileged operations require a recent interactive sign-in (auth_time within 15 minutes).
const ADMIN_MAX_AUTH_AGE_SECONDS = 900;

export interface FirestoreRevocationConfig {
  projectId: string;
  databaseId?: string;
  accessTokenProvider: () => Promise<string>;
  db: D1Database;
  /** Firebase Web API key for the accounts:lookup revocation check (identifier, not a secret). */
  webApiKey: string;
  /** Trusted signing keys for ID token verification (defaults to Google securetoken JWKS). */
  jwks?: JwksSource;
}

interface FirestoreDoc {
  fields?: Record<string, { booleanValue?: boolean; stringValue?: string }>;
}

const VALID_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function createFirestoreRevocationAdapter(
  config: FirestoreRevocationConfig
): TesterRevocationDependencies {
  const databaseId = config.databaseId ?? '(default)';
  if (!config.projectId.trim() || !databaseId.trim() || !config.webApiKey?.trim()) {
    throw new Error('Invalid Firestore revocation configuration');
  }

  const jwks: JwksSource = config.jwks ?? createGoogleJwksSource();
  const basePath = `projects/${config.projectId}/databases/${databaseId}/documents`;
  const baseUrl =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}` +
    `/databases/${encodeURIComponent(databaseId)}/documents`;

  async function readDoc(docPath: string): Promise<{ exists: boolean; doc: FirestoreDoc | null }> {
    const token = await config.accessTokenProvider();
    if (!token) throw new Error('Missing access token');
    const res = await fetch(`${baseUrl}/${docPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
      },
      redirect: 'error',
    });
    if (res.status === 404) return { exists: false, doc: null };
    if (!res.ok) throw new Error(`Firestore read failed: ${res.status}`);
    const doc = await res.json<FirestoreDoc>();
    return { exists: true, doc };
  }

  return {
    db: config.db,

    /**
     * Verifies a Firebase ID token locally (RS256 signature, issuer, audience, lifetime,
     * auth freshness, provider) and returns the uid it proves, or null. Revocation uses
     * only this result as the actor identity.
     */
    async verifyActorToken(idToken: string): Promise<string | null> {
      const identity = await verifyFirebaseIdToken(idToken, {
        projectId: config.projectId,
        jwks,
        maxAuthAgeSeconds: ADMIN_MAX_AUTH_AGE_SECONDS,
      });
      if (!identity) return null;
      const live = await isTokenStillValid(idToken, identity.uid, identity.authTime, { apiKey: config.webApiKey });
      return live ? identity.uid : null;
    },

    /**
     * Confirms, against trusted Firestore documents read with the service token, that the
     * uid is an active staging tester AND an admin. It must only be called with a uid that
     * came from verifyActorToken; a caller-supplied uid is not an authentication.
     */
    async authorizedAdmin(actorUid: string): Promise<boolean> {
      if (!VALID_ID.test(actorUid)) return false;
      try {
        // Both documents must independently confirm the actor is an active admin.
        // A self-revocation attempt (actor == target) is blocked by the caller
        // (revokeStagingTester prevents actor === target). Here we only verify role.
        const [tester, admin] = await Promise.all([
          readDoc(`staging_testers/${actorUid}`),
          readDoc(`admins/${actorUid}`),
        ]);
        // Both must be present and active; partial matches are rejected.
        if (
          !tester.exists ||
          tester.doc?.fields?.enabled?.booleanValue !== true ||
          !admin.exists ||
          admin.doc?.fields?.role?.stringValue !== 'admin'
        ) {
          return false;
        }
        // Additionally, the actor document must carry a consistent uid field
        // (proves the document was written for this uid, not for another actor).
        const testerUid = tester.doc?.fields?.uid?.stringValue;
        // uid field is optional in legacy documents; skip if absent
        if (testerUid !== undefined && testerUid !== actorUid) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    },

    async issuanceFrozen(): Promise<boolean> {
      try {
        const freeze = await readDoc('staging_config/revocation');
        return freeze.exists && freeze.doc?.fields?.issuanceFrozen?.booleanValue === true;
      } catch {
        return false;
      }
    },

    async disableTesterAndRoles(targetUid: string): Promise<void> {
      if (!VALID_ID.test(targetUid)) throw new Error('Invalid target UID');
      const token = await config.accessTokenProvider();
      if (!token) throw new Error('Missing access token');

      const res = await fetch(`${baseUrl}:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `${basePath}/staging_testers/${targetUid}`,
                fields: { enabled: { booleanValue: false } },
              },
              updateMask: { fieldPaths: ['enabled'] },
            },
            {
              update: {
                name: `${basePath}/receipt_uploaders/${targetUid}`,
                fields: { enabled: { booleanValue: false } },
              },
              updateMask: { fieldPaths: ['enabled'] },
            },
            {
              delete: `${basePath}/admins/${targetUid}`,
            },
            { delete: `${basePath}/withdrawal_reviewers/${targetUid}` },
          ],
        }),
        redirect: 'error',
      });
      if (!res.ok) throw new Error(`Firestore commit failed: ${res.status}`);
    },

    async testerAndRolesDisabled(targetUid: string): Promise<boolean> {
      if (!VALID_ID.test(targetUid)) return false;
      try {
        const [tester, uploader, admin, reviewer] = await Promise.all([
          readDoc(`staging_testers/${targetUid}`),
          readDoc(`receipt_uploaders/${targetUid}`),
          readDoc(`admins/${targetUid}`),
          readDoc(`withdrawal_reviewers/${targetUid}`),
        ]);
        const testerOff = !tester.exists || tester.doc?.fields?.enabled?.booleanValue === false;
        const uploaderOff = !uploader.exists || uploader.doc?.fields?.enabled?.booleanValue === false;
        const adminRemoved = !admin.exists;
        return testerOff && uploaderOff && adminRemoved && !reviewer.exists;
      } catch {
        return false;
      }
    },
  };
}
