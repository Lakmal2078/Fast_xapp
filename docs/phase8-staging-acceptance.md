# Phase 8 — offline staging acceptance readiness

Base: 2d71445 (merged PR #8). Branch: fix/phase8-staging-acceptance.
This phase is local only. No deployment, cloud provisioning, credential
rotation, production data migration, push or new merge is authorized.

## 1. Executable acceptance checks

Run from the repository root:

    python3 backend/tests/staging.py
    cd backend && npm run typecheck && npm run test:local
    # return to repository root:
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v

The former network staging runner was outdated: it expected the disabled
secondary withdrawal route to accept plaintext requests. Its replacement
runs only the synthetic acceptance test. It refuses any legacy STAGING_URL,
STAGING_ALICE or STAGING_BOB environment input without echoing its value.
No actual network acceptance runner is provided.

The new acceptance test exercises the bundled Worker with an in-memory
SQLite D1 substitute, all four existing migrations and a synthetic
Firestore fetch stub. It provisions two owners, checks credential hashes,
creates deposits, retries identical idempotency keys, rejects changed
payload replay, checks cross-owner reference isolation and paginated history,
verifies restricted response fields, denies plaintext withdrawals without
inserting a row, revokes one customer and confirms the other retains access.
No Cloudflare account, Firebase project, real credential, customer data,
OCR or payment provider is accessed. This test is included in the existing
backend CI test glob; Python tests are included in the existing CI step.
The D1 substitute serializes local batch operations; actual D1 concurrency,
network latency and Firestore token validation require approved staging.

## 2. Offline configuration gates

Use the existing check-staging-isolation.py for Android Firebase project,
named database and Worker origin. The new check-staging-bindings.py checks
an owner-supplied plan against a candidate Wrangler TOML. It requires
explicit env.staging and env.production tables; matching Worker names,
Firebase project and database IDs, D1 UUIDs and private receipt bucket
names, with distinct values across environments. It requires explicit
DB/RECEIPTS bindings and exact string feature flags: staging true,
production false for RECEIPTS_ENABLED and PROVISIONING_ENABLED.

    python3 scripts/check-staging-bindings.py --plan /approved/private/plan.json --wrangler-config /approved/private/candidate.toml

The plan uses staging/production objects with workerName, projectId,
databaseId, d1Id and receiptBucket. The existing tracked Wrangler file was
not modified and is not asserted to pass this proposed acceptance gate.
Owner must supply accurate identifiers, confirm actual cloud resource
ownership/isolation, verify account/IAM, public-access policies, secrets,
route bindings and compiled APK settings. These declarations alone do not
prove isolation; disabling production flags in the candidate is a proposed
acceptance constraint, not a production change. No actual environment was
provisioned or configured. Python 3.11+ is required for tomllib.

## 3. Trusted review composition

atomic-review-adapter.ts composes the Phase 7 pure policy with a generic
serializable transaction runner. It validates input, snapshots primitives,
reads membership/current record/canonical evidence claim, creates a claim,
compare-and-set completion, notification and audit in one transaction.
It rejects invalid/stale/replayed requests and propagates a generic failure
if commit is unconfirmed. The SQLite integration fixture verifies rollback
on audit failure, replay and membership loss inside the transaction.

This is not a live persistence implementation. The real runner MUST
enforce serializability, database uniqueness, create-only notifications
and audits, compare-and-set and rollback of every write. The independent
evidence verifier, actual Firestore Admin SDK/service identity, provider
KMS configuration and operational approval remain absent. No endpoint
is mounted. Never accept caller-supplied settlement evidence as trusted.
No money movement or balance update is performed. The orchestration
function still rejects terminal records before invoking the committer;
the committer's ALREADY_COMMITTED result applies to its own retry path.

## 4. Offline migration reconciliation

    python3 scripts/reconcile-receipt-plan.py --source /approved/private/source.jsonl --plan /approved/private/plan.jsonl --inventory /approved/private/inventory.jsonl --rollback-source /approved/private/rollback.jsonl

Source and rollback-source are legacy JSONL records accepted by the
existing planner (id, userId, slipImageBase64). Inventory rows must have
receiptStoragePath, receiptSha256, receiptSizeBytes and receiptMimeType.
The checker recomputes planned metadata from source bytes, compares all
planned IDs and fields, confirms rollback source has the same receipt
metadata, rejects duplicate/missing/mismatched rows and reports extra
target entries for review (nonzero exit). It never writes, uploads,
deletes or changes a record. Output contains counts, not row contents.

This verifies receipt-level metadata, not a full database rollback or
actual target bytes. Independently obtain byte hashes, prove inventory
completeness, confirm a consistent snapshot and retain the original
records; reconcile concurrently changed records before approval. A real
restore exercise requires isolated staging, owner approval and a
separately verified recovery procedure. No production migration is ready.

## 5. Dependency and lint review

Offline inventory: root lockfile 715 non-root entries, backend lockfile
107; zero entries lacking integrity among non-root, non-link packages.
This checks presence, not package authenticity or vulnerability status.
No fresh advisory database was queried, so vulnerability status is
unverified. No upgrades or new dependencies were introduced.

Existing Android lint warnings (89): GradleDependency 44,
UnusedResources 33, UseTomlInstead 4, CredentialManagerSignInWithGoogle 2,
MonochromeLauncherIcon 2, ExifInterface 1, OldTargetApi 1,
AppBundleLocaleChanges 1, ObsoleteSdkInt 1.
Prioritize a separately approved advisory review and compatible
dependency/target SDK updates, then authentication and EXIF migration.
Review resource usage and localization before removal. Do not suppress
warnings merely to reach zero. Existing Node module-type warnings remain.

## 6. Acceptance/release checklist (owner review required)

- [ ] Verify actual isolated cloud resources, service identities, IAM,
  non-public receipt storage, separate credentials and staging APK.
- [ ] Confirm candidate indexes, migrations 001–004 and device session,
  customer/admin queues, revocation, retry and recovery behavior.
- [ ] Verify real independent settlement evidence and trusted atomic
  persistence, protected KMS versions, expiry and audit retention.
- [ ] Verify trusted full receipt decoding, malware screening, quotas,
  byte integrity, retention and orphan reconciliation.
- [ ] Run synthetic migration reconciliation and a separately approved
  isolated restore rehearsal; confirm historical credential/receipt/code
  migration and cutover policies.
- [ ] Review current dependency advisories, remaining lint warnings,
  signing, release gates, legal/operational approvals.
- [ ] Obtain explicit approval before any live staging or production
  action; do not enable feature flags merely because offline tests pass.

Local Gradle verification uses unchanged Android build outputs, not a
fresh device or signed release. Run local Firestore rules in the isolated
demo emulator, never against a real project. No production readiness
claim follows from these checks.
