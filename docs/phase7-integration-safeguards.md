# Phase 7 — integration safeguards (local only)

Base: 0c5ce4f (merged PR #7). Branch: fix/phase7-integration-safeguards.
Local main was fast-forwarded to existing remote history. No new merge
commit, push, deployment, production access, key rotation, billable cloud
resource or production migration is authorized.

## Admin history and active queues

The staging-only TRANSACTION_WINDOW_ENABLED flag now exposes bounded
server-only pages for PENDING and PROCESSING separately, oldest first
(createdAt ASC, document ID ASC), and all-history pages newest first.
Default 50, maximum 100 plus one lookahead row. This is deliberately
separate from the recent live feed. Each cursor binds the authenticated
admin UID and queue kind. Server-confirmed admin membership is checked
before and after the query. Cached/pending-write pages are rejected.
Membership loss cancels in-flight queries and clears pages; a generation
counter prevents old results from resurfacing after authorization changes.

The UI labels partial pages, permits refresh by selecting the queue again,
and returns to the recent live list explicitly. CSV export is disabled
while an archive page is selected, loading, or failed. After a successful
review, the selected server queue refreshes from its first page. Filters
apply to loaded rows only. Existing stale-review and terminal guards remain.

Candidate index status ASC + createdAt ASC (implicit document ID ASC)
is added locally. No index deployed. The demo emulator verifies old active
records, tied timestamp paging, separate processing records, non-admin
denial and revoked-admin denial. Emulator tests do not prove actual named
database index readiness, device UI behavior or cross-page completeness.
Rows without createdAt are excluded; concurrent status changes can move
records between queues, and a page is not a live snapshot. Refresh both
active queues from their first page during an approved staging review.
Production/default feature flags unchanged.

## Trusted review policy

The unmounted independent review contract now binds DEPOSIT/WITHDRAWAL
direction, issuer ID and canonical evidence reference in addition to
owner, amount, currency and transaction. Evidence alias alone is not a
replay key. The pure atomic-review-policy helper returns WRITE_ONCE,
ALREADY_COMMITTED or CONFLICT based on membership, current version,
protected record, active status and canonical evidence claim. All inputs
must be read inside one serializable transaction; do not call this from
a client. The synthetic SQLite regression uses a unique issuer/reference
constraint and rolls back proof, completion and notification if the audit
write fails. It verifies cross-transaction replay, stale version, direction,
revoked membership and idempotent same-record retry. This fixture is not
a production persistence adapter or actual settlement evidence verifier.
A real trusted adapter still needs verified canonical references, atomic
durable uniqueness, audit, independent evidence and owner-approved
operational review. No payment execution or live provider is implemented.

## Receipt validation and retention

The JPEG preflight validates quantization table contents, Huffman counts,
symbol bounds and table/component selectors; it is not a full entropy
decoder, malware scanner or proof of a valid payment. Existing byte and
dimension limits remain. Device compatibility and trusted full decoding
are pending. Duplicate upload retries now reread and hash stored bytes;
corrupt objects fail with conflict rather than reporting success. Downloads
check current Firestore authorization and matching receipt metadata again
after reading and hashing bytes. This narrows the revocation window,
but cannot retract data already released. No receipt objects were accessed.

The pure retention classifier returns RETAIN for unknown, incomplete,
stale or contradictory evidence, recent objects, active uploads or live
references. It returns REVIEW_CANDIDATE only with valid path, ETag,
complete inventory, explicit unreferenced/inactive state, evidence checked
within 5 minutes and at least 7 days of age. The grace period is a
conservative proposed lower bound, not an approved retention policy.
It never enumerates, modifies or deletes objects. The future authorized
service must independently establish inventory completeness and reconcile
references/active uploads across a consistent snapshot, revalidate object
version and authorization, honor legal holds and retention obligations,
and obtain explicit owner approval. No deletion mechanism is implemented.

## Key configuration

Protected key adapter requires an independently supplied mapping of key
ID to exact approved immutable provider version. The mapping is copied
at adapter initialization; registry values not in the mapping are rejected
before provider invocation. Synthetic tests cover version substitution,
revocation and buffer clearing. Registry, provider account, authenticated
SDK, exact key-version resource format, IAM and approved key lifecycle
remain unconfigured. Use placeholder-only local tests. No private key
material, provider credentials or real cloud configuration was added.

## Staging acceptance gates

- Confirm actual isolated project/database, private bucket and D1 bindings
  through the existing offline preflight and independent owner verification.
- Verify both oldest-first queues with synthetic tied timestamps, more
  rows than page size, current status changes, revoked admin and offline
  device; verify index and CSV behavior. Reconcile active queues separately.
- Verify independently attested evidence mapping and atomic durable replay
  claims in a trusted service, including abort, retry and authorization loss.
- Verify immutable approved KMS versions, registry freshness, revocation,
  retention, audit and provider identity without exposing key material.
- Verify actual Android JPEG outputs, server full decoding and metadata
  handling, private receipt retry, corruption and authorization loss.
- Perform owner-reviewed retention and orphan reconciliation dry runs,
  without deletion; review historical migration and signing gates.
- Review remaining lint/dependency warnings and legal/operational approvals.

Local verification:
    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint
    npm run test:rules
    cd backend && npm run typecheck && npm run test:local
    # from repository root:
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v

No production activation, release signing or cloud migration is implied.
