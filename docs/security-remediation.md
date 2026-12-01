# Security remediation and owner runbook

Base: main at 2ec36e5. No production services are changed by this branch.
Use synthetic data and a demo Firebase project for testing.

## Current local status (2026-12-01)

The original findings below describe the historical remediation baseline, not
the current implementation or a live readiness certificate. Superseding local
evidence: the active Android Firestore repository now rejects a disabled/missing
withdrawal encryption key and atomically persists only a private encrypted
envelope (repository lines 450–523); the secondary backend withdrawal route
returns 503 (backend/src/transactions.ts:124–126). The private KMS review
composition exists in backend/src/withdrawal-review-service.ts but has no
production operator consumer/activation. The default Firestore compatibility
rules can still accept legacy plaintext when encryption is inactive
(firestore.rules:63–69); never use them for operational traffic. Existing legacy
data and old clients require approved migration and cutover. Local provisioning,
receipt attestation and pagination implementations do not establish actual
live authorization, storage or index readiness. See
[production-gate-checklist.md](production-gate-checklist.md) and
[production-runbook.md](production-runbook.md) for the current NO-GO decision.

## Findings and rollout gates

| ID | Finding | Remediation / verification | Risk / rollback |
| --- | --- | --- | --- |
| P0-1 | accountName absent from rules | Required on new withdrawals, 2–120 characters and nonblank; legacy records without it remain updateable. Emulator tests. | Old clients missing the name must upgrade before rule rollout. |
| P0-2 | Historical Android Firebase configuration | Already ignored; placeholder example and owner runbook. Verify tracked filenames and historical paths without printing contents. | Rotation and history rewriting require owner approval. |
| P1-1 | Receipt images in transaction documents | External private object storage migration described below; existing behavior unchanged. | Do not enable until access/retention and upload recovery pass staging. |
| P1-2 | Email-based admin grant | Existing server-provisioned UID membership only, no email bypass. Emulator tests. | Provision current administrator UIDs first; otherwise admin access is lost. |
| P1-3 | Dormant Worker, Room and Retrofit | Keep separate until instrumentation/staging dependencies are replaced. | Removing the cache now breaks its regression tests. |
| P2-1 | Plaintext withdrawal security code | Redact error diagnostics; encrypted migration not active. | Plaintext and WhatsApp handoff remain sensitive. |
| P2-2 | Local-only release signing | Explicit environment credentials, manual release workflow, no committed keystore. | Preserve original signing key/certificate. No debug-signing release. |
| P2-3 | Unbounded queries, missing index configuration | Inventory query shapes, use targeted indexes only after verifying named DB and existing indexes. | Avoid silently truncating admin exports/history. |
| P2-4 | Worker credential provisioning unclear | No issuance endpoint observed; do not expose public self-provisioning. | Require documented out-of-band administrative issuance/revocation. |

## Key rotation (owner only)

Firebase Android API keys and OAuth client IDs are client-visible identifiers,
not equivalent to private service-account credentials. A leaked unrestricted
key can still be abused for quota or unintended enabled APIs. Review restrictions
and usage before rotation; investigate any actual secret separately.

- In Google Cloud Console > APIs & Services > Credentials, locate the affected
  key without sharing it. Check enabled APIs, restrictions, quota and usage.
- Generate a replacement for the correct Firebase project. Use compatible
  API restrictions and, where supported for the relevant requests, Android
  application restriction using the application ID and SHA-1 of each authorized
  signing certificate. Keep separate debug/staging and release configurations
  where practical. Do not assume every Firebase service supports every
  restriction; test Auth and Firestore in staging.
- Update Android config from Firebase console and CI secret securely. Build
  and validate a staged replacement app; confirm Google sign-in and database
  access. Disable/revoke the old key only after validating cutover and assessing
  installed-client impact. If active abuse is detected, prioritize containment.
- Review other tracked configs, history, forks, tags, PR references and CI logs
  for true secrets and personal data. Do not print discovered values.

## Git history cleanup (owner only; NOT executed)

Coordinate a freeze, backup, protected-branch policy and collaborator migration.
Use a fresh clone in a restricted directory, not the live workspace:

    git clone --mirror https://github.com/Lakmal2078/fast_app.git fast_app-backup.git
    git clone --mirror https://github.com/Lakmal2078/fast_app.git fast_app-clean.git
    cd fast_app-clean.git
    git filter-repo --sensitive-data-removal --invert-paths --path app/google-services.json
    git log --all -- app/google-services.json
    git rev-list --objects --all | grep 'app/google-services.json$'

Install an up-to-date git-filter-repo first. Both verification commands should
produce no matches. Review refs and coordinate approval; if approved, restore
the remote (filter-repo removes it), then force-update intended refs only:

    git remote add origin https://github.com/Lakmal2078/fast_app.git
    git push --force origin refs/heads/main:refs/heads/main

Repeat for explicitly approved affected branches/tags after reviewing each.
Avoid blanket mirror pushes/deletions. Re-clone after cutover; do not merge
old history back. Request GitHub sensitive-data removal support when
appropriate; forks, caches, PR refs and previous downloads may persist.
Protect the backup, which still contains old data. Rotation remains essential
if a genuine secret was exposed. Do not restore leaked history as rollback.

## UID-based admin migration

In Firebase Console Auth > Users, independently verify every administrator's
UID. In the configured named Firestore database create an admins document
whose document ID is that UID, with role: admin. Use privileged console or
Admin SDK with least-privilege IAM, never the client. Existing authorization
uses membership existence, so do not create placeholder/disabled membership
documents. Delete the membership to revoke access. Audit the operation and
verify normal users cannot create membership. Stage a fresh admin session,
then deploy the branch rules and client. Older email-only clients may show
admin UI despite denied requests; require upgrade. If rollback is required,
prefer restoring verified UID memberships rather than restoring the email bypass.

