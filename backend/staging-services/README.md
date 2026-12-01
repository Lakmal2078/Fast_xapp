# Staging receipt services

Use this image for two IAM-protected Cloud Run services. Set SERVICE_MODE
to broker or processor. Give the broker a dedicated staging Google service
identity. Its metadata access token inherits that identity's permissions.
Give the processor an identity without Firestore permissions. It requires
a ClamAV daemon with current signatures on the configured CLAMD_SOCKET.
The image does not include the scanner or its signatures.

The Worker module src/staging-receipt-services.ts has two named entrypoints.
Bind StagingTokenBroker to FIRESTORE_TOKEN_BROKER and StagingReceiptProcessor
to RECEIPT_PROCESSOR in the isolated receipt Worker. Deploy the adapter
with public routes and previews disabled. Pin each STAGING_*_ORIGIN to its
Cloud Run service origin. STAGING_GOOGLE_IDENTITY must implement
POST /id-token with an audience allowlist and return a short-lived Google
ID token. The implementation in src/staging-google-identity.ts exchanges a trusted OIDC
assertion through Google STS, then uses IAM Credentials to mint the token.
Deploy it without public routes. Bind STAGING_OIDC_ASSERTION to an approved
workload OIDC issuer adapter. Configure STAGING_WIF_PROVIDER and
STAGING_INVOKER_EMAIL and the same two allowed origins. Grant the federated
principal only the ability to mint an ID token for that invoker. Grant the
invoker access only to the two staging services.

Keep staging upload off until the identity service, scanner, ingress and
bindings are verified. Then use synthetic accounts and a synthetic JPEG to
check authorized upload and download, owner isolation and scanner failure.

From backend, run:
`python3 -m unittest discover -s staging-services -v`

## Local end-to-end check without cloud billing

Start a local ClamAV daemon with signatures available, and set CLAMD_SOCKET to
its Unix socket. Install the repo's pinned npm dependencies in both the root
and backend, and install the Python requirements. From the repo root run:

```sh
CLAMD_SOCKET=/path/to/clamd.sock PYTHONDONTWRITEBYTECODE=1 python3 scripts/test-local-receipt-staging.py
```

The runner starts loopback-only Auth and Firestore emulators for a disposable
demo project and a local JPEG processor. The test uses SQLite via the D1 test adapter and an in-memory R2 test
adapter, the staging receipt handler and real candidate Firestore rules. The Google
token broker is replaced only in the test with the emulator administrator.
The Auth emulator's unsigned tokens are translated only at the local test
boundary. The command does not exercise a signed Android APK or cloud IAM.
