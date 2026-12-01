# Withdrawal encryption and private review readiness

The Debug APK now defaults to encryption and the active Firestore repository
refuses a plaintext fallback even if the flag is explicitly disabled. The
missing/disabled/invalid public key is detected before allocating a new pending
request identity. A previously committed request can still be acknowledged.
Customer error messages are localized and do not expose exception details.

## Read-only preflight (2026-11-29)

The configured named operational Firestore database returned HTTP 404 for
`withdrawal_keys/active` and a successful empty `admins` collection query.
The configured project also reported Cloud KMS API not enabled and billing
disabled. No cloud writes, IAM grants, key creation, key enablement, real withdrawal
submission or permission changes were made. Recheck the live state before
activation. Independently verify the intended administrator UID; do not use
email matching or an arbitrary user document.

## Private review composition (not deployed)

`backend/src/withdrawal-review-service.ts` joins existing Firebase ID token
verification and live revocation checks, current admin + dedicated reviewer
membership, shared D1 rate limit, parent/envelope context and timestamp checks,
protected version registry, pinned GCP KMS asymmetric decryption, D1 audit,
and a trusted in-memory consumer. It is not mounted in a Worker or exposed to
the Android client. Plaintext is not returned by the service and its mutable
buffer is cleared after the consumer completes. This does not itself implement
a secure operator UI or payment settlement. The consumer must not copy,
persist or log the buffer.

Before live activation, separately approve and verify:

- Isolated staging first; service identities and least-privilege IAM, no
  private key material in Firebase, Android, environment variables or logs.
- A KMS asymmetric RSA OAEP SHA-256 key version, public SPKI match and immutable
  allowlist. The server-only `withdrawal_key_versions/{keyId}` document contains
  keyId, state (ACTIVE/DECRYPT_ONLY/REVOKED), modulusBits (integer),
  providerKeyVersion and decryptUntil (timestamp). Global rules deny client
  access. Confirm key integrity and rotation/retirement policy.
- Owner-approved admin UID plus server-only `withdrawal_reviewers/{uid}` with
  enabled=true for the separate review capability. No automatic permission
  grants. Firebase auth-time freshness and revocation checks must work live.
- Separate D1 audit and rate-limit store with migrations 005 and 007 applied
  only after schema/ledger reconciliation. The service caps attempts at five
  per reviewer per UTC minute. Set approved envelope retention explicitly
  (maximum 24 hours in this implementation); enforce actual record retention
  and key retirement separately. Audit access, retention and alerts.
- Test Android-to-KMS interoperability, permission denial, expiry and audit
  failures in synthetic staging, and validate the isolated operator workflow.
- Only then publish the approved public SPKI and keyId to the active key
  registry with enabled=true. Never activate a key without a working trusted
  review path. Keep public Worker ingress closed.

Production remains NO-GO. No migration, key provisioning, billing or live
deployment is performed by this change.
