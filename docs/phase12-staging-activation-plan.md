# Phase 12 — controlled staging activation plan, 2026-11-29

Base: merged PR #15, 3ef7474cd1a6fdd058d7d0e4b5e1738b25bf1b27.
Planning and local hardening only. No deployment, billing activation, grant creation, cloud
configuration changes, production changes, push or merge authorized here.

## Read-only re-verification

- Cloudflare staging Worker fastcash-android-staging has DB only.
  Its D1 ID ff4fa113-2239-4da4-9c58-036543edebc6 matches repository
  configuration and differs from production. Four tables and five indexes
  from migrations 002–004 still present (schema names only; not data
  integrity or a migration ledger). No customer rows queried.
- Owner-created fastcash-staging-receipts: Standard/APAC, managed public
  access disabled, zero custom domains. Production Worker has AI/DB/KV,
  no R2. Staging workers.dev and preview URLs are enabled; access restriction
  not verified. Bucket privacy does not secure Worker routes.
- Owner reports R2 enabled and Free plan. Billing subscription API HTTP
  403; account aggregate usage, cost controls and charges not verified.
  Binding alone is not an authorization to perform storage operations.
- Firebase project prime-rainfall-481300-s8, default Firestore database:
  billing disabled; exact bootstrap deny-all rules verified, 5/5 indexes
  READY, unauthenticated synthetic probe HTTP 403, Google provider enabled.
  No authenticated probe or grant inspection in this phase.
- Existing private review bundle exactly matches merged generator and
  candidate rules; directory 0700/files 0600. Not deployable. Repository
  backend/wrangler.toml and production rules remain untouched.

## Approval A — prerequisites, isolation and disabled binding

1. Owner verifies account usage/cost policy in dashboard and approves a
   bounded synthetic test budget; stop if costs require authorization.
2. Capture existing staging Worker version/deployment and settings, routes,
   preview state, binding identities; capture staging D1 recovery point and
   verify restoration procedure. Do not change account-wide settings.
   Verify no production bindings, routes, credentials or real customer data.
3. Before any runtime activation, close or restrict existing staging
   workers.dev/preview and other routes; independently verify no alternate
   public route. Do not assume Cloudflare Access is configured or free for
   this account. Select an approved private ingress or explicit auth-only
   route surface; test all bypasses. Closing current routes may interrupt
   staging; require owner approval. Keep production unchanged.
4. Prepare a separate, explicit staging-only deployment target (no production
   fallback); do not deploy the review JSON or the current generic Wrangler
   config. Verify code version, exact account and Worker name, DB and R2
   bindings, no AI/KV/service bindings, no public routes or previews.
   Proposed bindings: DB = existing staging D1; RECEIPTS =
   fastcash-staging-receipts; FIREBASE_PROJECT_ID =
   prime-rainfall-481300-s8; FIRESTORE_DATABASE_ID = (default);
   RECEIPTS_ENABLED = false; PROVISIONING_ENABLED = false.
   Confirm current deployment metadata and rollback target immediately
   before any separately authorized deployment. Binding/settings updates
   may create a Worker version/deployment; require explicit permission.
5. With separate authorization, read back exact bindings/flags and closed
   ingress. Use an approved isolated test invocation to verify disabled
   receipt/provisioning routes deny requests before storage work. No bucket
   public access, S3 credentials, real receipts, or billing changes.

## Approval B — tester authorization and Firestore access

1. Owner designates dedicated test identities: owner A, owner B, separate
   admin C, and a signed-in but unallowlisted negative-control identity D.
   Confirm exact Firebase Auth UIDs privately in staging only; no emails,
   UID values, access tokens or credentials in Git/chat/logs. Existing
   auth-only APK cannot exercise Firestore; use separate reviewed
   test-only client targeting the staging database.
2. Review IAM for least-privilege staging-only trusted identity and
   audited provisioning, without exporting permanent credentials or
   reusing production service accounts. Admin SDK bypasses rules; IAM and
   audit gates are required. Stage allowlist is database access control,
   not an OAuth sign-in allowlist.
