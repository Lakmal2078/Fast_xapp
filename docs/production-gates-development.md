# Local development of production gates 15, 16, 19, 21–24

**PRODUCTION: NO-GO.** All seven gates remain **BLOCKED-HUMAN**.
Base: main at `1f6f8e62c02d157a122bbeda755bb9adcd1b245b`.
This phase is source development and synthetic verification only. It is not
a live staging rehearsal or change authorization. The controlling
[production gate checklist](production-gate-checklist.md) and
[production runbook](production-runbook.md) still apply. No deployment,
remote migration, IAM/KMS change, real transaction or credential file access
was performed.

## Local evidence and remaining decisions

| Gate | Local implementation and evidence | Required human decision / outstanding work |
|---|---|---|
| 21 | `backend/src/withdrawal-review-service.ts` binds a private consumer at composition time; checks current identity, membership, expiry and unchanged encrypted envelope after decryption audit, before consumption; clears mutable buffer on success/failure. Synthetic post-audit revocation and terminal-state tests. | Approve actual private operator workflow, runtime, restricted ingress and scoped identities. A callback can still copy plaintext; no actual operator UI, consumer implementation or guarantee of non-persistence is provided. Check audit semantics: SUCCESS records decryption, not operator completion. Cross-store read/check races cannot be eliminated by repeated reads alone. |
| 22 | `backend/src/receipt-preparation.ts`: bounded baseline JPEG preflight, required scanner and full-decode/re-encode contract, removal of APPn/COM segments, second scan and digest of prepared bytes. Tests inject synthetic codec/scanner and malformed input. Existing upload/download and Android hash contract are unchanged. | Choose reviewed isolated codec and scanner, enforce memory/time/pixel budgets in actual runtime, normalize orientation/color, verify device JPEGs and new hash protocol, private R2/broker IAM, upload quotas, orphan retention and recovery. Structural preflight and mock scans are not image decoding or malware certification. |
| 23 | `backend/src/settlement-evidence-source.ts` pins issuer, exact evidence ID and confirmed state; validates owner, transaction, currency, direction, integer minor-unit amount and canonical reference. Recovery inspection flags pending/failed/mismatched outbox state. Existing atomic completion and notification tests run. | Finance owner must select independent authenticated provider/feed and authoritative ledger. Approve exact LKR vs minor-unit conversion (existing D1 naming/unit ambiguity is deliberately not changed), owner/reference mapping, provider authenticity/finality, correction and FAILED outbox recovery. No actual provider or automatic requeue was implemented. |
| 24 | `backend/src/firestore-revocation-adapter.ts` now deletes withdrawal reviewer membership in the same staging role commit and includes it in independent readback. Existing coordinated freeze, pending marker and credential revocation tests pass. | Approve actual Admin SDK session/refresh-token revocation, current grants, cross-store fencing/drain, recovery and legacy client isolation. No Firebase session revocation or role change has been executed. |
| 15 | `backend/src/operational-alerts.ts` accepts fixed aggregate metrics and emits bounded code/severity/count payloads; invalid/stale metrics alert rather than silently passing. Private review emits fixed audit/KMS/denial/rate-limit/abort signals to an optional trusted sink. | Select durable aggregation, observation windows, thresholds, restricted log access, notification routing, escalation and delivery/heartbeat verification. Optional signal sink is best effort; mandatory audit remains fail-closed. No alert destination or external notification is configured. |
| 19 | `backend/src/withdrawal-retention.ts` shares safe expiry calculation with private review (maximum 24h) and classifies expired envelopes as review candidates only with fresh matched timestamps, inventory, version, preserved audit and no legal hold. | Privacy/data owner must approve duration, legal holds, audit and backup retention, physical purge/CAS, key retirement and restoration verification. Classification is not deletion; no purge executor or TTL configuration is supplied. |
| 16 | `backend/src/operational-recovery.ts` reads D1 counts and checks independent recovery evidence; returns HOLD or HUMAN_REVIEW_REQUIRED, never authorizes unfreeze or performs writes. Synthetic test covers freeze, stale evidence, pending revocation, failed/mismatched outbox and unavailable DB. Existing local SQLite backup/restore rehearsal passes. | Incident commander must approve actual isolated staging restore, known-good secure artifact/config, recovery objectives, audit/key preservation, reconciliation and reopening. No live recovery or automatic unfreeze is implemented. |

