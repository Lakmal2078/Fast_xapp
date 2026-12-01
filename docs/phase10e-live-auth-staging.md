# Phase 10E — isolated live staging authentication-only APK

This local opt-in module is separate from the payment application and its
offline synthetic staging build. It uses the same registered staging package
(com.aistudio.fastcash.lkapp.staging), but not the same signing certificate
as the offline debug-signed APK. Android cannot install both simultaneously
or upgrade one to the other across different signers. Do not uninstall an
existing APK automatically. Use a dedicated test device/profile with the
package absent and owner approval.

## Verified inputs and scope

The staging Google provider is enabled, SHA-1 and SHA-256 registrations
match the exported dedicated public certificate, and the refreshed private
Android configuration contains matching Android OAuth and web OAuth clients.
The staging default Firestore database has deny-all client rules, five READY
composite indexes and five sensitive-field exemptions. Billing remains
disabled. Staging D1 additive migrations 002–004 are present. Private R2
is still unavailable. No cloud configuration is changed by this module.

The module is included only with fastcashEnableLiveAuth=true. The sole enabled
build type is liveAuth. No dependency on :app, Firestore, database, payment,
receipt, WhatsApp or backend API code. No production endpoint. Manual named
Firebase app initialization uses only reviewed staging project/app/API key
and web OAuth ID; remove the automatic default Firebase initialization
provider. Build config requires an outside-repo input pinned by SHA-256,
project/package checks, and exact registered Android OAuth SHA-1. Do not
copy the real client config into Git or overwrite the existing offline fixture.

A runtime package/current signer SHA-256 check precedes Firebase setup.
No debug or release fallback signing. The APK produced by Gradle is unsigned,
and is intentionally not installable. Certificate ownership and matching
private key possession must be proven by owner signing; we do not access
the password, private key or signing material. No production signing
certificate available for independent comparison; staging certificate
is distinct from the previously verified offline debug certificate.

The UI supports explicit Google login/sign-out only, no automatic sign-in
or display/logging of tokens or account identifiers. Firebase sign-in can
create an Auth user; use only independently approved dedicated test accounts.
This is not a server-side OAuth/tester allowlist; the deny-all database rules
remain the actual Firestore access barrier. No real user data or money.
No payment app runtime, app data writes, UID grants or receipt upload.
Google SDKs may contact their own authentication/support endpoints.

## Local build and verification

From the repo root, use the private refreshed staging input:

    ./gradlew --offline --no-daemon --max-workers=2 \
      -PfastcashEnableLiveAuth=true \
      -PfastcashLiveAuthConfig=/private/staging/google-services.json \
      :staging-auth:assembleLiveAuth :staging-auth:testLiveAuthUnitTest :staging-auth:lintLiveAuth

    python3 scripts/check-live-auth-apk.py \
      staging-auth/build/outputs/apk/liveAuth/staging-auth-liveAuth-unsigned.apk \
      --build-tools /root/Android/Sdk/build-tools/35.0.0 \
      --config /private/staging/google-services.json --unsigned

After a successful build the owner may sign interactively with the existing
dedicated staging keystore; do not put passwords in command lines, scripts,
Gradle properties, CI, Git or chat. Use apksigner sign --ks <private keystore>
--ks-key-alias fastcash-staging-only --out <private signed APK> <unsigned APK>.
Repeat the verifier without --unsigned before installing. It verifies the
APK signature and exact public certificate fingerprint. The verifier scans
known forbidden components/code, resources and manifest; not a formal proof
of network behavior. The private generated build output contains client
configuration, so do not distribute it publicly.

## Local build and device acceptance evidence — 2026-11-29

- Offline Gradle assembleLiveAuth, testLiveAuthUnitTest and lintLiveAuth
  succeeded (56 tasks; 3m13s). SigningGate test: 1 passed, 0 failures.
  Existing Python regression suite: 18 passed. Generated offline staging
  isolation check passed. Lint: 0 errors, 6 warnings (OldTargetApi,
  CredentialManagerSignInWithGoogle, GradleDependency, DataExtractionRules,
  MissingApplicationIcon, UseTomlInstead). No production dependency changes.
- Unsigned APK: 9,175,352 bytes; SHA-256
  226d72b8b87d84ceec9c906d0f046428240838178b9385107f10560247a22aa0.
- Owner signed APK with dedicated certificate; APK signature scheme v3,
  single RSA 3072-bit signer. SHA-1 and SHA-256 match verified registration.
  Signed APK: 9,198,411 bytes; SHA-256
  45a8fcc98f2a1913f4856962b356b8797f23d29f8a056f3497b11e96bd063e87.
  Signed and unsigned isolation verifiers passed.
- One authorized Android 15 (SDK 35) device with Play Services. Staging
  package absent before install; production package present and untouched.
  Verified signed staging APK installed and LiveAuthActivity launched.
- Owner manually completed Google sign-in using test account. Device UI
  inspection observed staging success message and enabled sign-out button.
- Owner manually signed out. Initial UI inspection found no staging nodes;
  existing staging task was brought to foreground (HOT, no activity restart).
  Subsequent UI inspection observed signed-out message, enabled sign-in,
  disabled sign-out, and absence of prior login success message.
- Source calls FirebaseAuth.signOut() before credential-state clearing and
  displaying sign-out confirmation. This is UI and source evidence of local
  session sign-out, not independent inspection of SDK token state, credential
  provider success, or server-side token revocation. No account identifiers,
  passwords, private keys or tokens collected. No actual network trace,
  cancellation test, process-restart test or authenticated Firestore probe.
  Previously verified unauthenticated probe returned HTTP 403.

## Remaining gates

Authentication-only device journey passed; full Phase 10E transaction
acceptance remains incomplete. Do not enable Firestore client access before
separate test grants and candidate rules review. Worker runtime remains
unchanged (DB only); R2 billing verification, trusted encryption/settlement
and actual synthetic transaction journeys remain blocked. No deployment,
billing activation, push or merge. APKs, client configuration and signing
material remain outside Git or ignored build output.