3. While bootstrap deny-all is still active, separately authorize trusted
   provisioning of staging_testers/{approved UID}.enabled=true for A/B/C;
   admins/{C UID} with role admin for C only; synthetic profiles/config
   only where needed. No uploader grant initially. Verify exact approved
   grants without disclosing identity values. Keep receipt_policy and
   withdrawal_keys inactive. Reject unknown preexisting grants, do not
   overwrite or delete blindly. Do not provision D.
4. After candidate emulator tests and exact reviewed rule digest verification,
   separately authorize candidate deployment only to staging default DB.
   Keep bootstrap deny-all available for rollback. Verify exact live rule
   source and target after deployment. Validate live authenticated positive
   and negative reads/writes with synthetic test records: A/B own-only,
   C authorized admin, D/anonymous denied, cross-owner denied, no
   self-grant or client completion/COMPLETED notification, plaintext
   withdrawal denied, private envelope unreadable. Revoke and retest
   a dedicated tester and admin; no actual transaction completion.
5. Firestore tester revocation alone is NOT D1 credential revocation.
   Current customerApi checks legacy credentials regardless of flags and
   provisioned credentials by expiry/revocation only, not current Firebase
   membership. Provisioning issue does not validate target allowlist; redeem
   checks user self-read under rules. Do not enable PROVISIONING_ENABLED
   until legacy routes/credentials are isolated, target and current tester
   authorization are enforced or an audited, tested fail-closed coordinated
   revocation design is approved. Revocation must cover grants, D1
   credentials, admin/uploader roles, Firebase sessions as appropriate,
   and access through all ingress paths.

## Approval C — synthetic receipt-only acceptance

Keep provisioning and withdrawal disabled. Add owner A uploader grant and
activate receipt policy only after dedicated approval; owner B is negative
control. Turn on RECEIPTS_ENABLED only after restricted ingress, current
tester checks and bounded usage approved. Use generated small JPEGs
only; no bank/1xBet/real customer information or funds. Cap test attempts
and bytes in advance (proposed <=20 uploads/reads combined and <=1 MiB
stored test data; account-wide cost not guaranteed). Test unauthenticated,
wrong project, wrong owner, revoked tester, unsupported/oversize image,
idempotent identical upload, conflicting upload, owner metadata commit,
authorized owner/admin GET, cross-owner denial, byte hash equality,
no-cache headers and missing/corrupt object denial. Verify quota and
no public object access without probing real objects. Metadata or OCR is
not independent settlement evidence. Cleanup only with separately approved
retention/manifest review; do not delete bucket or unrelated data.

## Stop and rollback

Stop on resource mismatch, unexpected grant, route exposure, failed
authorization test, billing prompt, missing audit, or unconfirmed commit.
For approved rollback: close staging ingress first, restore disabled
flags/known-good staging version and verify bindings, restore exact
bootstrap deny-all, revoke relevant test grants and issued credentials
through approved trusted procedures. Rollback of code/rules does not
restore D1 or R2 data. Preserve evidence and recovery points; no bulk delete
or production rollback. Escalate any unexpected cost or data exposure.

## Later release gates

Protected key provider and version pin, durable audit, independently
verified settlement evidence, atomic persistence, real synthetic Android
transaction build, full end-to-end staging acceptance and independent
production review remain outstanding. The prior auth-only device result
and local tests do not certify the full transaction path. Production NO-GO.


## Local security hardening (not activated)

Separate candidate entrypoint: backend/src/staging-receipt-worker.ts.
The default export pins the staging Firebase project and default database.
The app fails closed unless the access-mode flag explicitly indicates an
approved restricted ingress, RECEIPTS_ENABLED=true, PROVISIONING_ENABLED=false,
and DB/R2 are present without AI/KV. Only GET/PUT to an exact canonical
receipt path (no query) is admitted. Root, public status, legacy customer,
settings, OCR, withdrawal and provisioning APIs are not mounted at all.
Legacy and provisioned opaque D1 credentials cannot authenticate here.
Forwarded identity/host headers are not trusted. The Firebase token prefilter
is not signature verification: every allowed request uses the original
token for a Firestore self-profile read under the reviewed tester allowlist,
then the receipt route independently checks uploader/transaction rights.
Provision synthetic self-profiles for approved test admins as well as owners.
No current membership or Firestore unavailable means deny. Existing receipt
GET rechecks transaction ACL and digest before serving bytes.

