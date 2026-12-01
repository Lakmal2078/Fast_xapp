import groovy.json.JsonSlurper
import java.security.MessageDigest

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val expectedProject = "prime-rainfall-481300-s8"
val expectedPackage = "com.aistudio.fastcash.lkapp.staging"
val expectedSha1 = "018b50c278572dbbf03de2fb26b96f469c3649d3"
val expectedSha256 = "acf69a85ff2d8231635be38ab0496f9ac93d26bdca886c2047187f8b34501e79"
// Digest of the independently retrieved, verified private staging client config.
// Deliberately require a new review if any bytes in this configuration change.
val expectedConfigDigest = "b0f7a67e69d205f472258dc495ba40073aa65cb67c4eddd5b96c5294c2494d5f"
fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
    .joinToString("") { "%02x".format(it.toInt() and 0xff) }
fun obj(value: Any?) = value as? Map<*, *> ?: error("Invalid staging configuration")
fun rows(value: Any?) = (value as? List<*>)?.map(::obj) ?: error("Invalid staging configuration")
fun field(map: Map<*, *>, key: String) = map[key] as? String ?: error("Invalid staging configuration")
val input = providers.gradleProperty("fastcashLiveAuthConfig").orNull
    ?: error("Provide the reviewed private staging config path with -PfastcashLiveAuthConfig")
val configFile = file(input).canonicalFile
require(configFile.isFile && !configFile.toPath().startsWith(rootProject.projectDir.canonicalFile.toPath())) {
    "Live auth configuration must be stored outside the repository"
}
val bytes = configFile.readBytes()
require(digest(bytes) == expectedConfigDigest) { "Unreviewed staging configuration: re-verification required" }
val config = obj(JsonSlurper().parse(bytes))
val project = obj(config["project_info"])
require(field(project, "project_id") == expectedProject)
val number = field(project, "project_number")
require(number.matches(Regex("[0-9]+")))
val client = rows(config["client"]).single()
val info = obj(client["client_info"])
require(field(obj(info["android_client_info"]), "package_name") == expectedPackage)
val appId = field(info, "mobilesdk_app_id")
require(appId.matches(Regex("1:$number:android:[a-f0-9]+")))
val apiKey = field(rows(client["api_key"]).single(), "current_key")
require(apiKey.matches(Regex("[A-Za-z0-9_-]+")))
val oauth = rows(client["oauth_client"])
val webId = field(oauth.single { it["client_type"] == 3 }, "client_id")
require(webId.matches(Regex("$number-[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com")))
val androidClient = oauth.single { it["client_type"] == 1 }
val androidInfo = obj(androidClient["android_info"])
require(field(androidInfo, "package_name") == expectedPackage)
require(field(androidInfo, "certificate_hash").replace(":", "").lowercase() == expectedSha1)

android {
    namespace = "com.example.fastcash.stagingauth"
    compileSdk = 35
    defaultConfig {
        applicationId = expectedPackage
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0-live-auth-only"
        resValue("string", "staging_project_id", expectedProject)
        resValue("string", "staging_firebase_app_id", appId)
        resValue("string", "staging_firebase_api_key", apiKey)
        resValue("string", "staging_web_oauth_client_id", webId)
        buildConfigField("String", "EXPECTED_SIGNER_SHA256", "\"$expectedSha256\"")
    }
    buildTypes {
        create("liveAuth") {
            // Unsigned by design. The owner signs interactively outside Gradle.
            isDebuggable = false
            isMinifyEnabled = false
            signingConfig = null
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    kotlinOptions { jvmTarget = "21" }
    buildFeatures { buildConfig = true }
}
androidComponents {
    beforeVariants(selector().all()) {
        it.enable = it.buildType == "liveAuth"
    }
}
dependencies {
    implementation(libs.androidx.core.ktx)
    implementation("androidx.activity:activity:${libs.versions.activityCompose.get()}")
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    // Compatibility stubs: select the same cached 1.9.24 family for both legacy JDK artifacts.
    constraints {
        implementation("org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.9.24")
        implementation("org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.9.24")
    }
    testImplementation(libs.junit)
}
