import groovy.json.JsonSlurper
import java.net.URI

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.google.services)
}

// Staging workers.dev and preview URLs are intentionally disabled.
val offlineBackendUrl = "https://synthetic.invalid/"
fun validRestrictedBackendUrl(url: String): Boolean {
    if (!url.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]+)?/"))) return false
    val uri = URI(url)
    val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
    return host != "workers.dev" && !host.endsWith(".workers.dev") &&
        (uri.port == -1 || uri.port in 1..65535)
}

val debugBackendUrl = providers.gradleProperty("fastcashBackendUrl")
    .orElse(offlineBackendUrl).get()
require(validRestrictedBackendUrl(debugBackendUrl)) {
    "fastcashBackendUrl must be an approved HTTPS origin; workers.dev staging URLs are disabled"
}

// Release credentials are supplied only by the local environment or CI.
val releaseSigningValues = listOf(
    "FASTCASH_KEYSTORE_PATH", "FASTCASH_KEYSTORE_PASSWORD",
    "FASTCASH_KEY_ALIAS", "FASTCASH_KEY_PASSWORD"
).associateWith { providers.environmentVariable(it).orNull }
val hasReleaseSigning = releaseSigningValues.values.all { !it.isNullOrBlank() }
require(releaseSigningValues.values.all { it.isNullOrBlank() } || hasReleaseSigning) {
    "Supply all four FASTCASH release signing environment variables"
}

val stagingSigningValues = listOf(
    "FASTCASH_STAGING_KEYSTORE_PATH", "FASTCASH_STAGING_KEYSTORE_PASSWORD",
    "FASTCASH_STAGING_KEY_ALIAS", "FASTCASH_STAGING_KEY_PASSWORD"
).associateWith { providers.environmentVariable(it).orNull }
val hasStagingSigning = stagingSigningValues.values.all { !it.isNullOrBlank() }
require(stagingSigningValues.values.all { it.isNullOrBlank() } || hasStagingSigning) {
    "Supply all four FASTCASH_STAGING signing environment variables"
}
val stagingTxOffline = providers.gradleProperty("fastcashStagingSyntheticOffline").orNull == "true"
val productionReceiptUrl = providers.gradleProperty("fastcashProductionReceiptUrl").orElse("").get()
val validProductionReceiptUrl = productionReceiptUrl.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]+)?/"))
require(productionReceiptUrl.isEmpty() || validProductionReceiptUrl)


