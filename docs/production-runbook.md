# Gated production runbook — plan only

**PRODUCTION: NO-GO.** This document is not authorization to deploy. The
[gate checklist](production-gate-checklist.md) and
[open-item inventory](production-readiness-open-items.md) are controlling
inputs. No live steps have been executed. All commands below are examples for
a human operator; placeholders must be resolved privately and independently
verified. Every live mutation is marked **HUMAN-ONLY**. Do not execute those
commands as a batch. Never use real customer data for acceptance testing.

## 0. Preconditions and decision checkpoints

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2f0f78f186c9c08a921b3557734dab74541d3fec7f7100f723b9fb616f58ece8 -->

Before any live staging rehearsal, obtain separate staging-only approval from
the product owner, security lead, cloud operator and data owner. Before any
production change, obtain recorded PASS evidence for all checklist gates that
can be verified before that change. For gates requiring the approved production
mutation for verification, independently accept the tested procedure and
preconditions before opening the change window; record PASS only after the
mutation is independently verified. Gate 12’s active-key publication in Section
2.6 is one such production change and requires separate activation approval.

Obtain a distinct signed change authorization before each production change for
the exact commit, targets, config digests, steps, operators, rollback decision
maker, time window and budget. For Gate 28 change approval, independently
accept the pre-change evidence and the tested procedures and preconditions for
post-mutation gates; this acceptance does not replace their subsequent PASS.
After each approved mutation, independently verify it; record PASS for each
affected gate once all its requirements are met. Before customer traffic, every
checklist gate must have recorded PASS evidence and independent acceptance. A
missing approval, unresolved FAIL, mismatched target or unavailable independent
evidence means stop. A staging approval is not a production approval.

<!-- /coderabbit-ai-generated:v1 -->

Record reviewed source SHA, rules/config hashes, actual resource IDs, ingress,
D1/R2/Firestore recovery points, deployment versions, signing certificate
fingerprints and rollback criteria in a restricted change record, not Git.
Use distinct staging and production accounts and service identities. Prohibit
credential export, plaintext codes, decrypted buffers in logs and public
review endpoints. Do not use compatibility default-database rules for
operational traffic. Review current costs, limits, data residency, incident
contacts and dependency advisories. If a historical permission or billing
block persists, do not bypass it.

Local checks (safe on synthetic inputs):
```sh
git status --short
git rev-parse HEAD
(cd backend && npm test && npm run typecheck)
./gradlew :app:testDebugUnitTest :app:lintDebug
python3 scripts/check-readiness-offline.py
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v
python3 scripts/rehearse-d1-backup.py
npm run test:rules
python3 scripts/test-staging-rules.py
```
Verify exact results and reviewed commit. No live action is implied by passing.

## 1. Isolated staging rehearsal — separate authorization

Use [phase12-staging-activation-plan.md](phase12-staging-activation-plan.md)
and [withdrawal-review-readiness.md](withdrawal-review-readiness.md).
Begin with private ingress closed, receipt/provisioning/settlement flags off,
withdrawal active key disabled/absent and bootstrap deny-all if applicable.
Verify actual bindings and no production identities or routes; test alternate
ingress. Create a disposable recovery point; rehearse restore of a copy.
Reconcile migration ledger and actual schema (including 001–007); never replay
blindly. Approve staged IAM and operator consumer before any key activation.
Use generated candidate rules with allowlisted A/B owners, C admin/reviewer,
D unlisted and anonymous controls. Only synthetic JPEGs and fictitious funds;
no real withdrawal/deposit/settlement. Test current authorization, token age,
revocation versus Admin SDK, outage, both-store issuance freeze, pending
markers, rollback/retry and negative cases. Verify no secret is logged,
no cross-owner access, no client completion, no key tampering, no plaintext
persistence, and fail-closed payment details. Rehearse actual isolated device
APK, Android-to-KMS interoperability, audit/rate limiting, expiry/retention,
private receipt hashing/quotas, independent synthetic settlement evidence,
idempotency and pagination/export. Review full image validation and orphan
handling before accepting uploads. Record all results and budgets.
Close ingress and drain; disable flags; revoke test grants; retain recovery
and redacted audit evidence. If staging fails, restore known-good staging
config/rules and keep freeze enabled until reconciliation. Never touch
production during staging.

## 2. Production change window (human operator only)

