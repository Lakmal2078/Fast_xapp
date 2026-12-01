# Production gate checklist — 2026-12-01

**PRODUCTION: NO-GO.** Local tests and synthetic fixtures are not live
acceptance. No deployment, real transaction, cloud mutation or production
credential inspection is authorized by this document. Starting revision:
`b303b721a48183fde78671435b98c7e8d706f536`. See the
[full open-item inventory](production-readiness-open-items.md) and
[gated runbook](production-runbook.md). A human must record dated, redacted,
independent evidence and approve each blocked gate before release. A gate
requires a new review if its inputs or implementation change.

| # | Gate | Evidence (command + result or file link) | Owner (human role) | Status |
|---|---|---|---|---|
| 1 | Backend tests | `cd backend && npm test`: exit 0, 88 passed, 0 failed/skipped after ES module change | Backend lead | PASS |
| 2 | Backend typecheck | `cd backend && npm run typecheck`: exit 0 | Backend lead | PASS |
| 3 | Android JVM tests | `./gradlew --offline --console=plain :app:testDebugUnitTest`: exit 0; 40 passed, 0 failed/errors/skipped after subscription regression | Android lead | PASS |
| 4 | Android lint | `./gradlew :app:testDebugUnitTest :app:lintDebug --offline --console=plain`: exit 0; 89 warnings, no errors at initial run; rerun final branch | Android lead | PASS |
| 5 | Local Firestore rules | `npm run test:rules`: exit 0, 18 passed; demo project, loopback port 18085; named operational branch simulated | Security lead | PASS |
| 6 | Local staging candidate rules | `python3 scripts/test-staging-rules.py`: exit 0, 4 passed; generated candidate and disposable demo emulator | Security lead | PASS |
| 7 | Offline validators/Python tests | `python3 scripts/check-readiness-offline.py`: exit 0, six invocations (release identity/cert check twice, auth, bindings, isolation, Worker); `python3 -m unittest discover -s scripts/tests -v`: exit 0, 32 passed | Release engineer | PASS |
| 8 | Synthetic staging build identity | Generate staging and stagingTransaction manifest, BuildConfig and Firebase resources using synthetic inputs and `-PfastcashStagingSyntheticOffline=true`; both `scripts/check-generated-staging*.py` exit 0 after regeneration (stale transaction artifact initially failed package check) | Android lead | PASS |
| 9 | Local D1 backup rehearsal | `python3 scripts/rehearse-d1-backup.py`: exit 0; 7 migrations, 16 tables, 14 indexes, 2 triggers, 2 restored synthetic rows; not remote restore | Database owner | PASS |
| 10 | Staging E2E with synthetic accounts, isolated ingress and actual device APK | [Phase 12](phase12-staging-activation-plan.md); no live authorization, device, routes or end-to-end evidence | QA/cloud operator | BLOCKED-HUMAN |
| 11 | KMS provisioning, IAM least privilege and key rotation/retirement policy | [Withdrawal readiness](withdrawal-review-readiness.md); immutable version pin tested locally, actual key/provider/permissions unverified | Security/KMS owner | BLOCKED-HUMAN |
| 12 | Activate `withdrawal_keys/active` with approved SPKI and keyId | Client trust tests passed locally; require validated private operator consumer, exact version, public SPKI, audit and separate activation approval | KMS publisher | BLOCKED-HUMAN |
| 13 | Dedicated D1 migrations 005/007 and complete schema/ledger reconciliation, verified backup | Gate 9 passes on synthetic database only; historical reconciliation mismatch, actual restore rehearsal on backup copy required | Database owner | BLOCKED-HUMAN |
| 14 | Legacy plaintext and receipt migration, redaction dry-run on approved backup | `scripts/plan-receipt-migration.py` plans receipt metadata only; `backend/src/withdrawal-migration.ts` defaults to dry-run; live inventory, reviewed operator tooling and legal retention needed | Data owner | BLOCKED-HUMAN |
| 15 | Monitoring/alerting: review audit, rate limits, KMS errors and failure escalation | Local review/audit/rate tests; actual monitored runtime and alarm delivery not verified | SRE/security | BLOCKED-HUMAN |
| 16 | Incident response and rollback rehearsed | [Runbook](production-runbook.md); exercise on isolated staging, preserve keys/audits and confirm recovery | Incident commander | BLOCKED-HUMAN |
| 17 | Play Store/release signing | Synthetic release-check CLI passes; actual signer, protected environment, signed release, upgrade/cutover and Play review unverified; live-auth APK check not run | Release owner | BLOCKED-HUMAN |
| 18 | Business decision on unconfirmed payment details | Current default fails closed (no cached, empty, pending or stale destination); confirm UX, support and operational impact | Product owner | BLOCKED-HUMAN |
| 19 | Privacy/retention of envelope and audit records | Review enforces expiry and max 24h; actual deletion, archive, legal retention and key retirement not verified | Privacy/data owner | BLOCKED-HUMAN |
| 20 | Independent security review/penetration test | Review commits retained and locally tested; independent approved review still required | Independent reviewer | BLOCKED-HUMAN |
| 21 | Trusted private withdrawal consumer/runtime | Composition only; no approved operator UI/consumer, no public route permitted; current admin/reviewer and session verification required | Backend/security owner | BLOCKED-HUMAN |
| 22 | Receipt protection and private R2/broker | Actual private bucket, broker/IAM, quotas, device JPEG, full trusted decode/re-encode/metadata/malware handling, orphan/retention and recovery not certified | Storage/security owner | BLOCKED-HUMAN |
| 23 | Independent settlement evidence and authoritative ledger | Separate Firestore/D1; provider feed, mapping, atomic notification/settlement, outbox FAILED recovery and correction process need approval | Finance/settlement owner | BLOCKED-HUMAN |
| 24 | Issuance freeze and coordinated revocation | Local tests only; live Admin SDK comparison, drain, both-store controls, pending markers, race/outage recovery and legacy isolation | Identity/SRE owner | BLOCKED-HUMAN |
| 25 | Rules/index deployment and legacy compatibility cutover | Local rules tests only; exact named DB, approved rule digest, index reconciliation, legacy clients/admins, full cursor/queue/export, no operational default fallback | Security/database owner | BLOCKED-HUMAN |
| 26 | Dependency, exposed config history, costs and legal approval | Review advisories, billing and quota controls, previous key restrictions/history, scoped identities, data residency and operational/legal signoff | Security/compliance/cloud owner | BLOCKED-HUMAN |
| 27 | Operational policy and support readiness | Both ledgers' valid transaction limits if used; customer support for duplicate/reinstall/multi-device and old-client upgrade, terminal-state correction and fixed-window/NAT rate tradeoffs | Product/operations owner | BLOCKED-HUMAN |
| 28 | Final production change approval | All gates independently accepted, reviewed SHA/configs/targets, approved rollback and change window; no current authorization | Change authority | BLOCKED-HUMAN |