This is a receipt-only application boundary, not network isolation proof.
The access-mode flag is an operator interlock, not an ingress credential.
The live Worker still runs its prior code and public endpoints remain
enabled as last verified. Do not set the flag or publish this entrypoint
until independently verified restricted ingress and exact deployment
identities are approved. A Worker binding name does not attest the actual
D1/R2 resource ID at runtime. The dedicated deployment target must be
reviewed independently. No transaction-capable API is enabled.

The opt-in private bundle generator now emits a new
staging-receipt-worker.review.json single-target declaration with
deploymentAuthorized=false, entrypoint src/staging-receipt-worker.ts,
workers_dev=false, previews_enabled=false, routes=[], only DB/RECEIPTS,
both feature flags false and STAGING_RECEIPT_ACCESS=disabled. The private
review bundle was regenerated and checked against the exact generator output,
staging binding IDs and owner-only directory/file permissions. It is not a deployable Wrangler config.
The existing production entrypoint and deployable Wrangler file remain
unchanged.

Trusted internal revocation orchestration:
backend/src/staging-tester-revocation.ts. Requires a currently authorized
admin and an externally established durable issuance freeze; the injected
trusted Firestore adapter must disable the tester/uploader and remove
admin membership atomically and verify the result. Recheck the initiating
admin before the D1 operation. Then one D1 batch
revokes grants issued to or by that tester, revokes associated credentials,
and writes a revocation audit event. A failed batch must roll back. A
confirmed retry preserves existing revocation timestamps and records a
new audit event. No success is reported if read-back or freeze fails.
Keep the tester disabled and issuance frozen on failure; reconcile and
retry before considering re-enrollment. Legacy D1 credentials are not
modified by this helper: they remain inaccessible through the receipt-only
entrypoint. No revocation HTTP route is mounted.

No live Firestore adapter, IAM identity, durable cross-store issuance
freeze, or actual D1 revocation performed. The helper depends on trusted
adapter guarantees and does not create a cross-store transaction. It
cannot cancel requests already admitted, and an upload may finish during
revocation; keep ingress closed for coordinated revocation and drain
in-flight work before reopening. Future provisioning/customer API requires
a separate current-authorization design, including target grant checks,
legacy isolation, and handling of stale credentials/re-enrollment.
No production runtime or configuration changes.

Validation: fresh local backend 18/18 (including synthetic restricted
receipt entrypoint, Firestore outage denial and in-memory SQLite revocation
tests with initiating-admin revocation), Python 20/20, staging candidate
Firestore emulator 2/2 (40 tests total),
backend typecheck and existing generated offline Android staging isolation
passed. No network calls in new tests: Firebase fetch stub, synthetic JPEG,
in-memory D1/R2 and fake trusted revocation adapter. Existing staging
Firestore rules unchanged; fresh candidate emulator run used a demo project
only. No fresh Android build in this phase. Not live acceptance.

### Task 7 follow-up: token revocation, freeze and reconciliation gate

Local changes only; no staging or production deployment is authorized by this section.
The Worker verifies the Firebase signature and claims, then uses Identity Toolkit
`accounts:lookup` to reject disabled accounts and sessions whose `auth_time` precedes
`validSince`. This is a REST implementation of the revocation check, not a claim
that the Firebase Admin SDK itself is installed or that live behavior is verified.
Both issue and redeem require a current token and explicit Firestore
`staging_config/revocation` (`issuanceFrozen: false`, the only field) and D1
`auth_epoch_state.frozen=0`. Missing, malformed or unavailable policy denies access.
The generated staging rules allow only allowlisted identities to get the single
non-sensitive flag; client writes and listing are prohibited. Production rules are
unchanged. D1 grant creation and consumption also check the freeze in their writes.

