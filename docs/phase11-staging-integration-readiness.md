# Phase 11 — staging integration readiness, 2026-11-29

Base: merged PR #14, 352f68fbb40bd94ed4dc509fea8e02ba3ccbc0ed.
Local branch: fix/phase11-staging-acceptance.
No production changes, cloud writes, billing activation, deployment, push or merge.

## Read-only live evidence

- Staging Firebase project billing disabled. Google provider enabled.
  Default database bootstrap deny-all rules verified by exact source;
  five composite indexes READY. Unauthenticated synthetic read HTTP 403.
  No live tester grants or authenticated Firestore probes performed.
- Staging Worker still has only its separate DB binding. Dedicated receipt
  bucket fastcash-staging-receipts was subsequently created by the owner.
  Live read-only API verified Standard, APAC, managed public access disabled
  and zero custom domains. Owner reports enabled R2 entitlement and Free
  plan. Billing/usage/spend-policy APIs return HTTP 403; current aggregate
  usage and charges are not independently verified. Do not activate billing.
- D1 002–004 previously applied to staging test data; manual schema baseline,
  not a Wrangler migration ledger. Do not blindly reapply migrations.
- PR #14 authentication-only APK previously passed device login and local
  sign-out. This does not exercise any transaction or payment functions.

## Local changes and evidence

Candidate staging rule derivation now also prohibits client-created
COMPLETED notifications. Previously a client with admin membership could
publish a completion notification independently of the blocked transaction
completion transition. Production firestore.rules remains unchanged.
The staging-only derivation still fails closed on source shape drift.
A new private non-deployable review bundle includes this change and the
explicit staging RECEIPTS binding. Both protected feature flags remain false;
no live binding or deployment performed.

Regenerate the non-deployable bundle with the reviewed private inputs:

    python3 scripts/prepare-staging-review.py --staging-google-services /private/staging/google-services.json --production-google-services app/google-services.json --output-parent /private/review-parent --include-staging-receipts

The generated binding declaration contains only the staging RECEIPTS alias
for fastcash-staging-receipts, both feature flags disabled, workers_dev
false and no routes. The review directory and files have owner-only
permissions (0700/0600). The actual bundle remains outside Git. The
deployable backend/wrangler.toml is deliberately unchanged.

Two demo-only emulator tests passed: unknown and revoked testers, separate
allowlisted owners, admin without tester grant, no self-granted roles,
receipt owner binding and immutable digest, private envelope atomic creation
and stale key denial, client completion/notification denial, revocation.
Receipt metadata alone is not proof of object existence or settlement.
Other status notifications may still be created independently by admin
clients; trusted completion notification must be tied to atomic settlement.

Extended the existing in-memory SQLite atomic review composition test to
both synthetic directions. Unconfirmed evidence must not enter the commit
adapter; audit failure rolls back claim, status, notification and audit;
canonical evidence reuse, stale versions and revoked membership denied.
Existing cryptographic contract tests use ephemeral RSA/AES keys.
No trusted provider, public route, payout or balance mutation added.

Fresh local results: 16 backend tests passed, 19 Python tests passed, 2
staging candidate emulator tests passed (37 total); backend typecheck and
existing generated offline Android staging isolation passed. No fresh
Android build or production rules test suite in this phase.

## Production readiness decision: NO-GO

| Gate | Evidence required before release |
|---|---|
| R2 | Account owner confirms existing subscription, cost policy and permitted usage; private dedicated bucket, no public endpoint, explicit staging binding, receipt hash/read/authorization/retention and recovery tests |
| Testers and IAM | Explicit approved test UIDs and roles; synthetic settings, least-privilege trusted identity, audited server provisioning; reviewed regenerated candidate rules, deny-all rollback, actual positive/negative authenticated access probes |
| Trusted decryption | Approved protected key provider and immutable version mapping, server-only unwrap, expiry, membership checks, durable audit, retention; no private key in app or Worker config |
| Settlement | Independent authoritative test evidence provider, trusted transactional persistence, atomic claim/version/membership/status/notification/audit, replay and failure recovery; no real funds |
| Synthetic end-to-end | Isolated transaction-capable Android build, staged Worker with disabled features until approved, distinct resources and approved testers; full device and backend journey with synthetic inputs only |
| Release | Dependency risk and historical exposure review, production signing comparison, backup/restore drill, migration and rollback, CI coverage for opt-in variant, independent review and explicit production authorization |

Use no real customer data, account numbers, payment destinations, receipts
or security codes. Existing legacy Worker paths and contact defaults need
separate review; do not expose them as a live transaction test. Existing
auth-only APK must not be repurposed as the transaction application.
Candidate rule tests and mocked SQLite/Worker tests are not live end-to-end
acceptance. No billing or actual managed key service activation authorized.