## Verification (local, synthetic)

- Backend `npm test`: 94 passed, 0 failed, 0 skipped (previously 88).
- Backend `npm run typecheck`: passed after correcting a TypeScript buffer
  type mismatch in the new receipt preparation helper.
- Targeted development and withdrawal review tests: 7/7; staging revocation
  and Firestore adapter tests: 5/5 (included in the full backend total).
- Python unit tests: 32/32; synthetic offline readiness CLI: passed.
- Local D1 backup/restore rehearsal: 7 migrations, 16 tables, 14 indexes,
  2 triggers, 2 restored synthetic rows.
- No Android code, rules, cloud config, migration SQL, workflow or dependency
  version changes. Android build/lint, emulator rules tests, live-auth APK
  and signed release tests were not rerun in this phase. Do not substitute
  previous evidence for new release acceptance.

## Approved planning directions (subsequent record)

The requester has approved seven development directions, recorded in
[planning decisions](production-gate-planning-decisions.md). See the
[local implementation plan](production-gate-local-implementation-plan.md)
for the proposed backlog, dependencies and acceptance tests. The six-hour
envelope lifetime remains subject to privacy review. These decisions do not
resolve the remaining role-owner approvals or authorize implementation
against live systems. No gate status changes.

## Approval sequence

1. Product/security/privacy owners approve the private operator design,
   retention/hold policy and restricted receipt handling.
2. Finance owner approves independent settlement source and unit mapping.
3. Identity/SRE owners approve coordinated freeze, durable telemetry,
   recovery procedure and alert thresholds.
4. Implement and independently review real adapters in a separate phase;
   obtain separate staging-only approval before any external integration.
5. Rehearse synthetic staging journeys, backup-copy recovery and alert delivery.
   Record evidence against the exact reviewed revision and update the
   controlling checklist only after independent acceptance.

No local development result waives the signed change authorization
and pre-/post-change evidence requirements in the runbook. All 19 originally
blocked production gates remain blocked; the nine historical local checks
are not production acceptance.


## Backend cutover follow-up

- Withdrawal review applies short-lived consumer authorization checks and cancels
  the in-memory session on expiry, caller cancellation, or detected revocation.
  The callback receives an abort signal, must obey it, and must never copy or
  retain the buffer or initiate irreversible work. Revocation during consumption
  is observed on the next successful check, normally within a polling interval
  plus lookup time. Runtime, operator identity and IAM still require approval.
- Migration 008 records whole rupees for new D1 outbox entries and validates
  provider evidence in integer minor units (100 per rupee). Historical outbox
  rows start as UNVERIFIED and are skipped until independently reconciled.
  Failed verified entries can retry after five minutes against the matched
  ledger evidence, version and status. A provider feed is still required.
- Uploads now require an isolated RECEIPT_PROCESSOR binding providing the
  ReceiptProcessor RPC contract. Missing or unhealthy processing fails closed.
  Verify the chosen codec and scanner, process limits and the signed Android APK
  before enabling uploads. The input SHA-256 is echoed separately. R2, the
  Firestore attestation and downloads use the SHA-256 of the prepared JPEG.
  Existing clients that require an identical upload digest need the updated
  Android client before normalized uploads are enabled.
- New withdrawals require the private envelope in both default and named
  databases. Client updates of historical plaintext withdrawals are blocked.
  Existing reads, migrations and live rollout remain subject
  to the production checklist.
- The authenticated Worker OCR path uses two D1 fixed-minute budgets
  (5 per customer and 60 across the Worker database). The legacy history route
  returns HTTP 410 and links to the cursor endpoint.
