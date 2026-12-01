# Fast Cash Sri Lanka (Android)

Official agent operations bridge between 1xBet player wallets and Fast Cash agents in Sri Lanka. Native Android application built using Kotlin, Jetpack Compose, and Material 3.

---

## 🌟 Key Features

- **Customer access** — Customer keys identify the owner of each request. The app shows that customer's history and profile.
- **Deposit and withdrawal requests** — Submit LKR 1,000–500,000 and receive a reference after the server has saved the request. Deposit receipts use an optional text reference.
- **Tracking** — Search your references, see a status timeline, and review decisions.
- **Languages** — English and Sinhala transaction labels, with English, Sinhala, and Tamil home content.
- **Notifications** — View local confirmations for your signed-in account.
- **Agent tools** — The administrative UI remains disabled pending a separately authorized agent workflow.
- **Human Channel Support & Responsible Gaming**:
  - Direct WhatsApp link to official agents (`+94765865387`).
  - Responsible gambling disclosure (18+ rules) and privacy policy.

---

## 🏗️ Architecture & Tech Stack

- **UI Framework**: Jetpack Compose, Material 3, Dark Neon Cyberpunk Theme (`#00E0FF` Cyan, `#FF2097` Pink).
- **State Management**: Android `ViewModel`, Kotlin Coroutines, and `StateFlow`.
- **Local Persistence**: Android Room Database (`AppDatabase`, `TransactionDao`, `NotificationDao`, `SettingsDao`, `Converters`).
- **Build System**: Gradle Kotlin DSL (`build.gradle.kts`, `settings.gradle.kts`, `libs.versions.toml`).
- **CI/CD Pipeline**: GitHub Actions with Automated Testing & Debug APK Build Artifacts.

---

## 🚀 Getting Started & Build Instructions

### Prerequisites
- Android Studio Ladybug | 2024.2+ or higher (or JDK 21)
- Android SDK Platform 35

### Building the Project
Clone the repository and run the Gradle build commands:

```bash
# Clone the repository
git clone https://github.com/Lakmal2078/fast_app.git
cd fast_app

# Run Unit Tests
./gradlew testDebugUnitTest

# Assemble Debug APK
./gradlew assembleDebug
```

The generated APK will be available in:
`app/build/outputs/apk/debug/app-debug.apk`

---

## 📁 Project Structure

```
fast_app/
├── .github/workflows/
│   └── android.yml            # Automated CI build and APK artifact generation
├── app/
│   ├── src/main/
│   │   ├── AndroidManifest.xml
│   │   ├── java/com/example/fastcash/
│   │   │   ├── MainActivity.kt
│   │   │   ├── data/
│   │   │   │   ├── local/      # Room AppDatabase, DAOs, TypeConverters
│   │   │   │   ├── model/      # Entity data models & Enums
│   │   │   │   └── repository/ # FastCash Repository & initial seeding
│   │   │   └── ui/
│   │   │       ├── components/ # TopBar and common Cyberpunk UI widgets
│   │   │       ├── screens/    # Home, Deposit, Withdraw, Track, Admin, Support
│   │   │       ├── theme/      # Colors, Typography, Shapes
│   │   │       └── viewmodel/  # FastCashViewModel & navigation states
│   │   └── res/                # Drawables, mipmaps, colors, themes, strings
│   └── build.gradle.kts
├── gradle/
│   ├── libs.versions.toml      # Dependency versions catalog
│   └── wrapper/                # Gradle wrapper configuration
├── build.gradle.kts
├── gradlew
└── settings.gradle.kts
```

---

## 🔒 Security & Responsible Gaming
Fast Cash LK is strictly intended for users 18 years of age and older. Always gamble responsibly.

## Customer transaction staging

The active Android application uses Firebase Auth and Firestore. The legacy
Worker/Room transport is separate. The debug build defaults to the non-routable
placeholder `https://synthetic.invalid/` for the legacy backend, not a live
staging endpoint. This does not disable Firebase networking: always use an
isolated Firebase configuration for testing.

Both staging Workers have `workers_dev = false` and `preview_urls = false`.
Do not enable public ingress to make a debug build work. Only after a restricted
HTTPS endpoint has been approved and provisioned, supply its actual origin via
`-PfastcashBackendUrl=https://approved-staging.example/` (example only).
Public workers.dev origins are rejected for debug and transaction-capable staging.
The compile-only `staging` variant remains synthetic and offline.
The `stagingTransaction` variant requires separate staging Firebase/signing
configuration and explicit `fastcashStagingBackendUrl` and
`fastcashStagingReceiptUrl` properties for live-capable builds.

For local backend verification, run `npm ci`, `npm run typecheck` and
`npm run test:local` from `backend/`. Use only synthetic data.
The legacy D1 API denies new withdrawals; it is not the production Android
transaction transport. No payment processor is connected. Follow the existing
[high-risk remediation](docs/high-risk-remediation.md) and
[medium-risk remediation](docs/medium-risk-remediation.md) rollout gates before
any live migration or deployment.

## Firebase and release security

The active Android UI uses Firebase Auth and a named Firestore database. The
Worker/Room implementation is retained separately for its existing staging
tests; do not treat it as the production Android transport.

1. Create or select an authorized Firebase project and register the Android
   application ID from app/build.gradle.kts. Register the debug and release
   SHA fingerprints in that project's Android app settings.
2. Enable Google sign-in, download the project-generated Android
   google-services.json and save it locally at app/google-services.json
   (ignored). The example file is illustrative only, not a usable config.
3. Verify the configured Firestore database ID against your own Firebase
   project. For testing use an isolated emulator/demo project; never use
   operational records.
4. The debug CI uses generated synthetic Firebase input. For signed releases, set GOOGLE_SERVICES_JSON as an Actions secret. See
   [security remediation runbook](docs/security-remediation.md) for key
   rotation, UID admin provisioning, storage migration and release signing.

Local signed release: export FASTCASH_KEYSTORE_PATH pointing to your private
PKCS12 keystore and FASTCASH_KEYSTORE_PASSWORD, FASTCASH_KEY_ALIAS,
FASTCASH_KEY_PASSWORD through a secure local environment; run
`./gradlew bundleRelease assembleRelease -PfastcashProductionReceiptUrl=https://approved-production.example/` (replace the example with the approved private receipt origin). Without signing configuration,
release builds are unsigned; debug builds continue using debug signing.
Never distribute an unsigned or debug-signed artifact as production.