android {
    namespace = "com.example.fastcash"
    compileSdk = 35

    defaultConfig {
        buildConfigField("boolean", "SYNTHETIC_STAGING", "false")
        buildConfigField("boolean", "WITHDRAWAL_CODE_ENCRYPTION_ENABLED", "false")
        buildConfigField("boolean", "TRANSACTION_WINDOW_ENABLED", "false")
        buildConfigField("boolean", "MEMORY_CACHE_ENABLED", "false")
        buildConfigField("String", "RECEIPT_STORAGE_MODE", "\"firestore_base64\"")
        buildConfigField("String", "PRIVATE_RECEIPT_BASE_URL", "\"\"")
        applicationId = "com.aistudio.fastcash.lkapp"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "BACKEND_BASE_URL", "\"https://fastcash-backend.lakmal-gamage.workers.dev/\"")
    }

    signingConfigs {
        getByName("debug") {
            val ks = file("${rootDir}/debug.keystore")
            if (ks.exists()) {
                storeFile = ks
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseSigningValues.getValue("FASTCASH_KEYSTORE_PATH")!!)
                storeType = "PKCS12"
                storePassword = releaseSigningValues.getValue("FASTCASH_KEYSTORE_PASSWORD")
                keyAlias = releaseSigningValues.getValue("FASTCASH_KEY_ALIAS")
                keyPassword = releaseSigningValues.getValue("FASTCASH_KEY_PASSWORD")
            }
        }
        if (hasStagingSigning) {
            create("stagingTx") {
                storeFile = file(stagingSigningValues.getValue("FASTCASH_STAGING_KEYSTORE_PATH")!!)
                storeType = "PKCS12"
                storePassword = stagingSigningValues.getValue("FASTCASH_STAGING_KEYSTORE_PASSWORD")
                keyAlias = stagingSigningValues.getValue("FASTCASH_STAGING_KEY_ALIAS")
                keyPassword = stagingSigningValues.getValue("FASTCASH_STAGING_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("boolean", "WITHDRAWAL_CODE_ENCRYPTION_ENABLED",
                (providers.gradleProperty("fastcashWithdrawalEncryption").orNull != "false").toString())
            buildConfigField("boolean", "TRANSACTION_WINDOW_ENABLED",
                (providers.gradleProperty("fastcashTransactionWindow").orNull == "true").toString())
            buildConfigField("boolean", "MEMORY_CACHE_ENABLED",
                (providers.gradleProperty("fastcashMemoryCache").orNull == "true").toString())
            val receiptMode = providers.gradleProperty("fastcashReceiptMode").orElse("firestore_base64").get()
            val receiptUrl = providers.gradleProperty("fastcashPrivateReceiptUrl").orElse("").get()
            require(receiptMode in listOf("firestore_base64", "object_storage"))
            require(receiptMode != "object_storage" || receiptUrl.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]+)?/")))
            buildConfigField("String", "RECEIPT_STORAGE_MODE", "\"$receiptMode\"")
            buildConfigField("String", "PRIVATE_RECEIPT_BASE_URL", "\"$receiptUrl\"")
            signingConfig = signingConfigs.getByName("debug")
            buildConfigField("String", "BACKEND_BASE_URL", "\"$debugBackendUrl\"")
        }
        // Compile-only staging: never inherit a live URL or opt-in flag from debug.
        create("staging") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-synthetic-staging"
            matchingFallbacks += listOf("debug")
            signingConfig = signingConfigs.getByName("debug")
            buildConfigField("boolean", "SYNTHETIC_STAGING", "true")
            buildConfigField("boolean", "WITHDRAWAL_CODE_ENCRYPTION_ENABLED", "false")
            buildConfigField("boolean", "TRANSACTION_WINDOW_ENABLED", "false")
            buildConfigField("boolean", "MEMORY_CACHE_ENABLED", "true")
            buildConfigField("String", "RECEIPT_STORAGE_MODE", "\"firestore_base64\"")
            buildConfigField("String", "PRIVATE_RECEIPT_BASE_URL", "\"\"")
            buildConfigField("String", "BACKEND_BASE_URL", "\"https://synthetic.invalid/\"")
        }
        // Isolated transaction-capable staging APK (Phase 17 / Task 2):
        // Unconditional .staging.tx identity, non-debuggable, fail-closed Firebase/URL/signing checks.
        create("stagingTransaction") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".staging.tx"
            versionNameSuffix = "-staging-tx"
            isDebuggable = false
            matchingFallbacks += listOf("debug")
            signingConfig = if (hasStagingSigning) {
                signingConfigs.getByName("stagingTx")
            } else {
                signingConfigs.getByName("debug")
            }
            val prodHost = "fastcash-backend.lakmal-gamage.workers.dev"
            val stagingReceiptUrl = if (stagingTxOffline) {
                "https://synthetic.invalid/"
            } else {
                providers.gradleProperty("fastcashStagingReceiptUrl").orNull ?: ""
            }
            val stagingBackendUrl = if (stagingTxOffline) {
                "https://synthetic.invalid/"
            } else {
                providers.gradleProperty("fastcashStagingBackendUrl").orNull ?: ""
            }
            val stagingFirestoreDb = providers.gradleProperty("fastcashStagingFirestoreDb")
                .orElse("(default)").get()
            resValue("string", "firestore_database_id", stagingFirestoreDb)
            buildConfigField("boolean", "SYNTHETIC_STAGING", "false")
            buildConfigField("boolean", "WITHDRAWAL_CODE_ENCRYPTION_ENABLED", "true")
            buildConfigField("boolean", "TRANSACTION_WINDOW_ENABLED", "true")
            buildConfigField("boolean", "MEMORY_CACHE_ENABLED", "true")
            buildConfigField("String", "RECEIPT_STORAGE_MODE", "\"object_storage\"")
            buildConfigField("String", "PRIVATE_RECEIPT_BASE_URL", "\"$stagingReceiptUrl\"")
            buildConfigField("String", "BACKEND_BASE_URL", "\"$stagingBackendUrl\"")
            // Note: runtime URL/signing checks are enforced in validateStagingTransactionConfig
            // so unrelated debug/staging Gradle tasks still configure without live staging URLs.
            extra["stagingReceiptUrl"] = stagingReceiptUrl
            extra["stagingBackendUrl"] = stagingBackendUrl
            extra["stagingFirestoreDb"] = stagingFirestoreDb
            extra["prodHost"] = prodHost
        }
        release {
            buildConfigField("boolean", "WITHDRAWAL_CODE_ENCRYPTION_ENABLED", "true")
            buildConfigField("String", "RECEIPT_STORAGE_MODE", "\"object_storage\"")
            buildConfigField("String", "PRIVATE_RECEIPT_BASE_URL", "\"$productionReceiptUrl\"")

            if (hasReleaseSigning) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            buildConfigField("String", "BACKEND_BASE_URL", "\"https://fastcash-backend.lakmal-gamage.workers.dev/\"")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    kotlinOptions {
        jvmTarget = "21"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)

    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    // Firebase & Google Sign-In
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.messaging)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.mlkit.text.recognition)
    implementation(libs.androidx.biometric)

    // Networking & Serialization
    implementation(libs.retrofit)
    implementation(libs.retrofit.converter.gson)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.gson)

    debugImplementation(libs.androidx.ui.tooling)
    testImplementation(libs.junit)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
}