Summary at preparation: **9 PASS, 0 FAIL, 19 BLOCKED-HUMAN**. PASS covers
only the explicitly described local check. Missing design/implementation
work in gates 21–23 must be completed and reviewed before those gates can
pass; do not interpret BLOCKED-HUMAN as a purely administrative checkbox.

See [local development of gates 15, 16, 19, 21–24](production-gates-development.md)
for subsequent synthetic safeguards and remaining implementation/approval work.
This supplement does not change the gate statuses or authorize live action.

The requester-approved [planning decisions](production-gate-planning-decisions.md)
and [local implementation plan](production-gate-local-implementation-plan.md)
record planning direction only. All production acceptance gates 10–28 remain
BLOCKED-HUMAN; the proposed six-hour envelope lifetime is subject to privacy
review and is not a runtime setting change.

## Review-fix regression and withdrawal persistence audit

All eight commits are ancestors of the starting revision and of this branch:
77e71db, 472ede1, 666df54, 8ed1eb9, 1f4309b, 8f671d8, 3fe00e9, c1f717d.
`PaymentConfigSnapshotTest` covers cached/pending/default/missing/stale/null
destinations and the new derived-flow subscription/replay-reset regression
uses the same helper as the ViewModel. The screen and submit guards were
inspected; device rendering remains unverified. `AgentAccountChangesTest`
asserts duplicate and over-limit rejection reasons. The backend review test
covers missing/nonfinite authentication, invalid UID and envelope fields,
expiry, authorization, pinned key and audit failure. The complete suite runs
via npm test with Node 24; the ES module declaration required no dependency.

