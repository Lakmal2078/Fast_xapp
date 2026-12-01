# Phase 10B–10D — actual staging resource preparation (local only)

Base: 44ef5bc (merged PR #11). Branch fix/phase10-staging-resource-preparation.
No deployment, provider activation, database writes, paid resources, billing
activation, push, merge, credential rotation or production changes authorized.

## Verified resource inventory, 2026-11-29

- Firebase project prime-rainfall-481300-s8, default Firestore database,
  Standard Native edition, asia-south1, deletion protection enabled; billing
  disabled. One Android registration, com.aistudio.fastcash.lkapp.staging.
- Existing production project and named database differ; local client config
  is not reused. Existing staging Worker and D1 are distinct from production;
  verified DB bindings by read-only API. No staging R2 binding or Firebase
  variables on the currently deployed Worker. No Worker changes.
- Staging Auth config and default IdP config returned HTTP 404; Auth is not
  established. Firebase registration config lacks a web OAuth client.
  Rules releases list returned zero, transactions composite indexes zero.
  Do not infer live deny-all behavior from the empty release inventory.
- D1 schema inspection only: 001 ownership columns/indexes present; extra
  legacy columns/index present; 002/003 tables and 004 cursor index absent.
  Existing settings schema contains a non-synthetic contact default. No
  customer rows or credential hashes were queried. Data provenance unverified.

## Private local review inputs

Retrieved Android config from the approved staging project by read-only API.
Store outside the repository in an owner-only directory (0700), file 0600.
Never put it in app/src/staging or app/google-services.json. Existing staging
variant intentionally accepts only the exact synthetic fixture and has no
Internet permission. Actual staging activation needs a new reviewed build
path, not a replacement of that fixture. No real client config is committed.

From repo root, using private paths:

    PYTHONDONTWRITEBYTECODE=1 python3 scripts/prepare-staging-review.py --staging-google-services /private/staging/google-services.json --production-google-services app/google-services.json --output-parent /private/review-parent

The tool writes a fresh owner-only review directory with target identity,
disabled Worker binding declarations (JSON, not a Wrangler config), default
database resource XML, deny-all bootstrap rules, derived staging candidate
rules, five existing candidate indexes and index exemptions, target review
JSON and Auth review JSON. No deployable firebase.json, no copy of real client
configuration. Production inputs are read solely to compare identifiers.
Both existing offline validators now accept the literal (default), only
for database IDs. They continue to reject shared project/database identifiers.
The review files are not a production configuration or runtime proof.

## Authentication, rules and indexes acceptance sequence (future approval)

1. Independently verify the selected staging project, billing disabled, target
   package and signing certificate. Review current Firebase Auth setup and
   Google provider prerequisites. Register the isolated signing fingerprint,
   configure only the staging Google OAuth client, and re-fetch the client
   config; do not use production OAuth. Do not enable anonymous/phone or
   other unnecessary providers. Existing app uses Google sign-in. Use dedicated
   owner-approved test accounts only, synthetic profile/transaction data, and
   a server-controlled tester UID allowlist. Account/provider creation not done.
2. Review current IAM and scope of any trusted identity; use least privilege,
   no production service account or broad permanent owner credentials in app
   or Worker. No IAM roles changed.
3. Review and separately authorize deployment of deny-all bootstrap rules
   before enabling client connectivity. Then review the generated staging rules
   against the exact target and publish only after separate approval. The
   candidate adds server-provisioned staging_testers/{uid}.enabled == true
   to isSignedIn, forbids plaintext withdrawal creation and denies all new
   client completion transitions. Preserve existing owner/admin checks,
   immutable receipt/envelope contracts and deny-by-default behavior.
   Admin SDK bypasses rules; trusted service IAM and audit are separate gates.
   Test allowlist onboarding/revocation, admin UID membership, owner isolation,
   protected receipt and envelope authorization with synthetic data only.
4. Create only approved candidate indexes in the staging default database
   under separate authorization; wait for READY and test actual query paths.
   No index deployment. Keep existing production firebase.json unchanged.
5. Use approved server-only provisioning to add synthetic testers, admins and
   uploader grants; configure synthetic app settings without real contacts,
   destinations or payment credentials. Keep receipt_policy and withdrawal
   key policies disabled until real storage/KMS is approved. The staging
   candidate refuses plaintext withdrawals even when the encryption policy is
   disabled; this is intentional. No synthetic identities created in cloud.

## D1 migration rehearsal / future plan

    python3 scripts/rehearse-staging-migrations.py

The offline rehearsal builds the observed legacy schema shape from tracked
schema + 001, adds the observed extra legacy columns/index, substitutes a
synthetic contact default, inserts a synthetic row, tests transactional
rollback on failure, applies 002–004 locally and checks prior rows/schema
preserved. SQLite rehearsal is not actual D1 rollback or a complete export.

Before remote execution: independently verify staging DB UUID and account,
confirm migration ledger/actual columns and constraints, confirm provenance
of all existing rows and legacy defaults (do not read or export customer data
without authorization), freeze staging writes, obtain a staging-only recovery
point and verify restoration procedure. Do not reapply 001 based on table
names alone; reconcile exact ledger/schema first. Apply 002, then 003, then
004 only if absent and approved; verify each expected table/index/constraint
and staging-only synthetic behavior. Halt on drift or partial migration.
Avoid production paths, global Wrangler defaults and destructive rollback.
Keep Worker features disabled, do not bind R2 or enable AI/KV. The legacy
Worker routes and D1 contact defaults may expose non-synthetic data;
review/replace via a separately approved staging-only plan before activation.
Do not use real credentials, real receipts, bank/agent destinations or funds.

## Validation and remaining blockers

Run offline Python and backend suites, candidate-rule emulator tests with
demo-fastcash-staging-review only, and the existing generated staging check.
The candidate rules test covers unauthorized tester, unauthorized allowlist
writes/reads, owner-only access, rejected plaintext withdrawal/completion,
allowed processing and revocation. The backend acceptance fixture now runs
against both named and default database URLs, with mocked Firebase fetch.
No device install or live journey. Actual Auth configuration, IAM, rules,
indexes, D1 provenance/migration, private receipt R2, runtime network
isolation, trusted KMS/evidence/persistence and device testing remain gated.