### 2.1 Freeze and recovery baseline
Read-only examples, using explicitly selected reviewed credentials/targets:
```sh
gcloud firestore databases describe --project="<PROJECT_ID>" --database="<DATABASE_ID>"
(cd backend && npx --no-install wrangler d1 migrations list "<AUDIT_D1_NAME>" --remote --config "<APPROVED_WRANGLER_CONFIG>")
```
Compare environment, account, database, routes and schema with signed record.
Historical ledger inconsistency is a stop condition. Verify recovery point and
restore-to-copy rehearsal before changes. Approve write pause, drain in-flight
requests and fence new issuances in both stores where applicable.
```sh
# HUMAN-ONLY: close approved ingress and pause protected traffic in provider console; confirm drain.
# HUMAN-ONLY: set staging/production freeze controls through the approved trusted operator procedure, where applicable.
# HUMAN-ONLY: gcloud firestore export "<APPROVED_PRIVATE_BACKUP_URI>" --project="<PROJECT_ID>" --database="<DATABASE_ID>"
# HUMAN-ONLY: (cd backend && npx --no-install wrangler d1 export "<AUDIT_D1_NAME>" --remote --output="<RESTRICTED_BACKUP_PATH>" --config "<APPROVED_WRANGLER_CONFIG>")
```
Cloud exports contain sensitive data: encrypt, restrict access and use approved
retention. Verify completion, checksums, recovery point and restore rehearsal.
Abort on pending operations, cost prompts or incomplete backup; leave intake
closed until operator confirms baseline. Rollback: restore prior ingress only
if no unsafe state exists; no blind unfreeze.

### 2.2 IAM and protected key readiness
Security owner approves least-privilege broker, reviewer and publisher roles,
separate scoped identities and audit. Verify provider, key ring, immutable key
version, RSA OAEP SHA-256 algorithm, modulus length, public SPKI and digest.
Prefer an already approved key version; provisioning is a separate change.
```sh
# HUMAN-ONLY: provision approved KMS key/version and least-privilege service identities using separately reviewed operator procedures.
gcloud kms keys versions describe "<KEY_VERSION>" --key="<KEY_NAME>" --keyring="<KEY_RING>" --location="<LOCATION>" --project="<PROJECT_ID>"
gcloud kms keys versions get-public-key "<KEY_VERSION>" --key="<KEY_NAME>" --keyring="<KEY_RING>" --location="<LOCATION>" --project="<PROJECT_ID>" --output-file="<PUBLIC_SPKI_PATH>"
```
Verify public SPKI DER/base64 conversion, fingerprint and allowlisted immutable
version match independently; no private key export. Test permissions in staging
first, deny unauthorized decrypt, key writes and scope escalation. Rollback:
do not disable/rotate keys blindly; keep valid prior decrypt-only versions
through envelope expiry, withdraw new activation and revoke only reviewed
new permissions after preserving recovery access.

### 2.3 Audit store and schema reconciliation
Use separate approved audit/rate-limit database; inspect actual schema and
migration ledger, verify migration dependency order and backup. Migrations
005 and 007 are necessary for review; they are not sufficient if prior schema
is inconsistent. Rehearse exact pending set on copy. Only if the migration
list matches the approved reconciled set:
```sh
# HUMAN-ONLY: (cd backend && npx --no-install wrangler d1 migrations apply "<AUDIT_D1_NAME>" --remote --config "<APPROVED_WRANGLER_CONFIG>")
(cd backend && npx --no-install wrangler d1 migrations list "<AUDIT_D1_NAME>" --remote --config "<APPROVED_WRANGLER_CONFIG>")
```
Verify schema, indexes, ledger and least privilege; test audit fail-closed and
rate counters without real transactions. Abort on mismatch or partial apply.
Rollback: keep traffic frozen, use reviewed restore-to-copy and reconciliation,
then approved point-in-time recovery if required; never drop columns or lose
audit records to undo a deploy.

### 2.4 Rules, protected review, receipts and settlement
Before publication, confirm named database target, client minimum-version policy,
administrator/reviewer grants, exact approved rules and independent security
review. Candidate rules changes require separate approval. Verify no live
default compatibility fallback. Review actual provider settlement mapping,
outbox recovery, receipt broker, image decode/re-encode/metadata/malware controls
and retention. The current private review service is composition only:
a trusted operator consumer with no persistence/logging and approved runtime
must be implemented and validated; do not mount it on public Worker.
```sh
# HUMAN-ONLY: firebase deploy --only firestore:rules --project "<PROJECT_ID>" --config "<APPROVED_NAMED_DATABASE_CONFIG>"
# HUMAN-ONLY: (cd backend && npx --no-install wrangler deploy --env production --config "<APPROVED_WRANGLER_CONFIG>")
# HUMAN-ONLY: provision exact reviewed administrator/reviewer grants, private receipt broker and policy using separately approved trusted procedures.
```
Deploy only reviewed disabled-by-default runtime config; do not enable legacy
provisioning or settlement until independently verified. Verify exact rules
digest, binding identities, denied routes and current membership. Verify
audit/alert routing, denied key writes, provider pin, immutable settlement
evidence and synthetic staging results. Abort on exposure, missing audit,
unapproved grants or ledger ambiguity. Rollback: disable new flags and close
ingress; restore approved known-good secure Worker version and rules, never a
plaintext downgrade or public review route. Preserve audit and pending records.

