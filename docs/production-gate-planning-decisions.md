# Approved development planning decisions — 2026-12-01

**PRODUCTION: NO-GO. Planning approval only.**
The requester explicitly approved the following seven directions for local
development planning on 2026-12-01. This records the requester's choices,
not independent security, privacy, finance, operations or change-authority
signoff. The approval is not a signed production change record.

| Gate | Approved planning direction | Remaining approval / evidence |
|---|---|---|
| 21 | Restricted internal operator tool | Private runtime, actual consumer, authentication/MFA, scoped identities, audit, isolation and independent security acceptance. |
| 22 | Private isolated processing service | Codec/scanner selection and review, sandbox/resource budgets, private R2 and broker design, Android digest protocol, staging tests. |
| 23 | Independent bank statement reconciliation | Authorized statement source, authenticity and custody, dual control, authoritative ledger, currency units and reference mapping, correction/recovery. |
| 24 | Revoke sessions and permissions immediately | Exact scope, trusted identity adapter, issuance freeze/drain, revocation readback and race/outage rehearsal. Immediate means deny protected access as soon as revocation begins; not a claim that every existing ID token instantly expires. |
| 15 | Private monitoring dashboard and email | Durable aggregation, access control, observation windows, thresholds, notification recipients, delivery, escalation and data redaction. |
| 19 | 6 hours — subject to privacy review | Proposed maximum secret-access lifetime of 21,600,000 ms from original envelope creation; privacy/data-owner review, processing SLA, legal holds, physical deletion, backups and audit retention still required. No runtime default or TTL changed. |
| 16 | Manual approval after reconciliation | Actual restore rehearsal, RTO/RPO, known-good secure config, verified ledger/audit/key preservation, incident commander and independent reopening approval. |

All production acceptance gates 10–28 remain **BLOCKED-HUMAN**; the nine
historical local checks retain their historical evidence and do not represent
production approval. The seven choices above do not close any gate.
The existing [production gate checklist](production-gate-checklist.md)
and [production runbook](production-runbook.md) remain controlling.

## Scope and prohibitions

Only documentation and local implementation planning are approved in this
record. No live deployment (including staging), remote migrations, IAM/KMS
changes, credential file access, real transactions, actual bank statements,
live notification delivery, secret activation or production data access.
No implicit approval to push, open a PR, merge, activate a key or reopen
traffic. Future local coding uses synthetic data only; each external
integration or change window needs separate authorization under runbook
Section 0. Unresolved policy choices must remain BLOCKED-HUMAN rather than
being silently filled in by a developer.

See [local implementation plan](production-gate-local-implementation-plan.md)
for tasks, synthetic acceptance tests and outstanding decisions.
