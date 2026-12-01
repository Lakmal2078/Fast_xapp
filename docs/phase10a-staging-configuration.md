# Phase 10A — offline staging configuration

Base: 047ad6d (merged PR #10). Branch fix/phase10-staging-configuration.
Local preparation only. No cloud resource creation, billing activation,
deployment, credential rotation, production data migration or publication.

## Android variant and safety boundary

The new `staging` build type is deliberately **synthetic/offline**. Its
application ID is com.aistudio.fastcash.lkapp.staging, separate from the
existing package. Version name suffix is -synthetic-staging. Launcher
label is Fast Cash — SYNTHETIC STAGING. It uses debug signing and its
FileProvider authority follows the new application ID. Production and
debug IDs and existing release configuration remain unchanged.

The staging variant resets inherited debug feature flags and backend
origin. It uses an invalid HTTPS backend origin, an empty private receipt
URL, the synthetic named database demo-fastcash-staging-db, and memory
cache configuration. Protected features remain disabled. The staging
manifest removes INTERNET and FirebaseInitProvider and prohibits cleartext.
MainActivity shows an offline staging screen, never AppContent, so it
does not start Firebase authentication, Firestore queries, payments,
WhatsApp, support links or exports. Shared code still contains the
existing production constants; this is not a full live staging UI.
No device/emulator acceptance is claimed. Live activation must be a
separate reviewed implementation after resource verification.

Only the exact synthetic staging Firebase fixture is accepted by
validateStagingFirebase before Google Services processing and pre-build.
This prevents fallback to the existing root Google Services JSON.
Variant-specific config files are ignored by Git. The generator never
overwrites an existing file. Do not use any actual Firebase credentials
in this variant, even if they are from a real staging project.

From repository root, only if the ignored staging config is absent:

    python3 scripts/write-ci-firebase-config.py --staging --output app/src/staging/google-services.json
    ./gradlew --offline --no-daemon --max-workers=2 :app:assembleStaging :app:testStagingUnitTest :app:lintStaging
    python3 scripts/check-generated-staging.py

The generated-artifact checker verifies the merged manifest (distinct
package, no Internet permission or FirebaseInitProvider, no cleartext,
no backup, private FileProvider), BuildConfig flags and URLs, and all
Google Services strings against the synthetic values. It does not prove
the final APK's identity or runtime behavior; verify the packaged
manifest and device behavior independently before later live acceptance.

Ordinary Android CI now prepares both synthetic config inputs and
verifies staging-generated artifacts alongside debug assembly, unit tests
and debug lint. The manual staging workflow compiles the separate
staging APK, runs its unit tests and lint, verifies generated artifacts,
and still never installs or runs the app against a live environment.
No workflow was dispatched. Release signing workflow is unchanged.

## Offline binding declaration plan

Phase 10's read-only Cloudflare inventory confirmed the existing
fastcash-android-staging Worker and D1 with a different production D1
binding. Neither Fast Cash Worker had receipt R2/Firebase bindings;
dedicated receipt buckets were not found. Firebase inventory/IAM and
billing remain unverified. No account or resource identifier from live
inventory is needed in the offline example.

    python3 scripts/check-staging-bindings.py --prepare-only --plan docs/examples/staging-plan.synthetic.json --wrangler-config docs/examples/wrangler-staging.synthetic.toml

The example contains fake IDs and deliberately nonexistent entrypoint;
it is not a deployable config. Tracked backend/wrangler.toml and
firebase.json are unchanged. The prepare-only mode requires both
environments' receipt and provisioning flags off and permits no R2
bucket. The existing acceptance mode requires staging RECEIPTS with
both staging flags true, production flags false, and allows no
production receipt bucket until approved. In both modes the checker
rejects shared D1/R2/KV declarations, extra staging D1/R2 aliases,
stage AI/KV, routes and service bindings. It checks declarations,
not cloud ownership, IAM, other binding types, network reachability,
public access, actual deploy settings or budget. Never use the example
to deploy or infer actual isolation.

## Synthetic verification

Python tests check fixture generation/exclusive creation, release
identity rejection, manifest protections, generated-artifact rejection
of wrong IDs/URLs/flags, Internet permission and Firebase provider,
and binding preparation without creating buckets. Existing offline
acceptance and backend tests remain in place. Actual generated staging
manifest, Firebase resources and BuildConfig were checked locally after
successful targeted Gradle configuration tasks.

## Next authorized work

- Confirm live Firebase inventory and plan/budget with read-only access.
- Review/upgrade vulnerable Wrangler and Firebase tooling before live use.
- Require verified independent Firebase project, named database, current
  staging D1 schema and provenance, private receipt bucket and explicit
  least-privilege access before introducing live staging config.
- Add separately reviewed live staging variant/activation and synthetic
  user journey. Stage must never share production Firebase identities,
  D1/R2 or support destinations; block protected completion until trusted
  key/evidence/persistence adapters are real.
- Keep production release, migration and deployment separately approved.