Reproduce source inspection without reading protected configuration:
```sh
grep -rn 'securityCode' app/src --include='*.kt'
grep -rn 'securityCode' backend/src --include='*.ts'
grep -n 'withdrawal_keys' firestore.rules
```

- Active Android `FirestoreFastCashRepository.kt:422–523`: code is used
  in memory for input checking, pending-request identity HMAC and sealing;
  server key must be valid and enabled; batch saves envelope under
  `transactions/{id}/private/withdrawal`, not a plaintext parent field.
  Verify disabled encryption also fails closed.
- `backend/src/transactions.ts:105–126`: deposit insert binds null to
  the legacy code field; secondary withdrawal endpoint returns 503.
  `withdrawal-migration.ts` clears legacy plaintext via CAS and audit.
- Legacy DTOs, dormant Retrofit request path, Room entity schema and historical
  Firestore reads/admin UI retain code-related fields. The dormant cache
  mapping omits the field, but no claim is made that existing records, client
  caches, old binaries or WhatsApp history are clean. Current source rules deny new plaintext withdrawals on both default and
  named databases, even when the key is inactive. Verify the deployed rules
  and older applicable versions at cutover.
  Thus new active repository writes are encrypted-only, not an unconditional
  guarantee for every historic or incorrectly deployed path.
- `firestore.rules:32–40, 63–69, 272–276`: signed-in clients may get only
  active public key metadata; list/create/update/delete denied even to
  client admins; global deny protects private key versions and reviewer
  grants. New emulator cases prove client registry writes fail and staging
  unlisted clients cannot get the active key. The active document is
  public-key trust metadata, not a private key. A trusted IAM identity can
  bypass Rules: independently pin SPKI to the immutable KMS version,
  restrict publishing and audit changes. Local tests do not attest live IAM.

## Rules/IAM proposals — NOT applied

1. Owner-approved operational named database or a separately reviewed strict
   default-database policy: prohibit plaintext even with inactive/missing key,
   enforce protected completion and matching notification atomically after
   reviewing legacy compatibility; retain bootstrap deny-all for staging.
2. Confirm exact admin/reviewer grants, deny client writes to key registries,
   prohibit public review routes; consider explicit role/disabled checks for
   client admin membership in the reviewed policy, without weakening rules.
3. Separate staging/production identities, publisher vs decrypt-only reviewer
   vs receipt broker vs settlement writer; least privilege for exact
   resources and short-lived credentials, no exported keys, independently
   verify Admin SDK bypass boundaries and audit. Do not grant blanket owner
   or editor access. Review supported Firestore IAM granularity; do not claim
   per-document enforcement from IAM alone.
4. Approve physical retention/deletion mechanism and protected access for
   backups, R2 and audit; test restoration, rotation and revocation before
   granting activation.

## Offline check scope

The offline CLI harness uses temporary synthetic files, not owner configs.
`check-live-auth-apk.py` needs an approved real auth-only staging APK and
matching private configuration; skipped, not fetched. Actual release identity,
staging Auth configuration and real binding declarations require human review;
synthetic checker success is not evidence of those identities. Generated
stagingTransaction checks prove only the build artifacts, not a signed device
journey. No GitHub Actions job was triggered by this local branch. Existing
manual signed release job is production-sensitive; no existing workflow
publishes to Play or deploys cloud infrastructure. New workflow runs only
on PRs targeting main, with synthetic configuration and no deployment step.

Final local logs and exit codes are written to
`/tmp/readiness-evidence/` in the review workspace; they contain synthetic
test results, not production data. Re-run all local checks against reviewed
HEAD before approving or merging this branch.
