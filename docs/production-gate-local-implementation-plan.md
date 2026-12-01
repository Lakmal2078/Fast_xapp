# Local implementation plan — approved planning directions

**PRODUCTION: NO-GO.** This is a development backlog, not execution or
deployment authorization. Every production gate (10–28) stays BLOCKED-HUMAN.
The seven selected directions are recorded in
[planning decisions](production-gate-planning-decisions.md).
Prior local code/evidence: [development report](production-gates-development.md).
Baseline branch before this documentation change:
`dev/production-gates-20261201` at `2853423420f9c1f478189fa6d86b62ede695e4bb`.
The [runbook](production-runbook.md) and [gate checklist](production-gate-checklist.md)
take precedence. All task IDs below are proposed work, not completed work.

## 0. Common execution boundaries

- Use a clean local feature branch and synthetic fixtures, fake clocks,
  in-memory SQLite/D1 mocks and injected fake network clients. Reject
  unmocked external requests in new tests; never use actual customer, bank,
  receipt, withdrawal or operator data.
- No credential file reads, cloud deployment, remote migrations, IAM/KMS
  changes, real transactions, live email, real bank feeds, or live staging.
  Do not add real credentials, endpoints, recipients or project IDs.
- No public withdrawal review route, automatic money movement, plaintext
  persistence, bypass of authentication or security downgrade. Keep new
  integrations unmounted/disabled until separately reviewed.
- Do not change existing rules, runtime config, dependencies, migration SQL,
  or Android digest protocol without a scoped design/review and explicit
  approval for that additional work. No new production dependency is selected
  here. Do not push or merge without explicit instruction.
- Use finite bounds, strict input validation, deny-by-default, sanitized
  errors, explicit timeouts, idempotent durable writes and negative tests.
  A local PASS is implementation evidence only, not production gate PASS.

## 1. Dependency order and deliverables

| Work package | Gates | Planned outcome | Depends on |
|---|---|---|---|
| P1 — security contracts | 24, 19 | Shared revocation barrier/identity contract and bounded six-hour test policy | Approved directions; privacy decision still pending |
| P2 — operator tool | 21 | Unmounted restricted operator workflow prototype | P1; mandatory audit and immutable KMS pin contracts |
| P3 — receipt isolation | 22 | Versioned receipt processing/broker contract and synthetic codec/scanner integration | P1 authorization contracts; codec choice pending |
| P4 — statement reconciliation | 23 | Strict synthetic import/verification, dual-control and reconciliation prototype | P1 revocation; authoritative ledger and unit mapping pending |
| P5 — monitoring | 15 | Aggregate metrics, private dashboard data model, fake email outbox and escalation tests | P1–P4 event contracts; can start alongside them |
| P6 — recovery | 16 | Restore-copy fault injection, read-only reconciliation and manual approval model | P1–P5 |
| P7 — integration review | 15, 16, 19, 21–24 | Synthetic E2E evidence, independent review backlog, updated local report | P1–P6 |

No stage becomes live merely because its predecessor passes. Gate 10 staging
and Gate 28 change authorization remain separate; other blocked gates are
outside this work package.

## P1 — Gate 24: immediate revocation

**Owner:** identity/SRE and security.

- P1.1 Define a trusted session adapter interface for recent authenticated
  actor identity, target refresh-token revocation, disabled account readback,
  and current authorization checks. Use mocked identity service only.
- P1.2 Extend the existing `backend/src/staging-tester-revocation.ts` and
  `backend/src/firestore-revocation-adapter.ts` design with explicit target
  and environment binding, durable pending marker, freeze/drain barrier,
  removal of admin/reviewer/uploader grants and D1 credential revocation.
  Preserve existing freeze semantics; never auto-unfreeze on success/failure.
- P1.3 Specify a monotonic revocation epoch/fence checked before protected
  operations and immediately before their irreversible commit. Reconcile
  session validity, grant removal and in-flight work. Existing independent
  store reads do not guarantee cross-store atomicity.

