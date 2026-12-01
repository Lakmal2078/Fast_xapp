# Phase 20 — Production Readiness & Release Gate Status

This document tracks the local hardening completed against `fastapp.md` (Phases 13–20) and the remaining live cloud / operator gates required before any production release.

## Local Code & Automated Verification (Completed)

| Phase | Scope Implemented | Verification |
| --- | --- | --- |
| 13 | Dedicated `backend/wrangler.staging-receipts.toml` (`workers_dev = false`, `preview_urls = false`, `DB` + `RECEIPTS` only), per-client rate limiting in `backend/src/staging-receipt-worker.ts`, and `backend/src/firestore-revocation-adapter.ts` | `npm run typecheck`, `npm run test:local` |
| 14 | `backend/src/r2-retention-runner.ts` dry-run/ETag-verified retention runner paired with `classifyReceiptRetention` | `backend/tests/r2-retention-runner.test.mjs` |
| 15 | `backend/src/gcp-kms-adapter.ts` (pinned `cryptoKeyVersions`, `RSA_OAEP_SHA256`, D1 decryption audit sink) + `backend/src/withdrawal-migration.ts` + `backend/migrations/005_audit_and_settlement.sql` | `backend/tests/gcp-kms-adapter.test.mjs`, `backend/tests/withdrawal-migration.test.mjs` |
| 16 | `backend/src/d1-settlement-adapter.ts` atomic D1 batch runner enforcing `settlement_evidence_claims` uniqueness, versioned CAS, notification, and `settlement_audit_log` | `backend/tests/d1-settlement-adapter.test.mjs` |
| 17 | Isolated `stagingTransaction` buildType in `app/build.gradle.kts` (`WITHDRAWAL_CODE_ENCRYPTION_ENABLED = true`, `TRANSACTION_WINDOW_ENABLED = true`, `RECEIPT_STORAGE_MODE = "object_storage"`) | `./gradlew testDebugUnitTest compileStagingTransactionKotlin` |
| 18 | `backend/src/monitoring.ts` sanitized security event logger + `backend/tests/e2e-lifecycle-security.test.mjs` (forged OCR denial, concurrent settlement, secret redaction) | `backend/tests/e2e-lifecycle-security.test.mjs` |
| 19 | Upgraded `wrangler` v4 and `@cloudflare/workers-types` v5 (`0` backend npm vulnerabilities); added `scripts/rehearse-d1-backup.py` | `cd backend && npm audit`, `python3 -m unittest discover -s scripts/tests` |

## Release Approval Gates (Live Cloud Pending)

1. Staging ingress isolation verified (live Cloudflare `workers.dev`/preview disablement + `wrangler.staging-receipts.toml` deploy).
2. Private R2 storage live tests passed (`fastcash-staging-receipts` live binding + `runR2ReceiptRetention` dry-run).
3. User and admin authorization verified (live Firebase `staging_testers` / `admins` allowlist).
4. Coordinated credential revocation tested against live Firestore + D1.
5. Trusted encryption provider integrated (live GCP KMS key ring/version + IAM).
6. Independent settlement verification integrated (live bank/payment provider feed).
7. Android transaction-capable APK tested (`stagingTransaction` + isolated `google-services.json`).
8. Full end-to-end security tests passed against live staging.
9. Dependency vulnerabilities reviewed (`backend` 0 vulnerabilities; root `firebase-tools` devDependency advisory only).
10. Backup and restore successfully tested against live D1 (`rehearse-d1-backup.py` verified locally).
11. Billing and operating costs verified in Cloudflare / GCP dashboards.
12. Production deployment and rollback approved (**NO-GO** until gates 1–11 pass live).