// The Google Services plugin can otherwise fall back to app/google-services.json.
// Validate both the variant-specific input and any higher-priority staging override.
val stagingFirebase = layout.projectDirectory.file("src/staging/google-services.json")
val stagingFixture = rootProject.layout.projectDirectory.file("scripts/fixtures/synthetic-staging-google-services.json")
val validateStagingFirebase = tasks.register("validateStagingFirebase") {
    inputs.file(stagingFixture)
    inputs.files(stagingFirebase)
    doLast {
        val candidate = stagingFirebase.asFile
        val expected = stagingFixture.asFile
        require(candidate.isFile && expected.isFile) { "Generate the synthetic staging Firebase configuration first" }
        val parse = JsonSlurper()
        require(parse.parse(candidate) == parse.parse(expected)) {
            "Staging Firebase configuration must match the synthetic fixture"
        }
        // Reject alternative locations that could take precedence in plugin selection.
        val alternative = fileTree("src") {
            include("**/google-services.json")
        }.files.filter { it.parentFile.name.contains("staging", ignoreCase = true) &&
            it.parentFile.name != "stagingTransaction" &&
            it.canonicalFile != candidate.canonicalFile }
        require(alternative.isEmpty() && !file("google-services/staging/google-services.json").exists()) {
            "Ambiguous staging Firebase configuration"
        }
    }
}

val stagingTxFirebase = layout.projectDirectory.file("src/stagingTransaction/google-services.json")
val stagingTxFixture = rootProject.layout.projectDirectory.file("scripts/fixtures/synthetic-staging-tx-google-services.json")
val validateStagingTransactionConfig = tasks.register("validateStagingTransactionConfig") {
    inputs.file(stagingTxFixture)
    inputs.files(stagingTxFirebase)
    doLast {
        val candidate = stagingTxFirebase.asFile
        require(candidate.isFile) {
            "Missing app/src/stagingTransaction/google-services.json; production fallback is forbidden"
        }
        val alternative = fileTree("src") {
            include("**/google-services.json")
        }.files.filter { it.parentFile.name.equals("stagingTransaction", ignoreCase = true) &&
            it.canonicalFile != candidate.canonicalFile }
        require(alternative.isEmpty() && !file("google-services/stagingTransaction/google-services.json").exists()) {
            "Ambiguous stagingTransaction Firebase configuration"
        }
        val parse = JsonSlurper()
        @Suppress("UNCHECKED_CAST")
        val parsed = parse.parse(candidate) as Map<String, Any?>
        if (stagingTxOffline) {
            val expected = parse.parse(stagingTxFixture.asFile)
            require(parsed == expected) {
                "Offline stagingTransaction build must use the synthetic-staging-tx fixture"
            }
        } else {
            require(hasStagingSigning) {
                "Live-capable stagingTransaction build requires FASTCASH_STAGING signing environment variables"
            }
            val prodHost = "fastcash-backend.lakmal-gamage.workers.dev"
            val receiptUrl = providers.gradleProperty("fastcashStagingReceiptUrl").orNull ?: ""
            val backendUrl = providers.gradleProperty("fastcashStagingBackendUrl").orNull ?: ""
            require(validRestrictedBackendUrl(receiptUrl) && receiptUrl != offlineBackendUrl && !receiptUrl.contains(prodHost)) {
                "Invalid or production fastcashStagingReceiptUrl"
            }
            require(validRestrictedBackendUrl(backendUrl) && backendUrl != offlineBackendUrl && !backendUrl.contains(prodHost)) {
                "Invalid or production fastcashStagingBackendUrl"
            }
        }
        @Suppress("UNCHECKED_CAST")
        val projectInfo = parsed["project_info"] as? Map<String, Any?> ?: error("Missing project_info")
        val projectId = projectInfo["project_id"]?.toString() ?: ""
        require(projectId.isNotBlank() && !projectId.contains("production", ignoreCase = true) && projectId != "fastcash-prod") {
            "Rejected production or blank Firebase project_id in stagingTransaction"
        }
        @Suppress("UNCHECKED_CAST")
        val clients = parsed["client"] as? List<Map<String, Any?>> ?: error("Missing clients")
        val packages = clients.mapNotNull {
            @Suppress("UNCHECKED_CAST")
            ((it["client_info"] as? Map<String, Any?>)?.get("android_client_info") as? Map<String, Any?>)?.get("package_name")?.toString()
        }
        require("com.aistudio.fastcash.lkapp.staging.tx" in packages && "com.aistudio.fastcash.lkapp" !in packages) {
            "stagingTransaction google-services.json must target com.aistudio.fastcash.lkapp.staging.tx only"
        }
    }
}

tasks.configureEach {
    if (name == "processStagingGoogleServices" || name == "preStagingBuild") {
        dependsOn(validateStagingFirebase)
    }
    if (name == "processStagingTransactionGoogleServices" || name == "preStagingTransactionBuild") {
        dependsOn(validateStagingTransactionConfig)
    }
}

// Compiling locally is allowed, but never package an operational release with a missing receipt service.
val verifyProductionReceiptConfiguration = tasks.register("verifyProductionReceiptConfiguration") {
    doLast {
        check(validProductionReceiptUrl) { "Set -PfastcashProductionReceiptUrl to the approved production HTTPS receipt endpoint." }
    }
}
tasks.matching { it.name in listOf("packageRelease", "bundleRelease", "assembleRelease") }.configureEach {
    dependsOn(verifyProductionReceiptConfiguration)
}