### 2.5 Legacy data and retention
Use an approved encrypted backup copy, never production data for a test.
The receipt planner is not a withdrawal redaction executor.
```sh
python3 scripts/plan-receipt-migration.py --input "<BACKUP_COPY_JSONL>" --output "<NEW_RESTRICTED_PLAN>" --dry-run
```
Use backend withdrawal-migration.ts planLegacyWithdrawalMigration and
redactLegacyPlaintextCode with dryRun default true on the isolated copy;
there is no approved production CLI. Review per-row CAS, envelope hash,
owner/reference mapping, audit and invalid/missing-envelope handling. Do not
redact unverified rows. Validate backup, reconciliation, legal retention,
WhatsApp handoff, old cache and historical data exposure.
```sh
# HUMAN-ONLY: execute separately approved bounded receipt migration and redaction batches through a reviewed trusted operator tool, with durable checkpoints and audit.
```
Verify counts, hash, readback, audit and owner access without logging codes.
Abort on unexplained differences. Rollback: halt batches, reconcile from
checkpoints and backup under data-owner approval; never restore plaintext to
customer-visible documents or silently re-enable insecure legacy routes.

### 2.6 Publish active public key (last withdrawal activation step)
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d0331b5d40c1ea85789a9e4b483683c7bd3aced0c8bd13d69c49090189acaea4 -->

Prerequisite: trusted consumer works end-to-end in staging, durable audit and
rate limiting verified, retention approved, immutable version pinned, and admin
and reviewer access independently reviewed. Complete the pre-change gate
requirements and obtain separate activation approval and signed change
authorization as described in Section 0; no unresolved FAIL is permitted.

<!-- /coderabbit-ai-generated:v1 -->
```sh
# HUMAN-ONLY: via reviewed trusted publisher, write withdrawal_key_versions/<KEY_ID> with approved immutable providerKeyVersion, modulusBits, state and decryptUntil.
# HUMAN-ONLY: via reviewed trusted publisher, write withdrawal_keys/active with approved keyId, base64 DER publicKeySpki and enabled=true.
```
No ready-made publisher is shipped; require reviewed implementation with
target checks and audit. Independently read back public SPKI/keyId and registry,
deny client write/list and private envelope reads. Verify current flags,
monitoring and fail-closed status; do not submit a real withdrawal. Abort on
mismatch, expired key, KMS errors, absent reviewer/audit or public access.
Rollback: disable the active flag via trusted publisher, halt new intake,
retain prior keys for authorized review of existing envelopes until expiry;
no plaintext fallback. Preserve records and review audit.

### 2.7 Android release and traffic approval
Approve protected release environment, exact source, named Firebase database,
receipt URL, original authorized signing identity, certificate and version.
```sh
# HUMAN-ONLY: dispatch the reviewed release-android.yml workflow in the protected release environment.
# HUMAN-ONLY: upload the independently verified signed artifact to the approved Play track using the authorized human account.
# HUMAN-ONLY: enable only approved feature flags/ingress and staged rollout after explicit go/no-go signoff.
```
Verify artifact digest/signature, staged cohort, version compatibility,
telemetry, actual route restrictions and operational support. Stop on
unconfirmed payment details, loss of audit, unexpected quota/cost, error
threshold breach, misrouting or any security/settlement anomaly. Rollback:
pause Play rollout, disable protected intake and affected feature flags,
restore last independently verified secure config/runtime (not insecure old
clients); retain audit, queue, keys and recovery points. Never downgrade
encryption or erase transactions. Escalate to incident commander.

## 3. Incident and closeout
Immediately halt affected traffic on authorization failure, suspected
plaintext exposure, wrong target, missing audit, KMS/retention anomaly,
or settlement mismatch. Record timestamps, version, event IDs and aggregate
counts without credentials or customer secrets. Isolate ingress, drain,
freeze issuance, preserve immutable evidence; security/data owners decide
notification and recovery. Require explicit reconciliation and new approval
before reopening. Document known-good rollback SHA, config digest and
recovery point; rehearse with synthetic staging before any production window.
Production remains NO-GO until checklist evidence is independently accepted.
