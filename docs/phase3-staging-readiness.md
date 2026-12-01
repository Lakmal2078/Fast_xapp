# Phase 3 — staging readiness and production gates

Base: a756eeb on fix/audit-remediation (GitHub draft PR #4). All changes in
this phase are local; no push, production deploy, billing, key rotation,
history rewrite, cloud resource creation or live data access is authorized.

## Implementation and activation matrix

| Feature | Default | Staging activation | Remaining gate |
| --- | --- | --- | --- |
| Private receipt objects | firestore_base64 | debug property fastcashReceiptMode=object_storage with explicitly approved HTTPS Worker origin | actual named Firebase staging project, private R2 binding, end-to-end tests |
| Withdrawal envelope | false | debug property fastcashWithdrawalEncryption=true | key registry, authorized KMS/decryption service and operator UX |
| Transaction realtime windows | false | debug property fastcashTransactionWindow=true | validate all indexes, old-history workflows, cursor pagination and admin queue completeness |
| Memory-only Firestore cache | false | debug property fastcashMemoryCache=true | pending-write and prior-cache transition plan |
| D1 provisioning | disabled (missing binding) | PROVISIONING_ENABLED=true on isolated staging Worker after migration 002 | identity mapping, route rate limits, D1 staging integration |

Release BuildConfig flags are false/legacy and no receipt endpoint is configured.
Do not use production Firebase configuration or endpoints for a staging test.
For the debug build, restore the owner-approved isolated staging
google-services.json and database ID in the local setup; inspect generated
resources before building. Build-only verification can use placeholder
configuration; never launch that APK against production.

## Private receipts and named database authorization

The active Android deposit flow has two modes. In object mode it uploads
compressed JPEG bytes through WorkerReceiptStore, then stores path, SHA-256,
size, MIME and server timestamp with the transaction; no Base64 field or
public URL is written. Legacy documents remain readable. The new detail
views load the private image on demand. The private mode does not share the
image or OCR fields via WhatsApp. The Worker handles authenticated PUT/GET
on /api/private-receipts/{ownerUid}/{transactionId}; R2 conditional create
makes identical retries idempotent and rejects conflicting overwrites.
The Worker requires RECEIPTS_ENABLED=true, RECEIPTS (private R2 binding),
FIREBASE_PROJECT_ID and FIRESTORE_DATABASE_ID (explicit named staging DB).
No bindings or bucket are created by this change.

Firebase Storage cross-service rules can only consult the default Firestore
database. Do not mirror admin membership into a different database or use
a client-provided admin claim. The R2 Worker delegates authorization to
the configured named Firestore REST API using the original Firebase ID token
and Security Rules. It accepts only JWT-shaped tokens with matching
Firebase issuer/audience as a prefilter, not as authentication. Firestore
must independently validate the signed token and self-read or transaction
ownership/admin rule on every request. See:
https://firebase.google.com/docs/storage/security/rules-conditions
https://firebase.google.com/docs/firestore/use-rest-api

Trusted owner setup in staging only:
1. Provision a private R2 bucket; disable public development URLs and public
   domains. Bind it to the staging Worker as RECEIPTS. No S3 keys in Android.
2. Deploy reviewed rules to the correct isolated database. Server/console
   creates receipt_policy/active {enabled:true} and per-test-user
   receipt_uploaders/{uid} {enabled:true}. Clients cannot write these docs.
3. Configure the Worker project/database and RECEIPTS_ENABLED. Enable only
   after authorized synthetic test accounts and admin UIDs are provisioned.
4. Build an isolated staging debug app with
   -PfastcashReceiptMode=object_storage
   -PfastcashPrivateReceiptUrl=https://APPROVED-STAGING-HOST/
   (replace placeholder, do not point at production). Confirm owner upload,
   read, different-user deny, admin read, admin revocation, replay, size and
   checksum failures. Validate auth and object metadata before displaying.
5. JPEG is the only allowed object format because Android recompresses every
   receipt to JPEG. PNG source images are converted, not accepted as raw
   object bytes. The current Worker tests JPEG markers and size, not full
   decoding or malware/polyglot detection. Add trusted full image validation,
   upload quotas, rate limits, monitoring, orphan reconciliation and
   staging failure testing before production. Firestore rules validate
   metadata, not R2 existence; do not approve an unverified receipt.
6. Receipt grant and object policy are database-wide rollout controls:
   activating policy rejects new legacy deposits. Do not activate until
   compatible apps are available and owner approves cutover. Legacy readers
   cannot display object-only records; keep a compatible release available.

### Receipt migration

Offline dry-run only:
    python3 scripts/plan-receipt-migration.py --input /private/staging-export.jsonl --output /private/receipt-plan.jsonl --dry-run --batch-size 50

Use a secure local export of synthetic or explicitly approved isolated
staging data. One JSON object per line, fields id, userId, slipImageBase64.
Do not commit the export or plan; they may contain identifiers. The script
produces metadata only, rejects bad/duplicate rows and performs no uploads,
deletions or network calls. It checks base64, JPEG markers, length and SHA-256.
A rejected row causes nonzero exit; fix/export separately before continuing.

Actual migration remains owner-gated: process batches of at most 50,
create-if-absent on deterministic path; independently download and verify
hash/size; atomically set metadata with a trusted service and precondition
on original record version; retain Base64 until verified and approved
cutover. Keep a durable checkpoint (transaction ID, hash, verified stage,
attempt count; no image contents); retry only transient errors with bounded
backoff, quarantine conflicts. If database commit fails, reconcile uploaded
objects against transaction metadata. List candidate orphans by creation
time, verify no active transaction/attempt references them, apply retention
and owner-reviewed deletion list only after grace period. Do not blindly
delete. Roll back by keeping existing inline records and object objects;
disable new object-mode writes only after coordinated rule/client rollback.
Preserve object-read capability for records already migrated. No automatic
production migration or destructive cleanup script is provided.

## Withdrawal encryption

Debug flag fastcashWithdrawalEncryption=true reads the active key from the
server-only writable withdrawal_keys/active document in the named DB:
{enabled:true,keyId:"OWNER_APPROVED_KEY_ID",publicKeySpki:"BASE64_PUBLIC_SPKI"}.
Never put private material in this document. Only authenticated reads of
active are permitted. Use RSA 2048–4096 bits, OAEP SHA-256/MGF1 SHA-256.
New encrypted withdrawal batches write a transaction with encryptedWithdrawal
true, no securityCode, and transactions/{id}/private/withdrawal envelope
with version, keyId, wrappedKey, nonce, ciphertext and server createdAt.
Clients including admin cannot read that private subdocument. Rules require
atomic create, active key ID and reject plaintext downgrade while enabled.
Existing records remain readable under old rules, so legacy plaintext is
not eliminated yet. WhatsApp withdrawal template no longer accepts a code.
The legacy Worker withdrawal route and D1 column still require remediation.

The backend/src/withdrawal-decryption.ts contract uses a trusted reader,
fresh admin authorization, protected unwrapDataKey adapter, retention
expiry and durable audit callbacks. It validates transaction context, version
and expiry, authenticates AES-GCM associated data, rechecks admin membership,
requires successful audit, and returns a buffer the trusted caller must clear.
It is deliberately NOT exposed as an HTTP endpoint and NOT connected to KMS.
The actual protected service must authenticate the caller (never trust a
request-supplied UID), read the parent and envelope with least-privilege
service identity, derive expiresAt from server-created timestamp and an
approved retention policy, use KMS key versions and record audit events in
restricted append-only storage. Do not log or return raw private keys.
Define approval/review UI, rate limiting, abuse monitoring, audited
one-record decrypt, and authorized payout flow before enabling encryption.
Proposed retention for staging: 24 hours from creation, no real credentials;
production retention must be approved against legal/business requirements.
Do not mark encrypted withdrawals completed until an approved operator
decryption/review flow exists. Old Android admin UI cannot decrypt.

Rotate by provisioning a new public key with new keyId, verifying platform
RSA-OAEP interoperability, then changing the active registry atomically;
reject stale new envelopes and retain old key versions only as long as
needed to decrypt existing authorized records. Revocation and retention
must be implemented in the KMS adapter. No actual key generated or rotated
outside ephemeral synthetic tests. Do not disable the registry or downgrade
new encrypted records to plaintext as a rollback shortcut; retain old keys,
disable submissions if needed, and migrate existing records via a trusted
service after owner approval. Do not activate the legacy plaintext fallback
in production without explicit risk acceptance.

## Queries, cache and indexes

Reference lookup now uses exact uppercase reference and limit 2 with a
server read; duplicate references fail closed. Verify historical references
are normalized; lower-case legacy references need an approved normalization
plan. Optional growing realtime windows use orderBy createdAt DESC; initial
50 player / 100 admin rows, load older increments, cap 500. UI labels
loaded counts and CSV subset. This is bounded window expansion, not
cursor-based historical pagination; repeated expansions can reread data.
Admin filters remain client-side over loaded rows, and older tracked records
outside the window are not continuously observed. Do not enable this mode
for production queues until true cursor pagination, server filters and
complete pending-queue semantics are tested. New object receipts have only
metadata in list reads; historical inline Base64 still rides on the
Firestore document, since Android query snapshots do not project fields.
Candidate indexes include userId+createdAt DESC, status+createdAt DESC,
type+createdAt DESC, userId+reference, plus index exemptions for large
sensitive fields. Review existing named-database indexes, merge definitions
rather than remove active indexes, and use a separate staging firebase
configuration. After approval, use
    firebase deploy --only firestore:indexes --project APPROVED_STAGING_PROJECT --config APPROVED_STAGING_CONFIG
Never run this against production. The existing firebase.json remains unchanged.
The optional memory-only cache config is applied before Firestore first use.
It does not clear old persistent disk cache or pending writes. Before rollout,
test offline queue/restart behavior, confirm pending writes are synchronized
and define owner-approved cache retirement with no transaction loss.

## Staging credential provisioning

The existing D1 customer_credentials hashes remain unchanged. Additive
002_staging_provisioning.sql creates separate grants, expiring credentials
and audit events. Owner must validate Firebase UID to customer_id mapping
against isolated D1 data; no assumption about legacy mapping. Routes:
POST /api/provisioning/issue (admin, target UID)
POST /api/provisioning/redeem (target Firebase user with self profile)
POST /api/provisioning/revoke (admin, target UID).
Grant: random 256-bit token, 10-minute TTL, hash only at rest, one-time atomic
UID-bound redemption. Credential: random 256-bit, 24-hour TTL, stored hash,
revocation and expiry checked on new credential authentication. Five issuance
and five redemption attempts per minute per actor. Audit rows include
actor/target/event/timestamp; never raw tokens. Responses are no-store;
deliver once over approved secure channel, never logs/chat or URLs.
Legacy credentials are not revoked by these routes. Add IP/global limits,
audit retention, credential client storage review, D1 transaction/load tests,
and real Firebase named-db integration in staging before owner activation.
Keep PROVISIONING_ENABLED unset in production. Existing legacy Worker
withdrawals still write plaintext and require a separate encryption migration.
Do not run the existing remote staging.py against real services as a unit test.

## Historical credential remediation — manual owner runbook

History still contains app/google-services.json (introduced 926513b, removed
6c38b1c). Filename review also found .env.example; it is a template, not proof
of secret absence. Firebase Android API key and OAuth client IDs are normally
identifiers, not service-account private keys; review actual restrictions,
enabled APIs, quota abuse, unauthorized access, and billing usage with owner.
Never print values in chat, PRs or CI logs. A limited scan cannot prove a clean
history; perform full secret/PII audit with approved tooling.

1. Record current branches/tags/PRs, collaborators, CI, signing certificate
   fingerprints and Firebase configuration privately. Freeze writes before
   coordinated cleanup. Create an encrypted/offline private backup mirror
   and verify its refs and ability to restore, e.g.
      git clone --mirror https://github.com/Lakmal2078/fast_app.git /SECURE/OFFLINE/fast_app-backup.git
   Do not publish a backup branch/tag containing the historical file.
2. In Google Cloud Console Credentials, review affected key API restrictions
   and application restrictions (correct Android package and SHA-1 for
   debug/staging/release as appropriate); confirm OAuth client IDs, authorized
   package and SHA-1, and review API usage. Use separate staging configuration.
   If rotation is needed, create replacement with least-privilege restrictions
   under explicit approval, verify staged auth, Firestore reads/writes and
   signed release; plan installed-client transition, monitor, then revoke old
   key only after cutover. Rotate any actual private secret immediately via
   owner-managed process; don't restore compromised credentials.
3. Owner-only history cleanup rehearsal in a separate disposable mirror, not
   this working tree:
      git clone --mirror https://github.com/Lakmal2078/fast_app.git /SECURE/REWRITE/fast_app.git
      cd /SECURE/REWRITE/fast_app.git
      git filter-repo --path app/google-services.json --invert-paths
   Add any verified sensitive historical paths only after review. Verify all
   refs and scan rewritten contents before considering publication. Git
   filter-repo may remove origin; re-add verified origin only under approval.
4. Rewriting published refs changes SHAs, invalidates signed commits/tags,
   disrupts existing PRs (including #4), forks, links and collaborator clones.
   Obtain explicit approval for coordinated force updates, branch protection
   changes, tag handling, and GitHub support for cached objects/PR refs if
   required. No force-push command is executed by this phase. Review each
   ref separately rather than blindly mirror-push. Notify collaborators to
   archive private work and fresh-clone after cutover; do not merge old
   history into rewritten refs. Rotation is still necessary for actual secrets,
   because public clones cannot be erased.
5. Rollback: keep verified encrypted offline backup; recover necessary code
   by reviewed cherry-picks or a private restore. Never republish leaked
   credentials. Roll back app and infrastructure only to verified configs
   retaining original signing identity and migrated data.

Owner checklist: [ ] backup verified [ ] restrictions reviewed [ ] key/OAuth
review [ ] staging auth and signed app verified [ ] approved cutover window
[ ] collaborator plan [ ] history rewrite/force-update approval [ ] final audit.

## Verification and rollback

Local commands (only synthetic/default demo database; no cloud deployment):
    npm install --offline --ignore-scripts --no-audit --no-fund
    npm run test:rules
    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint
    cd backend
    ./node_modules/.bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --lib es2022 --types @cloudflare/workers-types --skipLibCheck src/index.ts src/private-receipts.ts src/transactions.ts src/provisioning.ts src/withdrawal-decryption.ts
    node --test tests/private-receipts.test.mjs tests/provisioning.test.mjs tests/withdrawal-decryption.test.mjs

Use additive migrations and individually review/revert local commits where
appropriate. Do not remove objects, encrypted documents, grants or audit
history indiscriminately. No production signed artifact, actual cloud
bindings, legal/compliance review, named DB device integration, real
migration or key-management service has been verified. Production remains
blocked. No push or new PR without explicit owner approval.

## Phase 4 follow-up — security gates and local verification

- Firestore client updates may no longer transition private-object receipts
  or encrypted withdrawal records to COMPLETED. PROCESSING and REJECTED
  remain available. Existing completed records are not rewritten. A trusted
  settlement service, with authorization, verified receipt/decryption,
  idempotency, audit and explicit operator approval, must perform completion.
  A receipt digest alone does not prove a bank transfer settled.
  The current Android admin screen can still present its old COMPLETE action;
  the rules reject it, and UI adaptation remains pending.
- The secondary Worker POST /api/withdrawals now returns 503 for authenticated
  requests. Its previous plaintext-write implementation is removed. Existing
  D1 records remain untouched, and existing deposit request hashes remain
  compatible. This intentionally disables legacy Worker withdrawal submissions
  if the revised backend is deployed; obtain owner approval and verify
  Android clients and operational continuity before any deployment.
  The separate Firestore legacy mode still accepts plaintext codes until
  an approved encryption cutover.
- Receipt upload attempts are limited per authorized owner to 10 per UTC
  minute and 50 per UTC day using additive migration
  backend/migrations/003_receipt_upload_quota.sql. The counter is updated
  atomically in one D1 statement and counts valid-MIME attempts, including
  rejected bodies and retries. Fixed windows can allow bursts around a
  boundary; edge/IP/global protection and stale quota-row retention policy
  remain required. Uploads fail closed without the D1 binding/table; reads
  can continue if that binding is absent. Downloads recompute SHA-256 over
  bounded actual bytes before returning them. Full image decoding is still
  not implemented. The quota migration is not applied to any cloud D1.
- Backend CI now runs TypeScript checks and local Node test suites with
  locked dependencies and no cloud secrets. The existing locked esbuild
  version is declared explicitly for the synthetic test harness, not
  upgraded; review build-tool and runtime dependency advisories separately.
  Do not execute the remote staging.py script as part of local CI.

Local verification from the backend directory:
    npm run typecheck
    npm run test:local

Rollback: keep the verified storage read path and existing data intact.
Do not revert completion guards or re-enable plaintext Worker writes
as a quick recovery. If quotas fail, disable new object-mode uploads
rather than bypass authorization. Review an owner-approved migration
and backout plan for the staging D1 table before activation.

No production deployment, push, merge, cloud provisioning, data migration,
key rotation, or signing changes were performed in this follow-up.