Before tester revocation, close staging ingress, drain in-flight requests, set the
Firestore freeze to true with trusted IAM, and invoke the internal helper. The helper
sets the D1 freeze, increments the authorization epoch when transitioning from open,
and persists a target-specific `REVOCATION_PENDING` marker in the same D1 batch.
Provisioned customer credentials are denied while D1 is frozen. Firebase membership
is then disabled; the D1 revocation/audit batch follows. If any later step fails,
keep both freezes enabled, inspect the durable pending markers and retry with a
currently authorized administrator. Pending markers clear only after confirmed
Firestore read-back and successful D1 revocation. Do not reopen ingress or manually
unfreeze either store while any pending marker exists or any attempt is in flight.
The helper does not provide a distributed transaction, automatic reconciliation,
or cancellation of already admitted requests. Legacy credentials are outside its
scope; continue to isolate them from staging ingress.

Mandatory live staging gate (synthetic accounts and isolated staging bindings only):
- Confirm the generated rules and explicit freeze document with staging-only IAM;
  confirm allowlisted read and deny all client writes, listing and unlisted reads.
- Confirm valid fresh sign-in, disabled account, revoked refresh session, refreshed
  ID token with old auth_time, wrong project, and lookup outage outcomes. Compare
  REST outcomes with Admin SDK verifyIdToken(token, true). No secrets or tokens in logs.
- Test issue and redeem with Firestore frozen, D1 frozen, missing/malformed policy,
  and the D1 write race. Verify no new grant or credential is committed after the
  D1 barrier. Confirm provisioning flags remain disabled outside this gated test.
- Inject failure after the D1 barrier, after Firestore disable and during the D1
  batch; verify pending marker, frozen state, no provisioned credential access,
  retry, stable revocation timestamps and confirmed read-back before clearing.
- Capture redacted evidence and obtain explicit staging approval before opening ingress.

Follow-up local verification: 83/83 backend tests (including D1 freeze race),
TypeScript typecheck, 32/32 Python tests, Worker isolation validator and 3/3
staging Firestore emulator tests passed. Root test dependencies restored using
pinned lockfile. Emulator project: demo-fastcash-staging-review. Live Firebase
acceptance and Admin SDK comparison remain mandatory; no cloud deployment,
account changes or real tester revocation performed.

### Live security acceptance preflight — 2026-11-29 (BLOCKED)

Read-only cloud checks confirmed staging Firebase project
`prime-rainfall-481300-s8` is ACTIVE, default Firestore is FIRESTORE_NATIVE,
and billing is disabled. Identity Toolkit, Firestore and Firebase Rules APIs
are enabled. Project IAM permission test returned Auth user create/get/update/delete,
Auth config get, Firestore entity create/get/update/delete, and Rules release/ruleset
get permissions; however actual Auth config and Rules release API reads returned
HTTP 403. Permission presence does not establish working runtime access or current
rules. Do not change IAM, enable billing/providers or deploy rules to bypass this.

Remote staging D1 schema-only query succeeded (zero rows written). Provisioning
tables and `d1_migrations` exist; `auth_epoch_state` and `settlement_outbox` are
absent. Wrangler reports migrations 001 through 006 pending, despite provisioning
tables already existing. Do not blindly apply migrations: reconcile existing
schema and migration ledger, obtain a staging recovery point and independently
verify isolated target and ingress closure before any migration or freeze.

Stop gate invoked before creating or modifying Auth users, Firestore documents,
D1 rows or cloud configuration. No live token revocation, Admin SDK comparison,
or cross-store recovery evidence was obtained. Next gate: establish working
staging-scoped read access to Auth config/rules, reconcile D1 schema/ledger,
and approve an isolated disposable acceptance target and bounded test budget.
Production remains NO-GO.
