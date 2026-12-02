# Fast Cash Sri Lanka

ශ්‍රී ලංකාවේ 1xBet පරිශීලක ගිණුම් (Player wallets) සහ Fast Cash නියෝජිතයින් (Agents) සම්බන්ධ කරන නිල මෙහෙයුම් පද්ධතියයි. මෙය Jetpack Compose Android යෙදුමක්, Cloud Firestore ආරක්ෂක නීති සහ Cloudflare Workers edge backend පද්ධතියකින් සමන්විත වේ.

[හැඳින්වීම](#හැඳින්වීම-overview) • [ප්‍රධාන විශේෂාංග](#ප්‍රධාන-විශේෂාංග-features) • [පද්ධති ව්‍යුහය](#පද්ධති-ව්‍යුහය-architecture) • [ආරම්භ කිරීම](#ආරම්භ-කිරීම-getting-started) • [Build Variants](#build-variants) • [ව්‍යාපෘති ව්‍යුහය](#ව්‍යාපෘති-ව්‍යුහය-project-structure) • [CI/CD සහ සත්‍යාපනය](#cicd-සහ-සත්‍යාපනය-verification)

> [!IMPORTANT]
> **18+ වගකීම් සහගත ක්‍රීඩා කිරීම (Responsible Gaming):** Fast Cash Sri Lanka වයස අවුරුදු 18 සහ ඊට වැඩි පරිශීලකයින් සඳහා පමණක් සීමා වේ. කිසිවිටෙක ණයට ගත් මුදල් භාවිතා නොකරන්න; විනෝදාස්වාදය ඉක්මවා යන්නේ නම් ක්‍රීඩා කිරීම නවත්වන්න.

## හැඳින්වීම (Overview)

Fast Cash Sri Lanka මගින් පරිශීලකයින් සහ සත්‍යාපිත නියෝජිතයින් අතර LKR තැන්පතු (Deposits) සහ මුදල් ආපසු ගැනීම් (Withdrawals) ක්‍රියාවලිය සජීවී පසු විපරම් (End-to-end tracking), සංකේතනය කළ ආරක්ෂක කේත (Encrypted withdrawal envelopes) සහ සේවාදායකය මගින් තහවුරු කළ රිසිට්පත් සත්‍යාපනය සමඟින් විධිමත් කරයි.

- **සක්‍රීය Android පද්ධතිය**: **Firebase Auth** (Android Credential Manager හරහා Google Sign-In) මගින් සත්‍යාපනය වන අතර නම් කරන ලද **Cloud Firestore** දත්ත ගබඩාවක් (`ai-studio-android-fastapp-747d6875-c19d-4d1e-be9f-324b78490f62`) සමඟ සම්බන්ධ වේ.
- **Edge API සහ AI සත්‍යාපනය**: **Cloudflare Workers** (`Hono`) API මගින් **Workers AI** හරහා බැංකු රිසිට්පත් OCR පරීක්ෂා කිරීම, **R2** ගබඩාවේ පුද්ගලික JPEG රිසිට්පත් තහවුරු කිරීම, **D1** හරහා Rate Limiting සහ Settlement Outbox ක්‍රියාවලිය හසුරුවයි.
- **පැරණි දේශීය ස්ථරය (Legacy Local Layer)**: Room දත්ත ගබඩාව (`AppDatabase`) සහ පැරණි D1 endpoints හුදකලා පරීක්ෂණ (Isolated tests) සහ දත්ත සංක්‍රමණ (Migration) කටයුතු සඳහා පමණක් තබා ඇති අතර සක්‍රීය නිෂ්පාදන සන්නිවේදනය සඳහා භාවිතා නොවේ.

## ප්‍රධාන විශේෂාංග (Features)

- **සත්‍යාපිත පරිශීලක සැසි**: Credential Manager හරහා Google Sign-In භාවිතා කරමින් එක් එක් පරිශීලකයාට (`uid`) අදාළ ගනුදෙනු ඉතිහාසය, සුරකින ලද Player IDs සහ බැංකු ගිණුම් තොරතුරු වෙන් වෙන්ව ආරක්ෂා කරයි.
- **තැන්පතු සහ මුදල් ආපසු ගැනීමේ ඉල්ලීම්**: සේවාදායකය මගින් නිකුත් කරන `TXN-<UUIDv4>` යොමු අංක, ඉක්මන් මුදල් තේරීම් (Quick presets) සහ `app_config/settings` හරහා පාලනය වන සීමාවන් සමඟ **LKR 1,000 – 500,000** අතර ගනුදෙනු සඳහා සහාය දක්වයි.
- **සංකේතනය කළ මුදල් ආපසු ගැනීමේ කේත**: RSA-OAEP SHA-256 යතුරු භාවිතා කර පරිශීලක උපාංගය තුළදීම සංකේතනය කර, එක් වරක් පමණක් ලිවිය හැකි `transactions/{id}/private/withdrawal` ලේඛන තුළ සුරක්ෂිත කරයි.
- **බැංකු රිසිට්පත් OCR සහ සත්‍යාපනය**: උපාංගය තුළ ක්‍රියාත්මක වන ML Kit text recognition සහ Cloudflare Workers AI (`@cf/meta/llama-3.2-11b-vision-instruct`) මගින් රිසිට්පත් දත්ත ලබා ගැනීම සහ R2 ගබඩා සත්‍යාපනය ඒකාබද්ධ කරයි.
- **සජීවී ගනුදෙනු පසු විපරම**: `PENDING` → `PROCESSING` → `COMPLETED` / `REJECTED` ලෙස සජීවී තත්ත්ව වෙනස්වීම්, යෙදුම තුළ දැනුම්දීම් මධ්‍යස්ථානය (Notification center) සහ නියෝජිත සටහන් පෙන්වයි.
- **ද්විභාෂා සහාය සහ සෘජු සම්බන්ධතා**: සිංහල සහ ඉංග්‍රීසි භාෂාවලින් ගනුදෙනු ලේබල (`values/`, `values-si/`), බහු-භාෂා මුල් පිටු අන්තර්ගතය සහ WhatsApp (`+94765865387`) හරහා සෘජු නියෝජිත සහාය ලබා දෙයි.

## පද්ධති ව්‍යුහය (Architecture)

| කොටස | තාක්ෂණය | වගකීම |
| :--- | :--- | :--- |
| **Android යෙදුම (`app/`)** | Kotlin 2.1, Jetpack Compose, Material 3, SDK 35 | පරිශීලක අතුරුමුහුණත, Credential Manager සත්‍යාපනය, Firestore සමමුහුර්තකරණය, ML Kit OCR, RSA-OAEP සංකේතනය |
| **ප්‍රධාන දත්ත සහ නීති (`firestore.rules`)** | Firebase Auth, Cloud Firestore | පරිශීලකයාට සීමා වූ දත්ත කියවීම, වෙනස් කළ නොහැකි දත්ත ආරක්ෂාව, තත්ත්ව මාරු පරීක්ෂාව |
| **Edge API (`backend/`)** | Cloudflare Workers, Hono, TypeScript | සත්‍යාපිත රිසිට්පත් OCR (`/api/slips/verify-ocr`), පුද්ගලික රිසිට්පත් තහවුරු කිරීම, D1 rate limiting |
| **ගබඩා සහ විගණන (`backend/schema.sql`)** | Cloudflare D1, Cloudflare R2, KV | විගණන ලොග් (Audit logs), rate-limit ගණක, settlement outbox, පුද්ගලික JPEG රිසිට්පත් ගබඩාව |
| **ස්වයංක්‍රීය පරීක්ෂණ (`scripts/`, `docs/`)** | Python 3, Node.js test runner, GitHub Actions | Offline සූදානම පරීක්ෂා කිරීම, Firestore emulator පරීක්ෂණ, D1 backup පෙරහුරු, release සත්‍යාපනය |

## ආරම්භ කිරීම (Getting Started)

### පූර්ව අවශ්‍යතා (Prerequisites)

- **JDK 21** (Temurin නිර්දේශ කෙරේ) සහ **Android SDK Platform 35** (හෝ Android Studio Ladybug `2024.2+`)
- **Node.js 24+** සහ **npm** (Cloudflare Workers backend සහ Firestore rules පරීක්ෂණ සඳහා)
- **Python 3.10+** (CI fixtures, staging හුදකලා පරීක්ෂණ සහ readiness validators සඳහා)
- **Firebase CLI** (`firebase-tools`, දේශීය emulator පරීක්ෂණ සඳහා `devDependencies` තුළ ඇතුළත් වේ)

### 1. Android යෙදුම සැකසීම

1. Repository එක clone කරන්න:
   ```bash
   git clone https://github.com/Lakmal2078/fast_app.git
   cd fast_app
   ```
2. දේශීය සංවර්ධන කටයුතු සඳහා Firebase සකසන්න:
   - **විකල්ප A (හුදකලා Firebase ව්‍යාපෘතියක්)**: Production නොවන හුදකලා Firebase ව්‍යාපෘතියක `com.aistudio.fastcash.lkapp` සහ ඔබේ debug SHA-1/SHA-256 fingerprints ලියාපදිංචි කර, Google Sign-In සක්‍රීය කර බාගත කළ ගොනුව `app/google-services.json` ලෙස සුරකින්න (උදාහරණයක් සඳහා `app/google-services.json.example` බලන්න).
   - **විකල්ප B (Synthetic Offline වින්‍යාසය)**: දේශීය compile කිරීම සහ unit tests සඳහා පමණක් synthetic configs ජනනය කරන්න:
     ```bash
     python3 scripts/write-ci-firebase-config.py --output app/google-services.json
     python3 scripts/write-ci-firebase-config.py --staging --output app/src/staging/google-services.json
     ```
3. Unit tests, lint ක්‍රියාත්මක කර debug APK එක ගොඩනඟන්න:
   ```bash
   ./gradlew testDebugUnitTest lintDebug assembleDebug
   ```
   සාදන ලද debug APK ගොනුව `app/build/outputs/apk/debug/app-debug.apk` හි පිහිටයි.

> [!NOTE]
> Debug builds සඳහා `BACKEND_BASE_URL` පෙරනිමියෙන් `https://synthetic.invalid/` වෙත යොමු වන අතර පොදු `*.workers.dev` ලිපින ප්‍රතික්ෂේප කරයි. අනුමත පුද්ගලික HTTPS staging endpoint එකක් පරීක්ෂා කිරීමට `-PfastcashBackendUrl=https://approved-staging.example/` ලබා දෙන්න.

### 2. Edge Backend (`backend/`)

Dependencies ස්ථාපනය කර, typecheck සහ දේශීය පරීක්ෂණ ක්‍රියාත්මක කරන්න:

```bash
cd backend
npm ci
npm run typecheck
npm test
```

Cloudflare Worker දේශීයව (locally) ධාවනය කිරීමට:

```bash
npm run dev
```

සේවා තත්ත්වය (Health status) `GET /api/status` හරහා ලබා ගත හැක (`GET /` මගින් `/api/status` වෙත `302` redirect වේ).

### 3. Firestore නීති සහ Readiness Validators

Repository මූල නාමාවලියේ (Root directory) සිට දේශීය Firestore emulator පරීක්ෂණ සහ Python සත්‍යාපන කට්ටලය ධාවනය කරන්න:

```bash
npm ci
npm run test:rules
python3 scripts/test-staging-rules.py
python3 scripts/check-readiness-offline.py
python3 -m unittest discover -s scripts/tests -v
```

## Build Variants

| Variant | Application ID | අරමුණ සහ සීමාවන් |
| :--- | :--- | :--- |
| **`debug`** | `com.aistudio.fastcash.lkapp` | දේශීය සංවර්ධන කටයුතු සඳහා; පෙරනිමියෙන් offline `https://synthetic.invalid/` backend භාවිතා කරන අතර `workers.dev` URLs ප්‍රතික්ෂේප කරයි. |
| **`staging`** | `com.aistudio.fastcash.lkapp.staging` | Compile කිරීම සඳහා පමණක් වන offline build එකකි (`SYNTHETIC_STAGING=true`); සජීවී සත්‍යාපනය, Firestore සහ බාහිර බෙදාගැනීම් අක්‍රීය කර ඇත. |
| **`stagingTransaction`** | `com.aistudio.fastcash.lkapp.staging.tx` | Debug කළ නොහැකි හුදකලා staging build එකකි; වෙනම staging `google-services.json`, PKCS#12 signing (`FASTCASH_STAGING_*`) සහ නිශ්චිත `fastcashStagingBackendUrl` / `fastcashStagingReceiptUrl` අගයන් (හෝ offline සඳහා `-PfastcashStagingSyntheticOffline=true`) අවශ්‍ය වේ. |
| **`release`** | `com.aistudio.fastcash.lkapp` | Minify සහ shrink කළ production ගොනුවකි; PKCS#12 signing අක්තපත්‍ර සහ `-PfastcashProductionReceiptUrl` අත්‍යවශ්‍ය වේ. |

### දේශීය Signed Release Build එකක් සෑදීම

ආරක්ෂිත දේශීය පරිසරයක ඔබේ PKCS#12 signing අක්තපත්‍ර export කර අනුමත පුද්ගලික receipt endpoint එක ලබා දෙන්න:

```bash
export FASTCASH_KEYSTORE_PATH="/path/to/keystore.p12"
export FASTCASH_KEYSTORE_PASSWORD="..."
export FASTCASH_KEY_ALIAS="..."
export FASTCASH_KEY_PASSWORD="..."

./gradlew bundleRelease assembleRelease -PfastcashProductionReceiptUrl=https://approved-production.example/
```

> [!CAUTION]
> කිසිවිටෙක unsigned හෝ debug-signed APK/AAB ගොනුවක් production සඳහා බෙදා නොහරින්න. එමෙන්ම staging builds කිසිවිටෙක production Firebase ව්‍යාපෘති හෝ Worker endpoints වෙත සම්බන්ධ නොකරන්න. ඕනෑම සජීවී යෙදවීමකට (Deployment) පෙර [Production Runbook](docs/production-runbook.md) සහ [Security Remediation Guide](docs/security-remediation.md) පරීක්ෂා කරන්න.

## ව්‍යාපෘති ව්‍යුහය (Project Structure)

```text
fast_app/
├── .github/workflows/          # CI/CD workflows (Android, backend, Firestore rules, release gates)
├── app/
│   ├── src/main/
│   │   ├── java/com/example/fastcash/
│   │   │   ├── MainActivity.kt
│   │   │   ├── data/
│   │   │   │   ├── local/      # Room AppDatabase, DAOs, TypeConverters
│   │   │   │   ├── model/      # Firestore සහ domain models, review policies, pagination
│   │   │   │   ├── remote/     # Retrofit/OkHttp clients සහ Firestore error mapping
│   │   │   │   ├── repository/ # FirestoreFastCashRepository සහ pending request store
│   │   │   │   ├── security/   # StagingIdentityGuard සහ RSA-OAEP WithdrawalSecretEnvelope
│   │   │   │   └── storage/    # PrivateReceiptStorage සහ WorkerReceiptStore
│   │   │   └── ui/
│   │   │       ├── components/ # TopBar, GoogleAuthHelper, SlipOcrHelper, WhatsAppHelper
│   │   │       ├── screens/    # Auth, Home, Deposit, Withdraw, Track, Admin, Support
│   │   │       ├── theme/      # Dark neon color palette, typography, shapes
│   │   │       └── viewmodel/  # FastCashViewModel සහ AuthenticatedSessionStore
│   │   └── res/                # Drawables, themes, ඉංග්‍රීසි සහ සිංහල string resources
│   └── build.gradle.kts
├── backend/
│   ├── migrations/             # Cloudflare D1 SQL migrations
│   ├── src/                    # Hono routes, Workers AI OCR, R2 receipts, KMS සහ D1 adapters
│   ├── tests/                  # Node.js backend integration සහ security unit tests
│   ├── schema.sql              # D1 database schema
│   └── wrangler.toml           # Cloudflare Workers environment bindings
├── docs/                       # Production gate checklists, remediation guides, operator runbook
├── scripts/                    # Offline validators, D1 backup rehearsals, CI config generators
├── firestore.rules             # Cloud Firestore ආරක්ෂක නීති
├── firestore.test.js           # Firestore emulator security rule tests
└── gradle/libs.versions.toml   # මධ්‍යගත Gradle dependency catalog
```

## CI/CD සහ සත්‍යාපනය (Verification)

`.github/workflows/` යටතේ ඇති GitHub Actions workflows මගින් ස්වයංක්‍රීය ගුණාත්මකභාවය සහ ආරක්ෂක සීමා පරීක්ෂා කෙරේ:

- **`android.yml`**: Synthetic Firebase configs ජනනය කර, `assembleDebug`, `testDebugUnitTest`, සහ `lintDebug` ක්‍රියාත්මක කර staging හුදකලා බව තහවුරු කරයි.
- **`backend-verification.yml`**: `backend/` තුළ `npm run typecheck`, `npm run test:local` සහ Python `scripts/tests` unit tests ක්‍රියාත්මක කරයි.
- **`firestore-rules.yml`**: දේශීය Firestore emulator එකට එරෙහිව `npm run test:rules` සහ `scripts/test-staging-rules.py` ධාවනය කරයි.
- **`production-readiness.yml`**: `stagingTransaction` වින්‍යාස පරීක්ෂණ, D1 backup පෙරහුරු (`scripts/rehearse-d1-backup.py`) සහ `scripts/check-readiness-offline.py` ඇතුළු සම්පූර්ණ PR offline gates ක්‍රියාත්මක කරයි.
- **`release-android.yml`**: `jarsigner`, `apksigner`, certificate SHA-256 fingerprints සහ Firebase ව්‍යාපෘති සම්බන්ධතා සත්‍යාපනය කරන අතින් ක්‍රියාත්මක කරන (`workflow_dispatch`) signed release pipeline එකකි.
