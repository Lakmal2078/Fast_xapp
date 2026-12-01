# Phase 5 — local production-readiness remediation

Base: merged main 3699073 (PR #5). Branch: fix/phase5-production-readiness.
No push, new merge commit, deployment, credentials rotation, production
data access or migration is authorized. The local main pointer was
fast-forwarded to the already merged remote history.

## Admin review and atomicity

- AdminReviewPolicy blocks protected completion, terminal/unknown status
  actions, repeated PROCESSING and return to PENDING. The review dialog
  closes/hides when current admin authorization is lost; buttons and
  ViewModel entry point apply the policy.
- The repository uses one Firestore transaction to read current membership
  and transaction, reject a stale status or updatedAt, and atomically
  update the status and create its notification. Firestore Rules still
  authorize the individual writes. The notification text is bounded to
  the rule limit, and the fallback payout message no longer includes a
  full bank account number.
- Rules prevent terminal status reversal and PROCESSING-to-PENDING
  transitions. Existing terminal records remain readable and same-status
  notes can still be edited by an authorized admin. Owner must approve
  operational impact and a trusted correction/escalation workflow.
- Emulator regression tests cover denied atomic batch rollback, permitted
  atomic batch, and terminal state guards. Android JVM tests cover the
  review policy. This is not a device-level concurrency test. Rules do
  not yet require all legacy clients to create the matching notification
  in the same transaction; only the revised client guarantees atomicity.

## Receipt preflight

The Worker rejects marker-only or truncated bodies, unsupported frame
types, oversized dimensions, invalid segment lengths, missing tables
and scans, and trailing data after EOI. The allowlist is single-scan,
8-bit baseline JPEG with 1 or 3 components, maximum 2048 x 2048,
4,194,304 pixels, 128 header segments and 255,000 bytes. Android
recompresses selected slips to JPEG with a maximum target dimension 960.
The baseline restriction must be validated with actual Android device
outputs before activation; progressive and multi-scan JPEG uploads are
intentionally rejected. The existing read path and object digests are
unchanged. The preflight does not fully decode pixels, verify all entropy
codes, detect malicious metadata/polyglots, or establish bank settlement.
Full trusted decoding, metadata stripping and malware validation remain
production gates. Test fixtures are synthetic 8x8 solid-color JPEGs.

## D1 cursor history (optional endpoint)

GET /api/transactions/page?limit=50
GET /api/transactions/page?limit=50&after=TIMESTAMP:ID

Returns {items,nextCursor}; null means end of current history. Default
50, maximum 100. Cursor uses descending timestamp + numeric row ID,
always scopes SQL to the authenticated customer, and uses parameterized
queries. Additive migration 004 adds the matching index. Existing
/api/transactions array response remains unchanged for legacy clients.
This is keyset pagination for the secondary D1 API, not the primary
Android Firestore history. No claim of a snapshot across concurrent
inserts; new rows may require a refresh. Primary Firestore cursor
pagination, complete pending-queue semantics and device integration
remain open. Apply the index only to approved isolated staging after
review; no database migration has been performed.

## Offline staging isolation preflight

Create an owner-reviewed local JSON plan outside the repo, using real
identifiers verified privately by the owner. Example uses placeholders:

    {
      "androidPackage": "com.example.synthetic",
      "staging": {
        "projectId": "demo-staging",
        "databaseId": "demo_staging_db",
        "workerOrigin": "https://stage.example.invalid/"
      },
      "production": {
        "projectId": "demo-production",
        "databaseId": "demo_production_db",
        "workerOrigin": "https://prod.example.invalid/"
      }
    }

Run against the exact intended staging inputs (not production):
    python3 scripts/check-staging-isolation.py --plan /private/approved-plan.json --google-services /private/staging-google-services.json --database-resource /private/staging-firebase-config.xml --worker-url https://stage.example.invalid/

The script checks declared project/database/Worker separation, exact
Firebase project and Android package, selected database resource and
HTTPS origin. It neither prints identifiers nor reads credentials from
external services. A pass does not prove that declared production
identifiers are accurate, that the Worker/D1/R2 bindings are isolated,
or that the compiled APK contains those inputs. Check generated resources,
effective build variant, all network endpoints and IAM separately before
launch. Do not install an APK built with production configuration as a
staging test. The current source-controlled database ID was not changed.

## Verification commands

    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint
    npm run test:rules
    cd backend && npm run typecheck && npm run test:local
    # from repo root
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v

Use the demo-only Firestore emulator config and synthetic data.
The existing live staging.py test is not run.

## Remaining release gates

- Owner-reviewed isolated Firebase, R2, D1, IAM and KMS integration; real
  staging device tests (including JPEG compatibility, stale review,
  session changes and transaction retries).
- Trusted settlement completion service and protected decryption with
  real audit/KMS, without exposing private keys or plaintext to clients.
- Historical receipt/code migration, credential restrictions/history,
  approved legacy-mode cutover, admin membership verification, and
  production signing identity.
- Full image decode/re-encode validation, edge rate limits, orphan
  reconciliation and retention. JPEG preflight is not a substitute.
- Primary Firestore cursor pagination and index rollout; remaining lint
  and dependency warnings. No speculative upgrades or resource deletions.
- Explicit operational/legal approval; production readiness not certified.

Do not disable the completion protections or re-enable the secondary
plaintext withdrawal endpoint as a rollback shortcut. Preserve existing
data and signing identity. Review and revert local commits individually
if necessary; no production action was taken.
