package com.example.fastcash.data.security

/**
 * Runtime fail-closed identity guard for isolated stagingTransaction builds.
 * Prevents a misconfigured staging APK from connecting to production Firebase or Worker endpoints.
 */
internal object StagingIdentityGuard {
    private const val PROD_APPLICATION_ID = "com.aistudio.fastcash.lkapp"
    private const val STAGING_TX_APPLICATION_ID = "com.aistudio.fastcash.lkapp.staging.tx"
    private fun validRestrictedOrigin(url: String): Boolean {
        if (!url.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]+)?/"))) return false
        val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return false
        val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
        return host != "workers.dev" && !host.endsWith(".workers.dev") &&
            (uri.port == -1 || uri.port in 1..65535)
    }

    data class RuntimeConfig(
        val buildType: String,
        val applicationId: String,
        val syntheticStaging: Boolean,
        val withdrawalEncryptionEnabled: Boolean,
        val receiptStorageMode: String,
        val backendBaseUrl: String,
        val privateReceiptBaseUrl: String,
        val firebaseProjectId: String?,
        val firestoreDatabaseId: String
    )

    fun validate(config: RuntimeConfig): Result<Unit> {
        if (config.buildType != "stagingTransaction") {
            return Result.success(Unit)
        }
        if (config.applicationId != STAGING_TX_APPLICATION_ID || config.applicationId == PROD_APPLICATION_ID) {
            return Result.failure(IllegalStateException("Invalid stagingTransaction applicationId"))
        }
        if (config.syntheticStaging) {
            return Result.failure(IllegalStateException("stagingTransaction must not run in SYNTHETIC_STAGING mode"))
        }
        if (!config.withdrawalEncryptionEnabled) {
            return Result.failure(IllegalStateException("Withdrawal encryption must be enabled in stagingTransaction"))
        }
        if (config.receiptStorageMode != "object_storage") {
            return Result.failure(IllegalStateException("Private object_storage receipt mode required"))
        }
        if (!validRestrictedOrigin(config.backendBaseUrl)) {
            return Result.failure(IllegalStateException("Invalid or public workers.dev backend URL rejected"))
        }
        if (!validRestrictedOrigin(config.privateReceiptBaseUrl)) {
            return Result.failure(IllegalStateException("Invalid or public workers.dev receipt URL rejected"))
        }
        val projectId = config.firebaseProjectId?.trim().orEmpty()
        if (projectId.isEmpty() || projectId == "fastcash-prod" || projectId.contains("production", ignoreCase = true)) {
            return Result.failure(IllegalStateException("Invalid or production Firebase project rejected"))
        }
        if (config.firestoreDatabaseId.isBlank()) {
            return Result.failure(IllegalStateException("Firestore database ID must be explicitly set"))
        }
        return Result.success(Unit)
    }
}
