# Phase 6 — integration readiness (local only)

Base: ff05a8b (merged PR #6). Branch: fix/phase6-integration-readiness.
Local main was fast-forwarded to the existing merged remote history.
No new merge commit, push, deployment, cloud provisioning, credentials
rotation, production data access or production migration is authorized.

## Protected key adapter

`backend/src/protected-key-adapter.ts` is an internal adapter boundary.
It resolves the logical key ID using a trusted registry, pins an immutable
provider key version and algorithm (RSA OAEP SHA-256, MGF1 SHA-256),
checks the wrapped key length against the RSA modulus, accepts ACTIVE or
DECRYPT_ONLY versions only within their retention window, and checks the
registry again after decryption. It clears the provider-returned byte
buffer and returns a separate 32-byte data key to the decryption service.
The caller is responsible for clearing its returned buffer.

The withdrawal decryption service also rechecks envelope expiry before
release, including after the successful audit callback. An expiry during
the audit may generate both SUCCESS and FAILED events; audit SUCCESS is
not proof the caller received plaintext. The synthetic test composes the
adapter with the existing envelope decryption contract using ephemeral
WebCrypto keys. No private key is persisted, no provider is selected, no
provider SDK or IAM is configured, and no endpoint is mounted. Registry
lookup must be strongly consistent and provider permissions must deny
private key export; revocation cannot retroactively revoke plaintext
already released. A production adapter must verify exact cryptographic
provider compatibility, time source, retention, revocation and audits.
Only an approved trusted service may resolve immutable key versions.

## Independent settlement review

`backend/src/settlement-review.ts` is an unmounted verification-only
contract. It does not initiate a payment, contact an operator, execute a
payout, or modify a customer balance. It accepts only a protected active
record and independently confirmed evidence matching transaction ID,
owner, integer minor-unit amount, currency and evidence ID. Current
authorization is checked before and after evidence lookup. The required
commit adapter must atomically recheck authorization, record version
and active status, evidence uniqueness and write status, notification
and audit. A conflict or error fails closed. ALREADY_COMMITTED is a
concurrent idempotency outcome supplied by that adapter, not a promise
that a later request for a terminal record succeeds.

No real evidence verifier, atomic trusted commit adapter or service
identity is implemented. Do not trust caller-supplied evidence fields
or a receipt hash as proof of settlement. The stored transaction amount
is currently integer LKR; the trusted adapter must explicitly validate
conversion to minor units. Provider identity, direction, currency,
amount, transaction binding, replay protection and corrections require
owner-approved integration design. Synthetic tests exercise mismatches,
authorization revocation, terminal status and commit conflict; they do
not establish real payment evidence, atomicity or durable idempotency.

## Owner-scoped Firestore history

The Android repository now supports one-shot owner-scoped, server-only
cursor pages ordered by immutable createdAt DESC and document ID DESC.
Page size defaults to 50 and is capped at 100 (one lookahead row).
Session identity is checked before and after the query; cached or
pending-write results are rejected. The existing staging-only
TRANSACTION_WINDOW_ENABLED flag enables a separate Track screen
history browser. It replaces rather than accumulates archive pages,
supports refresh/next/return to live view, and labels archive data as
not live. The moving recent realtime feed remains separate; clicking
a reference uses the existing live lookup flow.

The emulator regression covers tied timestamps and cross-owner denial.
Actual Android device interaction and named-database indexes remain
unverified. The existing userId + createdAt DESC candidate index relies
on the matching implicit descending document-ID suffix; verify in
isolated staging. No index was deployed. Rows without createdAt cannot
appear in the ordered query. Concurrent inserts/status updates are not
a cross-page snapshot; refresh from the first page and use reference
lookup for current status. Admin cursor pagination and complete pending
queue semantics remain open. Release/default flags are unchanged.

## Receipt image bounds and validation

Android selected-image bounds: 16,384 pixels per dimension and 64 million
pixels total before subsampled decode; checked JPEG compression result
and a strict 210,000-byte output limit. Stored receipt display rejects
oversized encoded and decoded bytes and dimensions outside 1..2048
before attempting actual BitmapFactory decode, then checks dimensions
again. This reduces allocation risk but does not prove every image is
fully valid or free of malicious metadata. Older images outside the
bounds may no longer display; use approved secure review rather than
relaxing limits without analysis. Android device decode compatibility
is still a staging gate. Worker structural validation is unchanged;
trusted full server-side decoding/re-encoding and malware validation
remain unimplemented. No new image decoder dependencies were installed.

An attempted relocation of adaptive launcher resources to remove an
ObsoleteSdkInt warning failed local Android resource linking. It was
reverted; no launcher resources are changed in Phase 6. Remaining
lint/dependency warnings require reviewed upgrades, not suppression.

## Offline migration safeguards

The existing dry-run receipt planner now creates a restrictive temporary
file (0600 at creation) in the output directory and publishes only a
complete, nonempty successful plan using an exclusive hard link.
Duplicate, invalid or empty input causes nonzero exit and no published
plan; an existing output is never overwritten. Input lines are bounded.
Temporary files are cleaned on normal success/failure; an abrupt kill
may leave a private temporary file requiring owner review. The target
filesystem must support hard links, and the owner must use a private
directory. The planner still validates markers and hashes only, not
full decoding, and never accesses a network or mutates a cloud record.
The offline tests verify failure cleanup, output permissions, batching
and no overwrite, using synthetic JPEG fixtures. The backend CI workflow
now includes offline Python tests; it has not run remotely for Phase 6.

## Remaining gates (not approved for deployment)

- Owner-provided isolated staging identifiers and real cloud verification,
  IAM, actual KMS registry/provider integration and key lifecycle tests.
- Actual independent settlement evidence verification, trusted atomic
  completion service and durable audit/uniqueness, plus operational
  approvals; no payout execution or real financial tests here.
- Android staging device history/receipt tests, admin queue pagination
  and pending-queue completeness, actual composite indexes.
- Full server-side image decode, metadata stripping and malware screening,
  orphan reconciliation, edge rate limits and historical migration.
- Legacy-mode cutover, credential history/restrictions, signed release,
  dependency/lint review and legal/operational approval.

Verification uses synthetic data only:
    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint
    npm run test:rules
    cd backend && npm run typecheck && npm run test:local
    # from repository root:
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v

Do not deploy or enable protected feature flags based on local tests.
