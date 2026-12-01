# Readiness inventory — b303b721a48183fde78671435b98c7e8d706f536
All seven requested documents reviewed. Historical claims are not current cloud evidence. Grouped duplicate obligations without dropping scope.

## Phase 20
- Staging ingress, disabled preview/workers.dev and actual isolated route/binding verification; dedicated receipt Worker deployment approval.
- Private R2 live access, quota, ETag retention dry-run, object privacy and cleanup.
- Live tester/admin membership and coordinated revocation.
- KMS integration, pinned version and IAM.
- Independent bank/provider settlement feed, authoritative ledger reconciliation and atomic completion.
- Isolated transaction APK and full synthetic staging E2E security.
- Dependency advisory review, live D1 backup/restore, Cloudflare/GCP usage and cost controls.
- Production deployment/rollback approval only after all prior gates.

## Phase 12
- Working staging-scoped read access to Auth config/rules (historical 403); billing and budget approval; inspect current resource identities, version, routes, recovery point, alternate ingress and no production bindings.
- Disabled receipt/provisioning flags, private ingress and exact staging deployment; verify deny-before-storage.
- Approved A/B owners, C admin, D negative control; provision self-profiles, testers, uploader/admin grants with trusted IAM; no unknown grants; bootstrap deny-all rollback.
- Candidate rule digest, explicit staging DB; authenticated positive/negative owner/admin/unlisted/anonymous tests, cross-owner, no self-grant/completion, no plaintext/private reads.
- Coordinated issuance freeze in both stores, drain in-flight requests, target/current membership, legacy isolation, revocation/session lookup and Admin SDK comparison, disabled/outage/wrong-project/old-auth cases, missing/malformed freeze, D1 races, durable pending markers, failure injection/retry/read-back before unfreeze; legacy customer/provisioning boundary still needs independent approval.
- D1 schema/ledger mismatch (historical pending 001–006 despite tables; auth_epoch_state/outbox absent), reconcile all migrations including 007, verified backup, isolated disposable target.
- Receipt-only test budget, uploader and receipt policy approvals, synthetic JPEG, idempotency/conflict, size/hash, ownership, revocation/no-cache/corruption, quota, cleanup manifest; no real funds.
- Protected review, independent settlement, atomic persistence, real transaction APK/device journey, independent production review. No live acceptance certified.

## Withdrawal review
- Recheck historical absent active key/admin membership, KMS disabled/billing disabled; approve intended admin/reviewer UIDs, IAM and isolated staging.
- KMS RSA OAEP SHA-256 SPKI/immutable version allowlist, server registry/state/decryptUntil, integrity, rotation/retirement; publish active key only after trusted review interoperates.
- Secure operator consumer/UI not implemented by composition; no public route, copying/persistence/logs; current membership, revocation/freshness live.
- Separate audit/rate D1, migrations 005/007, retention <=24h, physical deletion and audit retention/alerts, staging crypto/denial/expiry/audit failure.

## Phase 5
- Owner approval for terminal state rules and correction/escalation; legacy clients not required to atomically notify (rules review).
- Device JPEG compatibility, full decode/re-encode, metadata stripping/malware checks, orphan reconciliation, retention and edge limits.
- Primary Firestore cursor/queue/export semantics, real indexes and device validation (local window implementation exists); D1 index 004 and authoritative ledger review.
- Approved staging identifiers, generated config, actual APK and endpoints; real integration/session/idempotency/multi-device/stale review tests.
- Trusted settlement/review, historical migration, legacy cutover, credentials history/restrictions, membership, signing, lint/dependencies and legal/operational approval.

## High-risk
- Idempotency across reinstall/independent devices not guaranteed; support reconciliation.
- Approved release receipt URL, named operational rules (never compatibility default rules), receipt storage attestation and short-lived broker with least privilege.
- Settlement sync disabled; approve ledger mapping, independent evidence, FAILED outbox recovery, isolated E2E; no implied shared Firestore/D1 ledger.
- Historical plaintext/receipt migration and retention.

## Medium-risk
- Equivalent policy in both stores if used; repair existing invalid settings after review; live multi-device test.
- Distributed limiter migration 007; fixed window boundary/NAT limits and global legacy route limits not covered.

## Security remediation
- Old-client accountName upgrade, admin UID provisioning and removal, no email bypass; actual rule deployment approval.
- Historical Firebase configuration exposure: restrictions, usage, rotation if needed, history/forks/CI logs review and separately approved cleanup; no destructive history rewrite here.
- Private receipt migration/backup/hash/access/resumable checkpoints and retention; legacy plaintext code redaction, WhatsApp handoff review and protected alternative.
- Named DB indexes/export merge/exemptions, no truncated history, legacy reference normalization; dormant Room/Worker/Retrofit isolation and credential issuance/revocation.
- Protected release environment, certificate/keystore preservation, approved signing identity and Play release; operational/legal approval.
- Historical statements about unimplemented encryption/provisioning/pagination are superseded locally in part, not live acceptance.

## Workflows inspected
- android.yml/build: synthetic CI APK artifact upload (push/PR main), no live deployment.
- backend-verification.yml/local-tests: tests/typecheck/Python, no deploy.
- firestore-rules.yml/rules: demo emulator only, no deploy.
- release-android.yml/release: manual main-only protected environment, real release inputs and signed APK/AAB artifact upload; production-sensitive, no Play upload or deploy.
- staging-android.yml/build: manual main-only synthetic compile, no install/live journey.
No automatic production deploy/publish job found. Artifact upload is not Play publication.