## Receipt storage migration (not activated)

Verify Storage availability, billing, data location, retention requirements and
the active named Firestore database before enabling any storage service.
Prefer private objects with paths receipt/{uid}/{transactionId}/slip.jpg.
Do not store public or long-lived bearer download URLs. Authorize reads via
verified ownership or server-verified admin UID; ensure cross-service rules
can check the correct named database, or use a trusted backend to issue short
lived access after authorization. Deny public list/write/delete. Restrict MIME
type, size and overwrite, and validate actual bytes server-side.

Add a receipt uploader abstraction and a server-controlled, default-off
feature flag. When enabled, generate the document ID first, upload the private
object, then commit metadata containing storagePath and checksum only.
If either step fails, retry idempotently or clean orphan objects. Do not
silently fall back to plaintext Base64 in enabled mode. Existing records
retain read compatibility; lazy-load image on authorized detail view only.

Migration sequence: export encrypted backup; enumerate old Base64 records
using an authorized offline administrative process; decode and validate each
image; upload to deterministic private path; verify length and hash; update
metadata transactionally; verify customer/admin access; remove Base64 only
after confirmation. Use resumable checkpoints without image data or PII in
logs, dry-run counts, bounded batches and retry. Retention must be defined by
legal/compliance owner. Test migration and rollback against synthetic data.
Do not run against production without an approved retention and backup plan.

## Security code migration (not activated)

Treat security codes as short-lived bearer credentials. Use vetted envelope
encryption (e.g. AEAD with a fresh nonce and a data key wrapped by a
managed public key) with a versioned key ID and authenticated transaction
context. Publish only verified public keys; restrict private key operations
to authorized agents via audited backend/KMS. Do not hardcode a private key
or store decrypted codes in transaction docs, analytics, logs or reports.
Firestore rules cannot redact fields of a readable document; separate the
encrypted secret into a restricted collection and require owner-only create,
authorized agent retrieval, and expiration through a trusted process.
Support staged key rotation and disable old keys after all valid ciphertexts
expire. Define key ownership, retention, replay controls and the operational
decryption flow before implementation. Existing WhatsApp messages and old
plaintext docs are outside encryption coverage; remove code from that
handoff or establish an approved confidential alternative before rollout.
No production data migration or private key generation has been performed.

## Query/index and architecture plan

Current listeners fetch full documents and sort in Kotlin. The candidate firestore.indexes.json is intentionally not wired into firebase.json; merge existing production definitions before activating it. It contains only the planned userId + createdAt index and exemptions for the two unqueried sensitive/large fields. Status/type composite indexes are not required by current query shapes. Server-side
orderBy(createdAt DESC) plus userId equality requires a composite index;
status/type filters with the same order require their own indexes only if
actually moved server-side. Use a paginated queue with deterministic cursor
(createdAt and document ID) and an independently paginated, complete export.
Reference lookup should query normalized reference with userId equality for
non-admins, after verifying legacy reference normalization. Avoid truncating
older data or assuming case uniformity. Export and merge existing index
definitions before any deployment; do not overwrite unseen production indexes.
After migration, exempt large image and encrypted-secret fields from indexing
if no query uses them. Test indexes on a separate project (emulator does not
validate all composite-index requirements).

Keep Worker source, Room staging cache and instrumentation tests until
replacement tests prove the Firebase-only path. Do not run existing staging
journey tests against real service credentials; use synthetic isolated devices.
Review credential issuance, rotation, expiry and rate limiting before
activating the dormant Worker. Existing Hono/D1 behavior is unchanged.

## Release signing and deployment (owner only)

Create a protected GitHub Actions environment named release, with required
reviewers and restricted branches. Add these secrets through the settings UI:
GOOGLE_SERVICES_JSON, FASTCASH_KEYSTORE_BASE64, FASTCASH_KEYSTORE_PASSWORD,
FASTCASH_KEY_ALIAS, FASTCASH_KEY_PASSWORD. Encode the existing authorized
PKCS12 key locally using base64 without printing it to shared logs; preserve
the signing certificate for updates. Run Android release build manually on
reviewed source. Confirm APK/AAB signature and compare certificate SHA-256
to your existing trusted release; do not publish automatically.

For Firestore, verify the approved configuration targets the correct named
database and authenticated project. This historical remediation document is
not deployment authorization. For isolated staging, follow the
[staging activation plan](phase12-staging-activation-plan.md) and obtain the
separate staging-only approval required by the
[gated production runbook](production-runbook.md), Section 0.

For production, follow the [production gate checklist](production-gate-checklist.md)
and the gated runbook, Sections 0 and 2.4. Staging and legal/compliance
approval alone do not authorize a rules deployment. Require recorded PASS
evidence for all applicable pre-change gates, independent acceptance of the
tested procedures and preconditions for any post-mutation gates, and distinct
signed change authorization for the exact production rules change, reviewed
revision and targets. Keep customer traffic closed until every checklist gate
has verified PASS evidence and independent acceptance. Stop on missing
approval, unresolved FAIL or mismatched target. Do not deploy indexes or
storage rules without their own reviewed plans and signed authorization.

Synthetic tests, verified admin membership, client upgrade, historical exposure
review, migration and release signature evidence remain required where
applicable; none replaces the controlling checklist and runbook.
Production remains NO-GO until all gates are satisfied.

## Repeat the isolated rules tests

Install the pinned Node test dependencies with npm install (Node 22+ and JDK 21). Run npm run test:rules. The dedicated emulator config uses the demo project, local port 18085 and a default local database; it does not deploy or contact production. The real named database remains a staging rollout verification gate.