**Synthetic acceptance:** forged actor, stale auth, self-revocation, revoked
refresh session, previously issued ID token, disabled reviewer, mismatched
target, concurrent operation, crash after each step, readback failure,
ambiguous commit and retry. Deny protected operation during pending
revocation; preserve unrelated grants and durable audit; leave freeze active
until explicit verified recovery. No live Admin SDK calls.

**BLOCKED-HUMAN:** approve actual SDK adapter, authorization model and
environment allowlist; validate live semantics under separate staging approval.
No assertion of instantaneous global token invalidation.

## P1 — Gate 19: six-hour proposed envelope retention

**Owner:** privacy/data owner with security and product.

- P1.4 Use `backend/src/withdrawal-retention.ts` as policy boundary. Add a
  synthetic fixture for 21,600,000 ms (6 hours) from original creation time;
  no configuration/default change until privacy review approves.
- P1.5 Specify expiry checks at authorization, decryption and consumption.
  Reject malformed/future timestamps, overflow, changed creation time,
  retention extension by retry and expired envelopes. A legal hold prevents
  deletion, not authorization of expired secret access.
- P1.6 Extend read-only deletion candidate design with complete inventory,
  current document version, parent linkage, legal-hold state, preserved
  financial/audit evidence and independent freshness checks. Prototype only
  dry-run classification; no deletion executor or Firestore TTL changes.
  Separate envelope lifetime from audit, financial and backup retention.

**Synthetic acceptance:** boundary tests at 6h minus 1ms, exactly 6h, and
6h plus 1ms; clock anomaly, expiry during audit, legal hold, missing evidence,
changed version, replay and restore-copy test. No expired plaintext release;
no deletion when evidence is incomplete. No extension by a retry.

**BLOCKED-HUMAN:** privacy/legal review of six hours, SLA feasibility,
expired-request support workflow, physical deletion/CAS, backups, audit
retention and key retirement. No claim of physical deletion after six hours.

## P2 — Gate 21: restricted internal operator tool

**Owner:** backend/security; depends on P1.

- P2.1 Threat-model the separate private operator runtime, approved role
  grants, ingress boundary, recent interactive authentication and MFA.
  Do not add a public Worker or Android decryption endpoint.
- P2.2 Build an unmounted operator workflow around
  `backend/src/withdrawal-review-service.ts` and
  `createPrivateWithdrawalOperator`. Bind the trusted consumer at composition,
  not via caller input. Use synthetic KMS and fake identities.
- P2.3 Validate current membership, revocation/freeze, envelope/transaction
  binding, pending status, immutable key version, expiry, rate limit and
  durable audit. Recheck before consumption. Define audit events that
  distinguish decryption success from operator workflow success; no secret
  contents in audit, logs, errors or responses.
- P2.4 Model bounded in-memory consumption, buffer clearing, cancellation,
  timeouts and failure handling. Actual operator interaction/secret display
  and process isolation require security approval; buffer clearing does not
  guarantee copies elsewhere are erased.

**Synthetic acceptance:** wrong identity/role, stale or revoked session,
wrong owner/transaction, changed or expired envelope, terminal status,
unapproved key, audit/rate failure, consumer error and cancellation. Verify
no plaintext in public responses, persistent records or test log output;
check buffer zeroing and fail-closed behavior. Tests prove prototype
behavior, not production runtime isolation.

**BLOCKED-HUMAN:** approve runtime, actual consumer, MFA enforcement,
private ingress, scoped identities, audit and end-to-end isolated rehearsal.

## P3 — Gate 22: private isolated receipt processing

**Owner:** storage/security and Android lead.

- P3.1 Define versioned processing request/response contracts: validated
  owner/reference, bounded upload, original digest where needed for upload
  integrity, canonical prepared-byte SHA-256, size, MIME and immutable
  storage path. Do not break existing Android receipt digest semantics.
