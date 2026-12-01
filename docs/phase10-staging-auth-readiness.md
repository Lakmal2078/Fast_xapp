# Phase 10 — authentication and IAM readiness (local only)

Base 2642527 (merged PR #12). Branch fix/phase10-staging-auth-readiness.
Read-only cloud inspection and local tests/configuration review only.
No live provider activation, signing credential generation/rotation, IAM
changes, rules deployment, data writes, billing activation or publication.

## Verified staging metadata (2026-11-29)

Project prime-rainfall-481300-s8: billing disabled. Firebase Android app
inventory returns the single com.aistudio.fastcash.lkapp.staging package.
SHA certificate inventory returned HTTP 200 and zero registered fingerprints.
Auth config and google.com provider returned HTTP 404. Rules release list
returned HTTP 200 with zero releases; do not infer a deployed deny-all rule.
The private client config has no web or Android OAuth clients. The offline
checker confirms distinct project ID, project number, app ID and client
package relative to the local production config, with no shared OAuth IDs.

Project IAM role metadata shows one binding member each for
roles/firebase.managementServiceAgent, roles/firebase.sdkAdminServiceAgent,
roles/firebaserules.system, roles/firestore.serviceAgent,
roles/iam.serviceAccountTokenCreator and roles/owner. Service account
inventory contains one account. These counts do not establish principal
ownership, inherited permissions, key safety or effective least privilege.
Do not remove service agent roles. No service account or key material read.

The existing offline staging APK signer fingerprints were inspected with
apksigner. That build uses debug signing; its certificate is not approved
for live authentication. Do not register it simply because it can sign the
offline APK. No certificate was uploaded and no signing key created.

## Proposed activation gates (separate explicit approval required)

1. Verify billing is still disabled and exact staging project/app identity.
   Obtain an independently approved staging-only signing certificate, distinct
   from production and shared/debug/CI signing. Keep private key outside Git.
   Independently compare the signed APK package and SHA-1/SHA-256 fingerprints
   with the approved identity and the Firebase registration. Never copy
   production credentials. No live APK created in this phase.
2. Authorize and publish the staging deny-all bootstrap rules before permitting
   client connectivity. Confirm deployed release and negative access tests.
3. Configure Google sign-in on the staging project only (support contact,
   consent/test-user settings, signing SHA fingerprints and staging web OAuth
   client as applicable). Verify provider state and freshly retrieve staging
   config to its private location; never replace the offline fixture. Only
   owner-approved dedicated test accounts; no anonymous/phone provider or
   production identities. Google provider setup and users not created here.
4. Keep the human owner's privileged setup access separate from application
   runtime. Review effective IAM, inherited permissions and any service
   account impersonation grants before approving narrowly scoped staging-only
   roles. Use temporary/keyless access where supported. No Owner/Editor
   grants, service account private keys or production service identities
   in Android or the Worker. Existing Worker receipt/provisioning access
   forwards Firebase ID tokens to Firestore; it does not need a service
   account key for that path. Trusted server operations bypass rules and
   require separately scoped IAM, durable audit and independent review.
5. Review and authorize candidate rules/indexes and server-only tester/admin
   grants for synthetic accounts. Keep completion denied and protected feature
   flags off pending storage/KMS/settlement integration. Verify token audience,
   UID authorization, revocation, cross-project denial and real queries before
   enabling live testing. IAM and auth are not activated by local tests.

## Local configuration preflight

    python3 scripts/check-staging-auth-review.py --staging-google-services /private/staging/google-services.json --production-google-services app/google-services.json

The checker validates project/app separation, one staging client, nonshared
OAuth client IDs and Android OAuth package/fingerprint shape. It reports
whether web/Android OAuth clients are present; their absence is a readiness
blocker, not a malformed isolated config. It cannot verify OAuth ownership,
provider state, approved signing certificate or effective IAM. Always returns
liveActivationAuthorized false. No actual configuration values printed.
Never commit either client configuration or signing material.

## Candidate rules CI

    PYTHONDONTWRITEBYTECODE=1 python3 scripts/test-staging-rules.py

The runner derives the candidate rules inside a disposable directory and
launches only a localhost emulator using the fixed demo project. It removes
common cloud credential/project environment overrides; it neither deploys nor
copies production Firebase deployment configuration. The existing production
rules test remains unchanged. CI now runs the staging candidate test after
the existing rules suite. Exact runner verified in a disposable local
checkout-shaped directory with existing pinned cached npm dependencies.

## Remaining blockers

No live Auth configuration, SHA registration, effective IAM proof, deployed
rules, indexes, D1 provenance/migrations, private R2, live staging APK or
device acceptance. Existing offline APK and production build sources
unchanged. No new Android/backend test run necessary for these local
Python/CI/docs changes; prior results remain separate.
