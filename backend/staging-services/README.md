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

Keep the Cloud Run Invoker IAM check enabled on both services and grant
`roles/run.invoker` only to the designated invoker service account. Audit
service and inherited IAM for public principals and keep
`allUsers` and `allAuthenticatedUsers` unbound. The external Worker connects
to the authenticated `run.app` endpoints.

Set `BROKER_AUDIENCE` to the exact `STAGING_BROKER_ORIGIN` URL and
`BROKER_INVOKER_EMAIL` to the same service account as `STAGING_INVOKER_EMAIL`.
The broker also verifies the signed Google ID token and the invoker email
before contacting the metadata server. The Worker sends the token in the
`Authorization` header. Verify that an unauthenticated broker call is denied
and the designated Worker binding can still fetch credentials before opening
staging upload.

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
The local Worker verifies signed test tokens. The loopback bridge maps them
to the original Auth emulator tokens for Firestore. The command does not exercise a signed Android APK or cloud IAM.