- P3.2 Extend `backend/src/receipt-preparation.ts` with injected synthetic
  codec/scanner contracts. Review a real sandboxed full decoder/re-encoder
  and malware scanner separately; require original and normalized-output
  scan, orientation/color normalization before metadata stripping, strict
  output limits and timeout/memory/CPU budgets. Unknown result means deny.
- P3.3 Design private R2 broker read/write contracts, owner/admin auth,
  current revocation, immutable conditional create, checksum verification,
  quota and retry handling. No public bucket, URL, signed upload or actual R2
  binding in local tests.
- P3.4 Design read-only orphan inventory, fresh reference evidence and
  guarded cleanup review. Do not implement blind R2 delete or pretend
  head-plus-delete is an atomic conditional operation.

**Synthetic acceptance:** malformed/truncated/oversized JPEG, decompression
bomb limits at codec boundary, metadata stripping, unsafe/unknown scan,
timeout, cross-owner access, revoked grant, duplicate/conflicting upload,
hash mismatch, failed attestation and orphan classification. Mock codec
success is not proof of full image decoding or malware protection.

**BLOCKED-HUMAN:** select codec/scanner and reviewed dependencies/runtime;
approve Android protocol/version compatibility, private bucket/IAM,
quotas/cost, cleanup procedure and real isolated device JPEG tests.

## P4 — Gate 23: independent bank statement reconciliation

**Owner:** finance/settlement and data owner; depends on P1.

- P4.1 Design a strict versioned synthetic statement format (CSV or equivalent
  internal normalized rows); bounded file/row/field sizes; reject malformed
  rows, ambiguous timestamps, non-LKR or unsupported direction. Use exact
  integer arithmetic, never floating-point money. Do not assume existing
  D1 amount columns are minor units; approve conversion before integration.
- P4.2 Model independent bank-sourced statement acquisition and custody:
  verified origin, immutable source digest, restricted ingestion, canonical
  bank reference and batch provenance. A digest proves integrity, not bank
  authenticity. No real statement, bank connection or customer upload used
  as trusted evidence.
- P4.3 Define two-person control: authorized importer and distinct
  authorized reconciler; independent current permission checks and audit.
  Match exact owner/account mapping, transaction reference, amount, currency,
  direction and beneficiary; ambiguous, duplicate, reversed or unmatched
  entries remain pending for review. OCR, user receipt and operator assertion
  alone never complete a transaction.
- P4.4 Compose synthetic verification with
  `backend/src/settlement-evidence-source.ts`, existing
  `settlement-review.ts`, atomic review adapter and D1 outbox. Prototype
  idempotent claim, version/epoch fence, audit/notification atomicity and
  read-only FAILED outbox inspection. No automatic requeue or correction of
  terminal records; require reviewed recovery plan.

**Synthetic acceptance:** forged/untrusted statement, duplicate reference
across batches, exact and mismatched amounts (including decimal conversion
boundaries), wrong beneficiary/direction/currency, ambiguous match, self-review,
revoked role, concurrent commit, crash/retry, reversal and outbox mismatch.
Only one matching independent evidence claim and completion may succeed.
No payment initiation, external bank calls or actual transactions.

**BLOCKED-HUMAN:** finance approval of authorized statement acquisition,
format, issuer identity, unit mapping, authoritative ledger and reconciliation/
correction policy. No bank/provider selected or connected here.

## P5 — Gate 15: private monitoring dashboard and email

**Owner:** SRE/security.

- P5.1 Define aggregate, allowlisted event codes and durable metric contracts
  using `backend/src/operational-alerts.ts` and existing monitoring helpers.
  Include audit/KMS/settlement failures, pending revocations, failed outbox,
  denial/rate spikes and stale/missing telemetry. Never emit raw identifiers,
  secrets, free-form exceptions, receipt data or bank references.
