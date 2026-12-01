# Phase 9 — dependency and security hardening

Base: 6c11158 (merged PR #9); branch fix/phase9-security-hardening.
Local only. No push, new merge, deployment, production data access,
credential rotation, cloud provisioning, payment execution or migration.

## Dependency audit

On 2026-11-29, npm audit --package-lock-only --ignore-scripts --json
was run against both lockfiles. Only package metadata was sent to the
registry; no customer records or credentials were used. The audit
reported the following package-level findings (including propagated
dependency findings, not counts of unique exploits):

| Scope | Moderate | High | Critical | Total |
| --- | ---: | ---: | ---: | ---: |
| Root Firebase rules test tooling, unchanged | 14 | 5 | 0 | 19 |
| Backend before changes | 2 | 7 | 0 | 9 |
| Backend after changes | 1 | 7 | 0 | 8 |

Direct Hono updated from 4.13.13 to 4.13.23, pinned exactly.
Direct esbuild updated from 0.17.19 to 0.28.2, pinned exactly.
Installed from the existing npm cache with lifecycle scripts disabled,
and verified using local bundle/TypeScript/regression tests. Hono is no
longer flagged by the post-upgrade audit. The direct esbuild update fixes
its affected development-server version range, but Wrangler 3.114.17
still resolves nested esbuild 0.17.19; the finding remains in the tree.

Primary advisory links:
- https://github.com/advisories/GHSA-67mh-4wv8-2f99 (esbuild)
- https://github.com/advisories/GHSA-4m76-xfj5-7975 (Hono mount)
- https://github.com/advisories/GHSA-h7mg-cq63-vhpq (Hono middleware)
- https://github.com/advisories/GHSA-m9gg-hp2v-232j (grpc-js)
- https://github.com/advisories/GHSA-f596-whhp-79r4 (grpc-js)
- https://github.com/advisories/GHSA-2m5v-pch6-74hx (undici TLS)
- https://github.com/advisories/GHSA-8988-4f7v-96qf (OpenTelemetry)

Backend residual: @fastify/busboy, miniflare, sharp, undici, wrangler,
ws and zod (high), nested esbuild (moderate), all in the development
tooling dependency tree according to the npm audit. Do not run Wrangler
dev or deploy with unreviewed tooling. Audit recommends a major Wrangler
upgrade; this phase intentionally does not perform it because actual
Cloudflare compatibility/configuration acceptance is still pending.
Root high findings propagate from grpc-js 1.9.16 through Firebase
Firestore/rules testing; the installed Firestore package requires
~1.9.0, so forcing grpc-js 1.14.x would exceed its dependency range.
Root moderate findings include OpenTelemetry, glob, minimatch, uuid and
transitive Firebase CLI packages. Do not force npm audit fix or downgrade
the Firebase SDK/CLI to obsolete versions. Keep test tooling isolated.
Audit does not establish exploitability, comprehensive Android/Maven
vulnerability coverage or absence of vulnerabilities. Do not infer that
local-only tooling findings are vulnerabilities in the deployed APK.

## API validation

- Shared bounded JSON stream reader checks JSON media type, identity
  content encoding, declared length and actual streamed bytes, strict
  UTF-8 and object-only JSON. Excess streams are cancelled.
- Deposit requests cap at 4096 bytes, reject unknown fields, control
  characters and invalid value types. Existing valid request hash layout
  and accepted idempotency-key pattern remain unchanged; nullable optional
  values preserve legacy semantics.
- OCR requests cap total JSON bytes at 5 MiB plus 4096 and retain the
  prior 5 MiB base64 field limit. Expected amount and reference are
  bounded, only JPEG/PNG base64 is accepted, MIME prefixes must match
  magic bytes. Model output is bounded and type-checked; raw_text remains
  present but is empty, status stays UNMATCHED, confidence 0.
- Invalid requests return generic errors; tests use fake AI and synthetic
  images only. No provider invoked. JPEG/PNG signatures are a prefilter,
  not full image decoding, dimension/entropy validation or malware scan.
  OCR quota/edge rate limits and network timeouts require separate design.
  Existing valid clients using non-JSON media, unexpected fields, other
  image formats or relying on raw OCR text may need compatibility review.
- The unbounded legacy transaction list and disabled secondary withdrawal
  route are unchanged. No feature flags activated.

## Android lint and workflow safeguards

Four literal test dependency coordinates moved into the version catalog;
versions unchanged. Other lint warnings require compatibility review.
Ordinary Android CI no longer reads the Firebase configuration secret.
It generates a non-overwriting synthetic build-only Firebase config and
uses https://synthetic.invalid/ as the secondary debug backend URL.
The debug artifact is explicitly named synthetic-ci-debug-do-not-install,
retained for three days. Never install it to test a live environment.
The old staging journey used shared Firebase config, outdated access-key
login and a live synthetic deposit submission. It is replaced with a
main-only manual compile check using the same synthetic configuration.
No emulator installation or live journey is run. Reintroduce a device
journey only after isolated staging, correct current authentication and
explicit owner approval. This is an intentional workflow behavior change.

Release remains manual and now main-only, with checkout credentials
not persisted. The release environment must supply the independently
verified variables FASTCASH_RELEASE_FIREBASE_PROJECT_ID and
FASTCASH_RELEASE_CERT_SHA256 (certificate SHA-256 fingerprint) as well as
the existing signing/config secrets. Offline check rejects synthetic
project ID and ambiguous package; final APK and AAB leaf signer must both
match the declared fingerprint. AAB verification rejects unsigned-entry
warnings. Artifact retention is seven days. Maintain environment required
reviewers and restricted branch settings in GitHub independently. These
variables were not set, signing was not run with real keys, and actual
release build/verification remains pending. No secrets printed or rotated.

## Verification and next actions

Use local synthetic checks:
    cd backend && npm run typecheck && npm run test:local
    # from repository root
    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests -v
    ./gradlew --offline --no-daemon assembleDebug testDebugUnitTest lint

Firestore uses the isolated demo emulator. Release verifier Python tests
include wrong project, duplicate package, synthetic config refusal,
wrong/multiple/missing certificate and exclusive creation. An ephemeral
synthetic JAR signing fixture checks real keytool text; APK certificate
text is simulated. No actual release signed.

Remaining blockers: major tooling upgrades with compatibility tests,
Android advisory review, remaining lint, real isolated staging/IAM and
device tests, actual KMS/evidence/persistence integration, full receipt
validation and retention, historical migration, signed release and
operational/legal approvals. Local tests are not production readiness.
