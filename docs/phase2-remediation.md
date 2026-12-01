# Phase 2 remediation — local review branch

Base: 6130f46 on fix/audit-remediation. This is a code-review milestone, not
production deployment. The existing main branch, production data, cloud
configuration, signing identity and Git history are unchanged.

## Changes and verification scope

- Added the 21 missing Sinhala string resources, with matching XML keys;
  translations need native-language review. No lint suppression was added.
- Added the npm lockfile and a secret-free demo Firestore emulator CI job.
  Android CI also runs lint. No remote CI has been triggered by these commits.
- Admin UI now requires a server-confirmed membership snapshot rather than a
  cached document. Membership loss/offline snapshots clear the admin review
  and cached admin queue presentation. Firestore rules remain authoritative.
- Masked the withdrawal code input and added Android cloud-backup and
  device-transfer exclusions. Authenticated ViewModels are scoped to the
  active account and disposed when signing out or switching accounts, while
  same-UID Activity recreation retains the session.
- Existing Firestore persistent disk cache is not cleared or disabled.
  Changing cache policy requires a separate plan for pending writes and
  legacy caches; do not delete them blindly.
- Added two migration-ready components and synthetic unit tests. Neither is
  wired to the active transaction path. No cloud provider has been enabled.

## Private receipt adapter contract

The provider-independent ReceiptStorage component defaults to legacy mode.
Private mode requires a configured PrivateReceiptStore and fails closed on
missing provider or upload verification failure; it never falls back to
inline storage after an attempted private upload. The path is derived from
validated owner and transaction IDs; metadata includes a byte count and
SHA-256. The client checks size, JPEG markers and digest, not full image
validity. The provider must perform actual content validation, enforce
authentication and authorization, bound downloads, prevent overwrite, and
implement idempotent retries. Caller-supplied owner IDs are not authorization.

Before wiring this to createDeposit, choose an approved private object
provider, verify billing/configuration and the named Firestore database,
define authorized customer/admin reads and cleanup, test staging storage
rules or a trusted backend, and update the transaction schema/rules and
detail views. Keep old records readable. Do not deploy an unverified storage
path or store public bearer URLs. Existing Base64 records remain unchanged.

## Withdrawal encryption contract

WithdrawalSecretEnvelope seals UTF-8 data using AES-256-GCM, a fresh random
32-byte key and 12-byte nonce, and a 128-bit authentication tag. The data key
is wrapped using RSA-OAEP SHA-256 with MGF1-SHA-256 and empty label, using a
verified RSA public key of at least 2048 bits. Envelope fields are version
(1), keyId, wrappedKey, nonce, ciphertext; binary fields use unpadded
base64url. Associated data is UTF-8: the literal fastcash-withdrawal-v1,
keyId, owner UID and transaction ID, separated by newline. Identifiers
must match the allowed ID pattern. The client never receives a private key.

An authorized backend and approved key registry must authenticate key
distribution, enforce per-record authorization, support key rotation and
expiry, prevent replay, and audit decryption without logging plaintext.
The receiver must authenticate the transaction context rather than trusting
envelope-provided context. Add platform/device interop tests with a staging
key. JVM tests exercise round trips, tampering, invalid contexts and fresh
encryption using ephemeral test keys. Production code still writes plaintext
and the existing handoff still contains it; this component is not a claim
that withdrawal codes are protected at rest.

## Owner-only rollout gates

1. Review local changes and the earlier security-remediation runbook.
2. Verify authorized admin UIDs in the correct named database before deploying
   the UID-only rules. Validate revocation/re-login on a synthetic device.
3. Review Firebase key restrictions and rotation; handle historical exposure
   with owner-approved backup and coordinated history cleanup.
4. Provision approved receipt storage and key management; validate access,
   retention, migration, rollback and privacy in staging.
5. Review candidate index definitions against existing indexes, implement
   paginated queries without truncating history or export semantics.
6. Verify the original release signing certificate and CI environment secrets.
7. Obtain legal/operational approval before any production rollout.

## Local verification commands

    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint
    npm ci --ignore-scripts --no-audit --no-fund
    npm run test:rules
    git diff --check 6130f46..HEAD

The rules emulator script uses a demo project and a local default database,
not the real named production database. Use synthetic fixtures only. No
production rules, indices, storage, key provisioning, signed release or
transaction migration is activated by this branch.