- P5.2 Design authenticated private dashboard read model with aggregate
  counts, health, observation window, freshness and alert acknowledgement.
  Use synthetic read-only fixtures. No public dashboard route.
- P5.3 Model a durable alert outbox and fake email sink: fixed templates,
  deduplication, bounded retry, failure escalation, heartbeat and recovery
  notifications. No actual recipients, SMTP config, email sending or
  credentials; optional telemetry cannot replace mandatory security audit.
- P5.4 Propose critical alert classes for audit/KMS failure, reconciliation
  mismatch, incomplete revocation and unavailable telemetry; warnings for
  abnormal denial/rate-limit spikes. Exact windows, thresholds, escalation
  contacts, delivery SLA and retention are pending approval.

**Synthetic acceptance:** missing/stale/invalid counters, threshold boundary,
duplicate signals, email sink outage, retry exhaustion, untrusted payload
redaction, unauthorized dashboard reader and no secret leakage. Monitoring
failure must not turn a failed security operation into success.

**BLOCKED-HUMAN:** approve durable backend/notification provider, actual
private access, recipients, thresholds, retention, delivery and incident
response escalation. No live alert system configured.

## P6 — Gate 16: manual recovery after reconciliation

**Owner:** incident commander, database/data owner and security.

- P6.1 Extend `backend/src/operational-recovery.ts` read-only evidence
  inspection and `scripts/rehearse-d1-backup.py` synthetic restore-copy tests.
  Verify schema/ledger, row equality, audit/claim/outbox, revoked credentials,
  pending markers and immutable key metadata preservation.
- P6.2 Fault-inject partial revocation, failed sync, inconsistent stores,
  audit/KMS outage and restore of stale/incorrect backup. Require ingress
  closed, drain complete, both stores frozen and independent reconciliation.
- P6.3 Model manual approval evidence bound to exact revision, target,
  recovery point, time window, incident record and approver roles. It must
  invalidate on state change. A clean inspection returns
  HUMAN_REVIEW_REQUIRED, not permission to unfreeze; no runtime unfreeze
  executor or automatic rollback is included.

**Synthetic acceptance:** missing backup/approval, stale evidence, pending
revocation/outbox, failed or mismatched settlement, audit/key mismatch,
wrong recovery point and concurrent state change all HOLD. Successful
restore-copy and reconciliation still require manual approval. Confirm
no restore to live data, key deletion, credential reactivation or plaintext
fallback.

**BLOCKED-HUMAN:** approve RTO/RPO, real isolated staging restore,
incident-command roles, rollback artifact/config, independent reconciliation
and signed reopening procedure.

## P7 — Verification, completion and handoff

For future implementation commits run only reviewed local/synthetic checks:

```sh
(cd backend && npm test && npm run typecheck)
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v
PYTHONDONTWRITEBYTECODE=1 python3 scripts/check-readiness-offline.py
PYTHONDONTWRITEBYTECODE=1 python3 scripts/rehearse-d1-backup.py
git diff --check
```

Add focused negative tests for each work package. If later approved Android
or rules changes require validation, use disposable synthetic Gradle
configuration and local demo emulators only; do not inspect protected
configuration. Verify test fixture isolation before running. Document
commands, exit codes, counts, exact commit, remaining failures/skips and
known limitations; do not reuse historical results as current evidence.

**Local definition of done:** reviewed code, no public activation,
synthetic success/failure tests, typecheck, clean diff, protected-path
verification and updated evidence document. Independent review findings
must be resolved or explicitly documented as blockers. No acceptance
status change or live step is implied.

**Human handoff:** role owners approve unresolved decisions above, then
separately authorize staging-only integration and rehearsal under the
runbook. Production authorization is a separate signed change record.
All gates 10–28 stay BLOCKED-HUMAN until their own independent evidence
and approval; the final production decision remains NO-GO.
